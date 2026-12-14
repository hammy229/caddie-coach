import { clubModel, type ClubModel } from "./dispersion.js";
import { mean, normalCdf, round1 } from "./stats.js";
import type { Shot } from "./types.js";

/** A shot counts as on target when it carries within this many yards of the number. */
export const ON_TARGET_YARDS = 10;
/** Below this many scored shots the numbers are too noisy to say out loud. */
export const MIN_CALIBRATION_SHOTS = 10;

export interface Calibration {
  /** Shots the caddie could have called with the player's own numbers. */
  shots: number;
  /** Average on-target chance the caddie would have given. */
  predictedRate: number;
  /** How often those shots actually finished on target. */
  actualRate: number;
  /** Mean squared error of the caddie's odds (lower is better). */
  brier: number;
  /** The same score for a stock yardage chart on the same shots. */
  baselineBrier: number;
  /** 1 - brier / baselineBrier: the share of the chart's error the player's numbers remove. */
  skill: number | null;
}

/** Chance a carry lands within ON_TARGET_YARDS of the target under a club's dispersion. */
export function onTargetChance(m: ClubModel, targetYards: number): number {
  const lo = (targetYards - ON_TARGET_YARDS - m.meanCarry) / m.sdCarry;
  const hi = (targetYards + ON_TARGET_YARDS - m.meanCarry) / m.sdCarry;
  return normalCdf(hi) - normalCdf(lo);
}

/**
 * Walk-forward backtest of the caddie's odds. Each full swing is scored with a model built
 * only from the shots before it, so the caddie never sees the answer. The stock yardage
 * chart is scored on the same shots as the honest baseline.
 */
export function calibrate(shots: Shot[]): Calibration {
  const preds: number[] = [];
  const base: number[] = [];
  const hits: number[] = [];

  shots.forEach((s, i) => {
    if (s.type === "short_game") return;
    const model = clubModel(shots.slice(0, i), s.club);
    if (model.source !== "personal") return;
    preds.push(onTargetChance(model, s.targetYards));
    base.push(onTargetChance(clubModel([], s.club), s.targetYards));
    hits.push(Math.abs(s.carryYards - s.targetYards) <= ON_TARGET_YARDS ? 1 : 0);
  });

  const brierOf = (ps: number[]) => mean(ps.map((p, i) => (p - hits[i]!) ** 2));
  const brier = brierOf(preds);
  const baselineBrier = brierOf(base);
  const r3 = (x: number) => Math.round(x * 1000) / 1000;

  return {
    shots: preds.length,
    predictedRate: round1(mean(preds) * 100) / 100,
    actualRate: round1(mean(hits) * 100) / 100,
    brier: r3(brier),
    baselineBrier: r3(baselineBrier),
    skill: preds.length > 0 && baselineBrier > 0 ? r3(1 - brier / baselineBrier) : null,
  };
}

/** One spoken line, or null while there are too few shots to be honest about it. */
export function describeCalibration(c: Calibration): string | null {
  if (c.shots < MIN_CALIBRATION_SHOTS || c.skill === null) return null;
  const pct = (x: number) => Math.round(x * 100);
  const head = `Over ${c.shots} shots I gave you about a ${pct(c.predictedRate)}% chance of finishing within ${ON_TARGET_YARDS} yards, and you did it ${pct(c.actualRate)}% of the time.`;
  const tail =
    c.skill > 0
      ? `Your own numbers make my odds ${pct(c.skill)}% more accurate than a stock yardage chart.`
      : "So far your numbers aren't beating a stock yardage chart, so keep logging shots.";
  return `${head} ${tail}`;
}
