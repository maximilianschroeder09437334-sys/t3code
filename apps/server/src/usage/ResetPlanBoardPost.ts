// oxlint-disable effecttsgo/node-builtin-import -- a detached, hidden one-shot spawn and a sync file check at the config boundary.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as Effect from "effect/Effect";
import type { UsageResetPlan } from "@t3tools/contracts/settings";
import { formatResetStamp } from "@t3tools/shared/usageLimits";

/** Who the board shows as the sender of a scheduled-reset notice. */
const RESET_PLAN_BOARD_FROM = "T3 usage";

/** Where the agent board's CLI lives on this PC; `T3CODE_USAGE_BOARD_SCRIPT` overrides it, an empty value turns the post off. */
const DEFAULT_BOARD_SCRIPT = "C:/Users/maximilian/.codex/guidance/global/tools/board.py";
const BOARD_POST_TIMEOUT_MS = 15_000;

type PlanEntries = Readonly<Record<string, UsageResetPlan | null>>;

/** Plans a settings patch adds or moves; unchanged plans and removals announce nothing. */
export function newlyScheduledResetPlans(
  current: Readonly<Record<string, UsageResetPlan>>,
  patch: PlanEntries | undefined,
): readonly UsageResetPlan[] {
  if (!patch) return [];
  return Object.entries(patch).flatMap(([key, plan]) => {
    if (plan === null) return [];
    const existing = current[key];
    return existing?.plannedAt === plan.plannedAt && existing.creditId === plan.creditId
      ? []
      : [plan];
  });
}

export function resetPlanBoardText(plan: UsageResetPlan): string {
  return `Usage reset scheduled for ${formatResetStamp(Date.parse(plan.plannedAt))}. Plan your usage around it.`;
}

export interface BoardPostConfig {
  readonly script: string;
  readonly python: string;
}

export function boardPostConfig(env: NodeJS.ProcessEnv = process.env): BoardPostConfig | null {
  const script = env.T3CODE_USAGE_BOARD_SCRIPT ?? DEFAULT_BOARD_SCRIPT;
  if (script === "" || !NodeFS.existsSync(script)) return null;
  return { script, python: env.T3CODE_USAGE_BOARD_PYTHON || "python" };
}

/** `python board.py post ...`, hidden and awaited only for its own logging; a failure never reaches the caller. */
export function boardPostArgs(config: BoardPostConfig, text: string): readonly string[] {
  return [config.script, "post", "--from", RESET_PLAN_BOARD_FROM, "--to", "all", "--text", text];
}

const postToBoard = (config: BoardPostConfig, text: string) =>
  Effect.callback<void>((resume) => {
    try {
      const child = NodeChildProcess.spawn(config.python, boardPostArgs(config, text), {
        stdio: "ignore",
        windowsHide: true,
        timeout: BOARD_POST_TIMEOUT_MS,
      });
      child.once("error", (cause) =>
        resume(Effect.logWarning("Reset plan board post failed to start", { cause })),
      );
      child.once("close", (code) =>
        resume(
          code === 0
            ? Effect.void
            : Effect.logWarning("Reset plan board post failed", { exitCode: code }),
        ),
      );
    } catch (cause) {
      resume(Effect.logWarning("Reset plan board post failed to start", { cause }));
    }
  });

/** Fire and forget: tells the agents on the board about each newly scheduled reset. */
export const announceResetPlans = (plans: readonly UsageResetPlan[]) => {
  const config = boardPostConfig();
  if (config === null || plans.length === 0) return Effect.void;
  return Effect.forEach(plans, (plan) => postToBoard(config, resetPlanBoardText(plan)), {
    discard: true,
  }).pipe(Effect.forkDetach, Effect.asVoid);
};
