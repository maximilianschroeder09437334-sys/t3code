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
const FILE_READ_DEADLINE = Duration.seconds(1);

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
const MANAGER_VALUE_FLAGS = ["-C", "--prefix", "--dir", "--cwd", "--filter", "-F", "--workspace"];
const PYTHON = /^(python[\d.]*w?|py)$/;
/** Words and programs that only lead to the program named after them, and values of their options. */
const WRAPPER =
  /^(!|if|then|elif|elseif|else|while|until|do|python[\d.]*w?|py|node|npx|bunx|bash|sh|powershell|pwsh|cmd|nohup|time|timeout|exec|start|env|call|quiet|bypass|hidden|\d+(\.\d+)?[smhd]?)$/;
/** `cmd /c`, which Git Bash also takes as `cmd //c`. */
const CMD_OPTION = /^\/{1,2}[a-z]$/i;

const programName = (word: string) =>
  (word.replace(/\\/g, "/").split("/").pop() ?? "")
    .toLowerCase()
    .replace(/\.(exe|cmd|bat|ps1|mjs|cjs|js|py)$/, "");

function startsWork(words: ReadonlyArray<string>, rule: GameRule): boolean {
  let index = 0;
  let python = false;
  while (index < words.length) {
    const word = words[index]!;
    // `python -c` runs the code given; the same letters after its script belong to the script.
    if (python && word === "-c") return false;
    if (python && (word === "-W" || word === "-X")) {
      index += 2;
      continue;
    }
    if (
      !word ||
      word === "&" ||
      word === "." ||
      /^\w+=/.test(word) ||
      word.startsWith("-") ||
      CMD_OPTION.test(word)
    ) {
      index += 1;
      continue;
    }
    const name = programName(word);
    const rest = words.slice(index + 1);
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
        // npm's `-w` names a workspace; pnpm's only means the root.
        if (MANAGER_VALUE_FLAGS.includes(rest[next]!) || (name === "npm" && rest[next] === "-w"))
          next += 1;
        else if (!rest[next]!.startsWith("-")) args.push(rest[next]!);
      }
      if (name === "yarn" && args[0] === "workspace") args.splice(0, 2);
      if (["run", "run-script"].includes(args[0] ?? "")) args.shift();
      if (["exec", "x", "dlx"].includes(args[0] ?? "")) return startsWork(args.slice(1), rule);
      const script = args[0] ?? "";
      return new RegExp(rule.scripts).test(script) || rule.programs.includes(programName(script));
    }
    if (name === "node" && rest[0] === "--test") return true;
    if (["uv", "poetry"].includes(name) && rest[0] === "run") {
      index += 2;
      continue;
    }
    if (!WRAPPER.test(name)) return false;
    python = PYTHON.test(name);
    index += 1;
  }
  return false;
}

// This runs on the server's own thread, so its work stays bounded. No shell line comes near this
// length; a longer text is a file being written, and it runs unchecked rather than stopping an agent.
const MAX_COMMAND_LENGTH = 50_000;
const MAX_WORDS = 200;
const SHELL_LOOKBACK = 200;

// Text a command only searches for, prints or writes is no command: heredoc bodies and separators
// inside quotes are dropped, except when a shell runs that text (`bash <<EOF`, `powershell -Command "…"`).
const SHELL_LINE = /(?:^|[\s/\\;&|(])(?:bash|sh|powershell|pwsh|cmd)(?:\.exe)?\s[^;&|\n]*$/i;
const COMMAND_OPTION = /[-/](?:l?c|command)\s+$/i;
const HEREDOC = /(?<!<)<<-?[ \t]*(['"]?)(\w+)\1/;

const runsInShell = (before: string) => SHELL_LINE.test(before.slice(-SHELL_LOOKBACK));

function withoutHeredocs(command: string): string {
  if (!command.includes("<<")) return command;
  const lines = command.split("\n");
  const trimmed = lines.map((line) => line.trim());
  const lastLine = new Map(trimmed.map((line, index) => [line, index]));
  const kept: Array<string> = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const opener = HEREDOC.exec(line);
    // Without its closing line it is no heredoc.
    if (
      opener === null ||
      (lastLine.get(opener[2]!) ?? 0) <= index ||
      runsInShell(line.slice(0, opener.index))
    ) {
      kept.push(line);
      continue;
    }
    kept.push(line.replace(HEREDOC, " "));
    index = trimmed.indexOf(opener[2]!, index + 1);
  }
  return kept.join("\n");
}

const withoutQuotedText = (command: string) =>
  withoutHeredocs(command).replace(
    /"(?:\\[\s\S]|[^"\\])*"|'[^']*'/g,
    (all: string, at: number, whole: string) => {
      const before = whole.slice(Math.max(0, at - SHELL_LOOKBACK), at);
      if (COMMAND_OPTION.test(before.slice(-20)) && runsInShell(before)) return all;
      // A shell still fills in `$(…)` between double quotes, never between single ones.
      return all.replace(all.startsWith("'") ? /[;|&\n{]|\$\(/g : /[;|&\n{]|\\\$\(/g, " ");
    },
  );

/** The `{` of a block, as in `if ($ok) { npm test }`. The one of `${name}` or `x{a,b}` is none. */
const SEPARATOR = /&&|\|\||[;|\n]|\$\(|(?<![^\s)&%])\{/;
/** PowerShell keeps a program's output with `$x = program …`. A quoted value is only text. */
const POWERSHELL_ASSIGNMENT = /^[\s(]*\$[\w:]+\s*\+?=\s*/;
const QUOTED_VALUE = /^[\s(@]*['"]/;
/** Where a part's first word is quoted, up to that word: `'npm test'`, `& "C:/Program Files/x.exe"`. */
const QUOTED_START = /^[\s(]*(?:[&.]\s*)?(?=['"])/;
/**
 * One full path to a program and nothing after it, which only `cmd /c "C:/Program Files/npm.cmd" test`
 * takes as one word. A second drive, an option or an earlier program makes it a command line.
 */
const PROGRAM_PATH =
  /^(?:[a-z]:|[\\/]|%[^%]+%)[\\/](?:(?!\s[-/]|\.(?:exe|cmd|bat|com|ps1)\s)[^:])*\.(?:exe|cmd|bat|com|ps1)$/i;
const CMD_RUNS = /\/c\s+$/i;

/** Quoted paths with spaces as the one word they are: `"C:/Program Files (x86)/npm.cmd"` is `npm.cmd`. */
const withPathsAsWords = (part: string) =>
  part.replace(/"[^"]*"|'[^']*'/g, (all: string, at: number, whole: string) => {
    const text = all.slice(1, -1).trim();
    if (!/\s/.test(text) || !/[\\/]/.test(text)) return all;
    const before = whole.slice(Math.max(0, at - 20), at);
    // After `-c` or `/c` it is a command line, unless cmd gets only the path of a program.
    if (COMMAND_OPTION.test(before) && !(CMD_RUNS.test(before) && PROGRAM_PATH.test(text)))
      return all;
    return text
      .split(/[\\/]/)
      .at(-1)!
      .replace(/[^\w.-]+/g, "_");
  });

/** `NAME='some words'` in front of a program, or alone. */
const SHELL_ASSIGNMENTS = /^[\s(]*(?:\w+=(?:'[^']*'|"(?:\\[\s\S]|[^"\\])*"|[^\s'"])*(?:\s+|$))+/;

function programWords(part: string): ReadonlyArray<string> {
  const assignment = POWERSHELL_ASSIGNMENT.exec(part);
  const rest = assignment === null ? part : part.slice(assignment[0].length);
  if (assignment !== null && QUOTED_VALUE.test(rest)) return [];
  const command = withPathsAsWords(rest.replace(SHELL_ASSIGNMENTS, ""));
  const start = QUOTED_START.exec(command)?.[0].length;
  // Still quoted and still with a space: text that PowerShell only prints.
  if (start !== undefined) {
    const end = command.indexOf(command[start]!, start + 1);
    if (/\s/.test(command.slice(start + 1, end))) return [];
  }
  return command
    .replace(/\$\{(\w+)\}/g, "$$$1")
    .replace(/["'`(){}]/g, " ")
    .trim()
    .split(/\s+/, MAX_WORDS);
}

/** Whether a shell command starts tests, builds, installs, dev servers or video work. */
export const isHeavyCommand = (command: string, rule: GameRule): boolean =>
  command.length <= MAX_COMMAND_LENGTH &&
  withoutQuotedText(command)
    .split(SEPARATOR)
    .some((part) => startsWork(programWords(part), rule));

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

  // A read that hangs must not hold up a command, so it counts as a file with no news.
  const read = (file: string) =>
    fileSystem.readFileString(file).pipe(
      Effect.timeout(FILE_READ_DEADLINE),
      Effect.orElseSucceed(() => ""),
    );

  // Agents fire commands in bursts; one read a second is enough for files that change by the minute.
  const rules = yield* fileSystem.readFileString(rulesFile).pipe(
    Effect.timeout(FILE_READ_DEADLINE),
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

  const gameNow = yield* Effect.gen(function* () {
    const rule = (yield* rules).game;
    if (rule === undefined || !rule.enabled) return null;
    const [heartbeat, watchState] = yield* Effect.all(
      [read(rule.heartbeatFile), read(rule.watchStateFile)],
      { concurrency: "unbounded" },
    );
    const nowSeconds = DateTime.toEpochMillis(yield* DateTime.now) / 1000;
    return { rule, game: runningGame({ heartbeat, watchState }, rule.freshSeconds, nowSeconds) };
  }).pipe(Effect.cachedWithTTL(Duration.seconds(1)));

  const failOpen =
    <A>(otherwise: A) =>
    (effect: Effect.Effect<A>) =>
      effect.pipe(
        Effect.catchDefect((defect) =>
          Effect.logWarning("Agent rule check failed; the work runs.", { defect }).pipe(
            Effect.as(otherwise),
          ),
        ),
      );

  return {
    gameRuleEnabled: rules.pipe(
      Effect.map((value) => value.game?.enabled === true),
      failOpen(false),
    ),
    refuseCommand: Effect.fn("AgentRules.refuseCommand")(function* (command: string) {
      const now = yield* gameNow;
      return now === null ? null : gameRefusal(command, now.rule, now.game);
    }, failOpen<string | null>(null)),
    refuseLaunch: (launch: AgentLaunch) =>
      rules.pipe(
        Effect.map((value) =>
          value.planner === undefined ? null : plannerRefusal(launch, value.planner),
        ),
        failOpen<string | null>(null),
      ),
  };
});

export const layer = Layer.effect(AgentRules, make);
