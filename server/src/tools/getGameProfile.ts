import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { calibrate, describeCalibration } from "../domain/calibration.js";
import { bagModel } from "../domain/dispersion.js";
import { handicapIndex, scoringAverage } from "../domain/handicap.js";
import { FAULT_LABEL } from "../domain/patterns.js";
import { strokesGained } from "../domain/strokesGained.js";
import { clubName, type SwingFault } from "../domain/types.js";
import { result, type ToolContext } from "./context.js";

export function registerGetGameProfile(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "get_game_profile",
    {
      title: "Get game profile",
      description:
        "Describe what the caddie has learned about the golfer: their real carry distance and miss direction for each club, " +
        "their most common swing faults, rounds played, current risk tolerance, and how accurate the caddie's own odds have been. " +
        "Use for 'how far do I hit my 7 iron', 'what's my miss', 'what do you know about my game', 'how good are your calls'.",
      inputSchema: {},
    },
    async () => {
      const state = await ctx.store.load(ctx.userId);
      const clubs = bagModel(state.shots)
        .filter((m) => m.source === "personal")
        .map((m) => ({
          club: m.club,
          carry: Math.round(m.meanCarry),
          spread: Math.round(m.sdCarry),
          lateralBias: Math.round(m.meanLateral),
          shots: m.shots,
        }));

      const faultCounts: Partial<Record<SwingFault, number>> = {};
      for (const s of state.swings) for (const f of s.faults) faultCounts[f] = (faultCounts[f] ?? 0) + 1;
      const topFault = (Object.entries(faultCounts) as [SwingFault, number][]).sort((a, b) => b[1] - a[1])[0];

      const rounds = state.rounds.filter((r) => r.ended).length;
      const parts: string[] = [];
      if (clubs.length === 0) {
        parts.push("I haven't learned your distances yet. Log a few shots with each club.");
      } else {
        parts.push(
          "Your real carries: " +
            clubs.map((c) => `${clubName(c.club)} ${c.carry}${c.lateralBias ? ` (misses ${Math.abs(c.lateralBias)} ${c.lateralBias > 0 ? "right" : "left"})` : ""}`).join(", ") +
            ".",
        );
      }
      if (topFault) {
        parts.push(`Most common swing fault: ${FAULT_LABEL[topFault[0]]}, in ${topFault[1]} of ${state.swings.length} swings.`);
      }
      parts.push(`${rounds} round${rounds === 1 ? "" : "s"} tracked, playing it ${state.risk}.`);

      const handicap = handicapIndex(state.rounds);
      const avgScore = scoringAverage(state.rounds);
      if (handicap) parts.push(`Your handicap index is about ${handicap.index}, from ${handicap.roundsUsed} scored rounds.`);
      else if (avgScore) parts.push(`You're averaging ${avgScore} over your scored rounds.`);

      const sg = strokesGained(state.shots, state.putts);
      if (sg.approachShots >= 5 || sg.putts >= 5) {
        const bits: string[] = [];
        if (sg.approachShots >= 5) bits.push(`approaches ${sg.approach >= 0 ? "+" : ""}${sg.approach}`);
        if (sg.putts >= 5) bits.push(`putting ${sg.putting >= 0 ? "+" : ""}${sg.putting}`);
        parts.push(`Career strokes gained versus the benchmark: ${bits.join(", ")}.`);
      }

      const calibration = calibrate(state.shots);
      const calibrationLine = describeCalibration(calibration);
      if (calibrationLine) parts.push(calibrationLine);

      return result(parts.join(" "), {
        calibration,
        handicapIndex: handicap?.index ?? null,
        scoringAverage: avgScore,
        strokesGained: sg,
        clubs,
        faultCounts,
        swingsRecorded: state.swings.length,
        roundsPlayed: rounds,
        risk: state.risk,
      });
    },
  );
}
