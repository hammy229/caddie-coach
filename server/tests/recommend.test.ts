import { describe, expect, it } from "vitest";
import { clubModel } from "../src/domain/dispersion.js";
import { crosswindDrift, decide, playsLike, recommendClub, type ClubOption } from "../src/domain/recommend.js";
import { normalCdf } from "../src/domain/stats.js";
import { shot } from "./fixtures.js";

describe("normalCdf", () => {
  it("matches known values", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 5);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(normalCdf(-1)).toBeCloseTo(0.1587, 3);
  });
});

describe("clubModel", () => {
  it("uses defaults until three shots are logged", () => {
    expect(clubModel([shot("7i", 150, 140)], "7i").source).toBe("default");
  });

  it("learns the player's own carry and lateral bias", () => {
    const shots = [shot("7i", 150, 160, 6), shot("7i", 150, 164, 8), shot("7i", 150, 162, 10)];
    const m = clubModel(shots, "7i");
    expect(m.source).toBe("personal");
    expect(m.meanCarry).toBeCloseTo(162, 0);
    expect(m.meanLateral).toBeCloseTo(8, 0);
  });

  it("ignores short-game shots", () => {
    const shots = [1, 2, 3].map(() => shot("sw", 30, 30, 0, "short_game"));
    expect(clubModel(shots, "sw").source).toBe("default");
  });
});

describe("playsLike", () => {
  it("adds more for headwind than it takes away for tailwind", () => {
    expect(playsLike({ distanceYards: 150, wind: "head", windMph: 10 })).toBe(165);
    expect(playsLike({ distanceYards: 150, wind: "tail", windMph: 10 })).toBe(143);
  });

  it("adds a yard per three feet uphill", () => {
    expect(playsLike({ distanceYards: 150, elevationFeet: 30 })).toBe(160);
  });

  it("computes crosswind drift direction", () => {
    expect(crosswindDrift({ distanceYards: 150, wind: "left_to_right", windMph: 10 }, 150)).toBeGreaterThan(0);
    expect(crosswindDrift({ distanceYards: 150, wind: "right_to_left", windMph: 10 }, 150)).toBeLessThan(0);
  });
});

describe("recommendClub", () => {
  it("uses personal distances instead of the generic chart", () => {
    // This player hits 7i 160 rather than the default 145.
    const shots = [shot("7i", 160, 159), shot("7i", 160, 161), shot("7i", 160, 160)];
    const rec = recommendClub(shots, { distanceYards: 160 }, "normal");
    expect(rec.club).toBe("7i");
  });

  it("aims away from the player's usual miss", () => {
    const shots = [shot("7i", 160, 160, 9), shot("7i", 160, 161, 11), shot("7i", 160, 159, 10)];
    const rec = recommendClub(shots, { distanceYards: 160 }, "normal");
    expect(rec.aimYards).toBe(-10);
    expect(rec.reasons.join(" ")).toContain("miss 10 yards right");
  });

  it("clubs up into a headwind", () => {
    const calm = recommendClub([], { distanceYards: 145 }, "normal");
    const windy = recommendClub([], { distanceYards: 145, wind: "head", windMph: 20 }, "normal");
    expect(calm.club).toBe("7i");
    expect(windy.playsLikeYards).toBe(174);
    expect(windy.club).toBe("4i");
  });

  it("plays safer than aggressive when there is trouble long", () => {
    const c = { distanceYards: 140, trouble: "long" as const };
    const safe = recommendClub([], c, "safe");
    const aggressive = recommendClub([], c, "aggressive");
    const carry = (club: string) => ["8i", "7i", "6i"].indexOf(club);
    expect(carry(safe.club)).toBeLessThanOrEqual(carry(aggressive.club));
    expect(safe.alternatives).toHaveLength(2);
  });
});

describe("confidence", () => {
  // 7i carries ~150, 6i ~160: a 155 shot sits right between them.
  const between = [
    ...[149, 150, 151].map((c) => shot("7i", 150, c)),
    ...[159, 160, 161].map((c) => shot("6i", 160, c)),
  ];

  it("is thin_data when the pick leans on the yardage chart", () => {
    expect(recommendClub([], { distanceYards: 145 }, "normal").confidence).toBe("thin_data");
  });

  it("is clear when the player's own club fits the number", () => {
    const rec = recommendClub(between, { distanceYards: 150 }, "normal");
    expect(rec).toMatchObject({ club: "7i", confidence: "clear" });
    expect(rec.between).toBeUndefined();
  });

  it("calls a close call between clubs and takes the longer one by default", () => {
    const rec = recommendClub(between, { distanceYards: 155 }, "normal");
    expect(rec).toMatchObject({ club: "6i", confidence: "close_call", between: "7i" });
    expect(rec.reasons.join(" ")).toContain("close call between the 6 iron and the 7 iron");
    expect(rec.alternatives.map((a) => a.club)).not.toContain("6i");
  });

  it("takes the shorter club in a close call with trouble long", () => {
    const rec = recommendClub(between, { distanceYards: 155, trouble: "long" }, "aggressive");
    expect(rec.club).toBe("7i");
    expect(rec.confidence).toBe("close_call");
  });
});

describe("decide", () => {
  const opt = (club: ClubOption["club"], score: number, source: ClubOption["source"] = "personal"): ClubOption => ({
    club, score, source, probOnTarget: score, probInTrouble: 0,
  });

  it("does not call a close call against a club with no personal data", () => {
    expect(decide([opt("7i", 0.5), opt("6i", 0.49, "default")], "none").confidence).toBe("clear");
  });

  it("only calls a close call between neighboring clubs", () => {
    expect(decide([opt("5i", 0.02), opt("pw", 0.01)], "none").confidence).toBe("clear");
  });

  it("acts when one club wins by more than the margin", () => {
    expect(decide([opt("7i", 0.6), opt("6i", 0.5)], "none")).toMatchObject({ confidence: "clear" });
  });
});
