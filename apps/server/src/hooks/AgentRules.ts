/**
 * Rules for every provider's agents, off until `agent-rules.json` exists in the state directory.
 * A problem reading it, or the game state it names, lets the work run: never stop an agent by accident.
 */
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { type AgentLaunch, AgentRules } from "@t3tools/provider-core/server/AgentRules";

import * as ServerConfig from "../config.ts";

export const AGENT_RULES_FILE = "agent-rules.json";

const GameRule = Schema.Struct({
  enabled: Schema.Boolean,
  /** How old a sign of a running game may be, in seconds. */
  freshSeconds: Schema.Number,
  /** `active|<unix seconds>|<game>`, written by the game recorder's guard. */
  heartbeatFile: Schema.String,
  /** `{confirmed: {game}, checked_at}`, written by the activity watcher. */
  watchStateFile: Schema.String,
  /** Programs that are always heavy work. */
  programs: Schema.Array(Schema.String),
  /** Programs that are heavy work with one of these words. */
  withWord: Schema.Record(Schema.String, Schema.String),
  /** Package scripts that are heavy work. */
  scripts: Schema.String,
});
export type GameRule = typeof GameRule.Type;

const PlannerRule = Schema.Struct({
  enabled: Schema.Boolean,
  /** Parts of a provider instance id or driver name. */
  providers: Schema.Array(Schema.String),
  /** Parts of a model name. */
  models: Schema.Array(Schema.String),
  /** The line a brief for a planner must carry. */
  line: Schema.String,
});
export type PlannerRule = typeof PlannerRule.Type;

const AgentRulesFile = Schema.Struct({
  game: Schema.optional(GameRule),
  planner: Schema.optional(PlannerRule),
});
const decodeRules = Schema.decodeUnknownEffect(Schema.fromJsonString(AgentRulesFile));

const WatchState = Schema.Struct({
  confirmed: Schema.Struct({ game: Schema.NullOr(Schema.String) }),
  checked_at: Schema.Number,
});
const decodeWatchState = Schema.decodeUnknownOption(Schema.fromJsonString(WatchState));

const PACKAGE_MANAGERS = ["npm", "pnpm", "yarn", "bun"];
const MANAGER_VALUE_FLAGS = [
  "-C",
  "--prefix",
  "--dir",
  "--cwd",
  "--filter",
  "-F",
  "-w",
  "--workspace",
];
/** Programs that only run the program named after them. */
const WRAPPER =
  /^(python[\d.]*w?|py|node|npx|bunx|bash|sh|powershell|pwsh|cmd|nohup|time|exec|start|env|call|quiet|\/c)$/;

const programName = (word: string) =>
  (word.replace(/\\/g, "/").split("/").pop() ?? "")
    .toLowerCase()
    .replace(/\.(exe|cmd|bat|ps1|mjs|cjs|js|py)$/, "");

function startsWork(words: ReadonlyArray<string>, rule: GameRule): boolean {
  let index = 0;
  while (index < words.length) {
    const word = words[index]!;
    const name = programName(word);
    const rest = words.slice(index + 1);
    if (!word || word === "&" || /^\$?[\w:]+=/.test(word) || word.startsWith("-")) {
      index += 1;
      continue;
    }
    if (rule.programs.includes(name))
      return !rest.some((next) => /^(--version|--help|-h)$/.test(next));
    if (/^test_\w+$/.test(name) && /\.py$/i.test(word)) return index > 0;
    if (Object.hasOwn(rule.withWord, name)) {
      const heavy = new RegExp(rule.withWord[name]!);
      return rest.some((next) => heavy.test(next));
    }
    if (PACKAGE_MANAGERS.includes(name)) {
      const args: Array<string> = [];
      for (let next = 0; next < rest.length; next += 1) {
        if (MANAGER_VALUE_FLAGS.includes(rest[next]!)) next += 1;
        else if (!rest[next]!.startsWith("-")) args.push(rest[next]!);
      }
      if (["run", "run-script"].includes(args[0] ?? "")) args.shift();
      if (["exec", "x", "dlx"].includes(args[0] ?? "")) return startsWork(args.slice(1), rule);
      const script = args[0] ?? "";
      return new RegExp(rule.scripts).test(script) || rule.programs.includes(programName(script));
    }
    if (name === "node" && rest[0] === "--test") return true;
    if (/^(python[\d.]*w?|py)$/.test(name) && rest.includes("-c")) return false;
    if (name === "timeout" || (["uv", "poetry"].includes(name) && rest[0] === "run")) {
      index += 2;
      continue;
    }
    if (!WRAPPER.test(name)) return false;
    index += 1;
  }
  return false;
}

// Text a command only searches for, prints or writes is no command: heredoc bodies and separators
// inside quotes are dropped, except when a shell runs that text (`bash <<EOF`, `powershell -Command "…"`).
const SHELL = String.raw`(?:^|[\s/\\;&|(])(?:bash|sh|powershell|pwsh|cmd)(?:\.exe)?`;
const SHELL_LINE = new RegExp(String.raw`${SHELL}\s[^;&|\n]*$`, "i");
const SHELL_ARGUMENT = new RegExp(String.raw`${SHELL}\s[^;&|\n]*[-/](?:l?c|command)\s+$`, "i");

const withoutQuotedText = (command: string) =>
  command
    .replace(
      /<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\2(?=\s|$)/g,
      (all: string, _quote: string, _tag: string, rest: string, at: number, whole: string) =>
        SHELL_LINE.test(whole.slice(0, at)) ? all : `${rest}\n`,
    )
    .replace(/"(?:\\[\s\S]|[^"\\])*"|'[^']*'/g, (all: string, at: number, whole: string) =>
      SHELL_ARGUMENT.test(whole.slice(0, at)) ? all : all.replace(/[;|&\n]/g, " "),
    );

/** Whether a shell command starts tests, builds, installs, dev servers or video work. */
export const isHeavyCommand = (command: string, rule: GameRule): boolean =>
  withoutQuotedText(command)
    .split(/&&|\|\||[;|\n]|\$\(/)
    .some((part) =>
      startsWork(
        part
          .replace(/["'`(){}]/g, " ")
          .trim()
          .split(/\s+/),
        rule,
      ),
    );

/** The game one of the two state files reports, or null when none does or the sign is old. */
export function runningGame(
  files: { readonly heartbeat: string; readonly watchState: string },
  freshSeconds: number,
  nowSeconds: number,
): string | null {
  const [status, at, name] = files.heartbeat.trim().split("|");
  if (status === "active" && nowSeconds - Number(at) <= freshSeconds) return name || "a game";
  const watch = Option.getOrUndefined(decodeWatchState(files.watchState));
  return watch !== undefined && nowSeconds - watch.checked_at <= freshSeconds
    ? watch.confirmed.game || null
    : null;
}

export function gameRefusal(command: string, rule: GameRule, game: string | null): string | null {
  if (!rule.enabled || game === null) return null;
  if (/GAME-OK:\s*\S+/.test(command) || !isHeavyCommand(command, rule)) return null;
  return (
    `Not started: the user is playing (${game}). Agents use no compute until the game closes: ` +
    "no tests, builds, installs, app runs or scans, however small. Go on with reading or editing " +
    "single files, and run this after the game. Only if the user allowed this run during the game, " +
    'add the comment "GAME-OK: <their words>".'
  );
}

export function plannerRefusal(launch: AgentLaunch, rule: PlannerRule): string | null {
  if (!rule.enabled || rule.line.trim() === "") return null;
  const names = (value: string | undefined, parts: ReadonlyArray<string>) =>
    value !== undefined && parts.some((part) => value.toLowerCase().includes(part.toLowerCase()));
  if (
    !names(launch.model, rule.models) &&
    !names(launch.instanceId, rule.providers) &&
    !names(launch.driver, rule.providers)
  )
    return null;
  if (launch.texts.some((text) => text?.includes(rule.line))) return null;
  return (
    `Not started: ${launch.model} only plans, and this brief lacks the line "${rule.line}". ` +
    "It plans, reviews ideas and wordings and answers questions; it never edits code, runs scans, " +
    "tests or builds, and never commits. If the brief asks only for that, add the line and send it " +
    "again. If something has to be built, use another model."
  );
}

export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const rulesFile = path.join(stateDir, AGENT_RULES_FILE);

  const read = (file: string) =>
    fileSystem.readFileString(file).pipe(Effect.orElseSucceed(() => ""));

  // Agents fire commands in bursts; one read a second is enough for a file a person edits.
  const rules = yield* fileSystem.readFileString(rulesFile).pipe(
    Effect.flatMap(decodeRules),
    Effect.catch((error) =>
      error._tag === "PlatformError" && error.reason._tag === "NotFound"
        ? Effect.succeed({} satisfies typeof AgentRulesFile.Type)
        : Effect.logWarning("Agent rules are off: agent-rules.json is unreadable.", {
            error,
          }).pipe(Effect.as({} satisfies typeof AgentRulesFile.Type)),
    ),
    Effect.map((value): typeof AgentRulesFile.Type => value),
    Effect.cachedWithTTL(Duration.seconds(1)),
  );

  const failOpen = (effect: Effect.Effect<string | null>) =>
    effect.pipe(
      Effect.catchDefect((defect) =>
        Effect.logWarning("Agent rule check failed; the work runs.", { defect }).pipe(
          Effect.as(null),
        ),
      ),
    );

  return {
    gameRuleEnabled: rules.pipe(Effect.map((value) => value.game?.enabled === true)),
    refuseCommand: Effect.fn("AgentRules.refuseCommand")(function* (command: string) {
      const rule = (yield* rules).game;
      if (rule === undefined || !rule.enabled) return null;
      const heartbeat = yield* read(rule.heartbeatFile);
      const watchState = yield* read(rule.watchStateFile);
      const nowSeconds = DateTime.toEpochMillis(yield* DateTime.now) / 1000;
      const game = runningGame({ heartbeat, watchState }, rule.freshSeconds, nowSeconds);
      return gameRefusal(command, rule, game);
    }, failOpen),
    refuseLaunch: (launch: AgentLaunch) =>
      rules.pipe(
        Effect.map((value) =>
          value.planner === undefined ? null : plannerRefusal(launch, value.planner),
        ),
        failOpen,
      ),
  };
});

export const layer = Layer.effect(AgentRules, make);
