import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

// Claude Code reads CLAUDE.md files and expands their `@path` imports; OpenCode reads one
// global and one project file raw. This resolves what Claude would see that OpenCode won't.

const MAX_IMPORT_DEPTH = 5;
const MAX_FILE_BYTES = 100_000;
const MAX_TOTAL_BYTES = 300_000;

export const OPENCODE_INSTRUCTIONS_PREAMBLE =
  "The instructions below were written for Claude Code. Tools they name that you do not have (AskUserQuestion, Agent or fork subagents, ToolSearch, Skill, mcp__windows-mcp__*) are skipped, or replaced by the T3 tools you do have. On a local model such as Qwen, the rule to hand code to Qwen build workers does not apply to you: write the code yourself and never start Qwen build workers.";

const textEncoder = new TextEncoder();
const IMPORT = /(?:^|\s)@(\S+)/g;

const isSet = (value: string | undefined) => value === "1" || value?.toLowerCase() === "true";

export const resolveClaudeInstructions = Effect.fn("OpenCode.resolveClaudeInstructions")(
  function* (input: {
    readonly cwd: string;
    readonly homeDir: string;
    readonly environment: NodeJS.ProcessEnv;
  }) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const env = input.environment;

    const fileAt = (filePath: string) =>
      fileSystem.stat(filePath).pipe(
        Effect.flatMap((info) =>
          info.type === "File" ? fileSystem.realPath(filePath) : Effect.undefined,
        ),
        Effect.orElseSucceed(() => undefined),
      );

    const cwd = path.resolve(input.cwd);
    const ancestors: Array<string> = [];
    for (let dir = cwd; ; dir = path.dirname(dir)) {
      ancestors.push(dir);
      if (path.dirname(dir) === dir) break;
    }
    let gitRootIndex = ancestors.length - 1;
    for (const [index, dir] of ancestors.entries()) {
      if (
        yield* fileSystem.exists(path.join(dir, ".git")).pipe(Effect.orElseSucceed(() => false))
      ) {
        gitRootIndex = index;
        break;
      }
    }

    // Mirrors OpenCode's Instruction.systemPaths so nothing it already loads is sent twice.
    const claudePromptDisabled =
      isSet(env.OPENCODE_DISABLE_CLAUDE_CODE) || isSet(env.OPENCODE_DISABLE_CLAUDE_CODE_PROMPT);
    const configHome = env.XDG_CONFIG_HOME?.trim();
    const openCodeConfigDir = path.join(
      configHome && path.isAbsolute(configHome) ? configHome : path.join(input.homeDir, ".config"),
      "opencode",
    );
    const loadedByOpenCode = new Set<string>();
    for (const candidate of [
      path.join(openCodeConfigDir, "AGENTS.md"),
      ...(claudePromptDisabled ? [] : [path.join(input.homeDir, ".claude", "CLAUDE.md")]),
    ]) {
      const found = yield* fileAt(candidate);
      if (found !== undefined) {
        loadedByOpenCode.add(found);
        break;
      }
    }
    if (!isSet(env.OPENCODE_DISABLE_PROJECT_CONFIG)) {
      for (const name of [
        "AGENTS.md",
        ...(claudePromptDisabled ? [] : ["CLAUDE.md"]),
        "CONTEXT.md",
      ]) {
        let foundAny = false;
        for (const dir of ancestors.slice(0, gitRootIndex + 1)) {
          const found = yield* fileAt(path.join(dir, name));
          if (found === undefined) continue;
          loadedByOpenCode.add(found);
          foundAny = true;
        }
        if (foundAny) break;
      }
    }

    const resolveImport = (token: string, fromDir: string) =>
      token.startsWith("~/")
        ? path.join(input.homeDir, token.slice(2))
        : path.resolve(fromDir, token);

    const readText = (filePath: string) =>
      fileSystem.readFileString(filePath).pipe(
        Effect.map((text) => text.trim()),
        Effect.orElseSucceed(() => ""),
      );
    // Copies of a file OpenCode loads, such as a vendored global AGENTS.md, count as loaded.
    const sentTexts = new Set<string>();
    for (const loaded of loadedByOpenCode) sentTexts.add(yield* readText(loaded));

    const seen = new Set<string>();
    const sections: Array<string> = [];
    const cut: Array<string> = [];
    let totalBytes = 0;
    const expand = Effect.fnUntraced(function* (
      filePath: string,
      depth: number,
    ): Effect.fn.Return<void> {
      const real = yield* fileAt(filePath);
      if (real === undefined || seen.has(real)) return;
      seen.add(real);
      const info = yield* fileSystem.stat(real).pipe(Effect.orElseSucceed(() => undefined));
      if (info === undefined || Number(info.size) > MAX_FILE_BYTES) return;
      const content = yield* readText(real);

      const imports: Array<string> = [];
      let fenced = false;
      const ownLines: Array<string> = [];
      for (const line of content.split(/\r?\n/)) {
        if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
        if (fenced || depth >= MAX_IMPORT_DEPTH) {
          ownLines.push(line);
          continue;
        }
        const prose = line.replaceAll(/`[^`]*`/g, (code) => " ".repeat(code.length));
        let own = line;
        for (const match of prose.matchAll(IMPORT)) {
          const target = resolveImport(match[1]!, path.dirname(real));
          if ((yield* fileAt(target)) === undefined) continue;
          imports.push(target);
          own = own.replace(`@${match[1]}`, "");
        }
        ownLines.push(own);
      }

      if (
        ownLines.join("\n").trim() !== "" &&
        !loadedByOpenCode.has(real) &&
        !sentTexts.has(content)
      ) {
        sentTexts.add(content);
        const section = `Instructions from: ${real}\n${content}`;
        const bytes = textEncoder.encode(section).length;
        if (cut.length > 0 || totalBytes + bytes > MAX_TOTAL_BYTES) {
          cut.push(real);
        } else {
          totalBytes += bytes;
          sections.push(section);
        }
      }
      for (const target of imports) yield* expand(target, depth + 1);
    });

    // Claude's order: the user file, then project files from the outermost folder in.
    // The walk stops below the home folder, whose .claude/CLAUDE.md is the user file.
    yield* expand(path.join(input.homeDir, ".claude", "CLAUDE.md"), 0);
    const homeIndex = ancestors.indexOf(path.resolve(input.homeDir));
    const projectDirs = homeIndex === -1 ? ancestors : ancestors.slice(0, homeIndex);
    for (const dir of projectDirs.toReversed()) {
      for (const name of ["CLAUDE.md", path.join(".claude", "CLAUDE.md"), "CLAUDE.local.md"]) {
        yield* expand(path.join(dir, name), 0);
      }
    }
    if (sections.length === 0) return "";
    return [
      OPENCODE_INSTRUCTIONS_PREAMBLE,
      ...sections,
      ...(cut.length === 0
        ? []
        : [
            `Instructions not sent, over the ${MAX_TOTAL_BYTES / 1000} KB limit: ${cut.join(", ")}`,
          ]),
    ].join("\n\n");
  },
);
