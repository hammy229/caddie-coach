import { describe, expect, it } from "vitest";
import { calibrate, describeCalibration, MIN_CALIBRATION_SHOTS } from "../src/domain/calibration.js";
import { shot } from "./fixtures.js";

// A player whose 7 iron really carries 165, not the chart's 145, hitting it from 165.
const longHitter = (n: number) =>
  Array.from({ length: n }, (_, i) => shot("7i", 165, 165 + ((i % 5) - 2) * 3));

describe("calibrate", () => {
  it("scores nothing until a club has personal numbers", () => {
    const c = calibrate(longHitter(3));
    expect(c.shots).toBe(0);
    expect(c.skill).toBeNull();
  });

  it("only uses earlier shots to predict each one (walk-forward)", () => {
    // 3 shots build the model, so 5 shots give 2 scored predictions.
    expect(calibrate(longHitter(5)).shots).toBe(2);
  });

  it("skips short-game shots", () => {
    const shots = [...longHitter(6), ...[1, 2, 3, 4].map(() => shot("sw", 30, 30, 0, "short_game"))];
    expect(calibrate(shots).shots).toBe(3);
  });

  it("beats the stock chart for a player who hits it longer than the chart", () => {
    const c = calibrate(longHitter(20));
    expect(c.shots).toBe(17);
    expect(c.actualRate).toBe(1);
    expect(c.brier).toBeLessThan(c.baselineBrier);
    expect(c.skill!).toBeGreaterThan(0.5);
  });

  it("gains little over the chart when the player hits the chart's average and spread", () => {
    // Mean 145, spread about 10 yards: the stock 7 iron.
    const misses = [-12, 8, 0, -6, 14, -10, 4, 10, -4, -14, 6, 12, -8, 2, -2, 0];
    const c = calibrate(misses.map((m) => shot("7i", 145, 145 + m)));
    expect(Math.abs(c.skill!)).toBeLessThan(0.25);
  });

  it("rewards a player who is tighter than the chart", () => {
    const c = calibrate(Array.from({ length: 15 }, () => shot("7i", 145, 145)));
    expect(c.skill!).toBeGreaterThan(0.5);
  });
});

describe("describeCalibration", () => {
  it("stays quiet below the minimum", () => {
    expect(describeCalibration(calibrate(longHitter(MIN_CALIBRATION_SHOTS)))).toBeNull();
  });

  it("says the hit rate and the gain over the chart", () => {
    const line = describeCalibration(calibrate(longHitter(20)))!;
    expect(line).toMatch(/^Over 17 shots I gave you about a \d+% chance of finishing within 10 yards, and you did it 100% of the time\./);
    expect(line).toContain("more accurate than a stock yardage chart");
  });

  it("admits when the player's numbers are not beating the chart", () => {
    const line = describeCalibration({
      shots: 12, predictedRate: 0.6, actualRate: 0.5, brier: 0.3, baselineBrier: 0.25, skill: -0.2,
    });
    expect(line).toContain("aren't beating a stock yardage chart");
  });
});
