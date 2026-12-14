import { bagModel, type ClubModel } from "./dispersion.js";
import { normalCdf, round1 } from "./stats.js";
import { CLUBS, clubName, type Club, type Risk, type Shot } from "./types.js";

export type Wind = "none" | "head" | "tail" | "left_to_right" | "right_to_left";
export type Trouble = "none" | "short" | "long";

export interface Conditions {
  distanceYards: number;
  wind?: Wind;
  windMph?: number;
  /** Positive = target is uphill. */
  elevationFeet?: number;
  trouble?: Trouble;
  /** Front-to-back depth of the target area. */
  targetDepthYards?: number;
}

export interface ClubOption {
  club: Club;
  probOnTarget: number;
  probInTrouble: number;
  score: number;
  source: ClubModel["source"];
}

/**
 * How sure the caddie is.
 * clear: one club is clearly best on the player's own numbers.
 * close_call: the top two clubs score within CLOSE_CALL_MARGIN, so a tiebreak picked one.
 * thin_data: the pick leans on a typical yardage chart, not the player's shots.
 */
export type Confidence = "clear" | "close_call" | "thin_data";

/** Score gap (in on-target probability) under which two clubs count as a close call. */
export const CLOSE_CALL_MARGIN = 0.08;

export interface Recommendation {
  playsLikeYards: number;
  club: Club;
  confidence: Confidence;
  /** The other club in a close call. */
  between?: Club;
  probOnTarget: number;
  /** Signed aim offset in yards: negative = aim left of target, positive = aim right. */
  aimYards: number;
  alternatives: ClubOption[];
  reasons: string[];
}

/** Rule-of-thumb distance adjustments. Headwind hurts about twice as much as tailwind helps. */
export function playsLike(c: Conditions): number {
  const mph = c.windMph ?? 0;
  let d = c.distanceYards;
  if (c.wind === "head") d *= 1 + 0.01 * mph;
  if (c.wind === "tail") d *= 1 - 0.005 * mph;
  d += (c.elevationFeet ?? 0) / 3;
  return Math.round(d);
}

/** Crosswind drift in yards; positive = ball moves right. */
export function crosswindDrift(c: Conditions, yards: number): number {
  const mph = c.windMph ?? 0;
  const drift = (mph * yards) / 200;
  if (c.wind === "left_to_right") return drift;
  if (c.wind === "right_to_left") return -drift;
  return 0;
}

const TROUBLE_WEIGHT: Record<Risk, number> = { safe: 2, normal: 1, aggressive: 0.35 };

export function recommendClub(shots: Shot[], c: Conditions, risk: Risk): Recommendation {
  const target = playsLike(c);
  const half = (c.targetDepthYards ?? 20) / 2;
  const trouble = c.trouble ?? "none";

  const options: ClubOption[] = bagModel(shots).map((m) => {
    const zLow = (target - half - m.meanCarry) / m.sdCarry;
    const zHigh = (target + half - m.meanCarry) / m.sdCarry;
    const probOnTarget = normalCdf(zHigh) - normalCdf(zLow);
    const probInTrouble =
      trouble === "short" ? normalCdf(zLow) : trouble === "long" ? 1 - normalCdf(zHigh) : 0;
    let score = probOnTarget - TROUBLE_WEIGHT[risk] * probInTrouble;
    // Aggressive players would rather be long than short: being past the pin keeps the hole in play.
    if (risk === "aggressive" && trouble === "none") score += 0.1 * (1 - normalCdf(zLow));
    return { club: m.club, probOnTarget, probInTrouble, score, source: m.source };
  });

  options.sort((a, b) => b.score - a.score);
  const decision = decide(options, trouble);
  const best = decision.pick;
  const model = bagModel(shots).find((m) => m.club === best.club)!;

  const drift = crosswindDrift(c, target);
  const aimYards = Math.round(-(model.meanLateral + drift));

  const reasons: string[] = [];
  if (target !== c.distanceYards) {
    reasons.push(`It plays like ${target} yards instead of ${c.distanceYards}.`);
  }
  reasons.push(
    model.source === "personal"
      ? `Your ${clubName(best.club)} has carried ${Math.round(model.meanCarry)} yards on average, give or take ${Math.round(model.sdCarry)}.`
      : `I don't have enough of your ${clubName(best.club)} shots yet, so I'm using a typical ${Math.round(model.meanCarry)} yards.`,
  );
  if (Math.abs(model.meanLateral) >= 3) {
    reasons.push(
      `You tend to miss ${Math.round(Math.abs(model.meanLateral))} yards ${model.meanLateral > 0 ? "right" : "left"} with it.`,
    );
  }
  if (decision.confidence === "close_call") {
    const other = decision.other!;
    const why =
      trouble === "short"
        ? "With trouble short, take the longer one"
        : trouble === "long"
          ? "With trouble long, take the shorter one"
          : "Most amateur misses come up short, so take the longer one";
    reasons.push(
      `It's a close call between the ${clubName(best.club)} and the ${clubName(other.club)}. ${why} and make a smooth swing.`,
    );
  }
  if (trouble !== "none") {
    reasons.push(
      `With trouble ${trouble} and ${risk === "aggressive" ? "an" : "a"} ${risk} game plan, there's about a ${Math.round(best.probInTrouble * 100)}% chance of finding it.`,
    );
  }

  return {
    playsLikeYards: target,
    club: best.club,
    confidence: decision.confidence,
    ...(decision.other ? { between: decision.other.club } : {}),
    probOnTarget: round1(best.probOnTarget * 100) / 100,
    aimYards,
    alternatives: options.filter((o) => o !== best).slice(0, 2),
    reasons,
  };
}

const isLonger = (a: Club, b: Club): boolean => CLUBS.indexOf(a) < CLUBS.indexOf(b);

/**
 * Act when one club clearly wins; say so when it doesn't.
 * In a close call between two neighboring clubs the player has real numbers for, break the tie the way a
 * caddie would: away from the trouble, or one club longer when there is none.
 */
export function decide(
  ranked: ClubOption[],
  trouble: Trouble,
): { pick: ClubOption; confidence: Confidence; other?: ClubOption } {
  const [top, next] = ranked as [ClubOption, ClubOption | undefined];
  if (top.source === "default") return { pick: top, confidence: "thin_data" };
  const neighbors = next !== undefined && Math.abs(CLUBS.indexOf(top.club) - CLUBS.indexOf(next.club)) === 1;
  if (!next || !neighbors || next.source === "default" || top.score - next.score >= CLOSE_CALL_MARGIN) {
    return { pick: top, confidence: "clear" };
  }
  const longer = isLonger(top.club, next.club) ? top : next;
  const shorter = longer === top ? next : top;
  const pick = trouble === "long" ? shorter : longer;
  return { pick, confidence: "close_call", other: pick === top ? next : top };
}
