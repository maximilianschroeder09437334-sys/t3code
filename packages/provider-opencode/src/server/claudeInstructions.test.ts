import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { OPENCODE_INSTRUCTIONS_PREAMBLE, resolveClaudeInstructions } from "./claudeInstructions.ts";

const WORKER = "WORKER RULES";
const GLOBAL = "GLOBAL RULES, not `@nested.md`, mail a@b.c";

const resolveIn = Effect.fn("resolveIn")(function* (
  files: Record<string, string>,
  environment: NodeJS.ProcessEnv = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-opencode-instructions-" });
  const home = path.join(root, "home");
  const project = path.join(home, "project");
  yield* fs.makeDirectory(path.join(project, ".git"), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, text.replaceAll("{root}", root.replaceAll("\\", "/")));
  }
  return yield* resolveClaudeInstructions({ cwd: project, homeDir: home, environment });
}, Effect.provide(NodeServices.layer));

const count = (text: string, part: string) => text.split(part).length - 1;

it.effect("adds the expanded Claude layers OpenCode skips, once each", () =>
  Effect.gen(function* () {
    const text = yield* resolveIn({
      "home/.config/opencode/AGENTS.md": WORKER,
      "home/.claude/CLAUDE.md": "@{root}/global/AGENTS.md",
      "global/AGENTS.md": GLOBAL,
      "home/project/CLAUDE.md": "@.agents/global/AGENTS.md\n@AGENTS.project.md",
      "home/project/.agents/global/AGENTS.md": GLOBAL,
      "home/project/AGENTS.project.md": "PROJECT RULES\n@nested.md",
      "home/project/nested.md": "NESTED RULES",
    });
    assert.isTrue(text.startsWith(OPENCODE_INSTRUCTIONS_PREAMBLE));
    assert.equal(count(text, OPENCODE_INSTRUCTIONS_PREAMBLE), 1);
    assert.equal(count(text, "GLOBAL RULES"), 1);
    assert.isBelow(text.indexOf("GLOBAL RULES"), text.indexOf("PROJECT RULES"));
    assert.isBelow(text.indexOf("PROJECT RULES"), text.indexOf("NESTED RULES"));
    // OpenCode already loads the worker file and the project's raw CLAUDE.md.
    assert.notInclude(text, WORKER);
    assert.notInclude(text, "@AGENTS.project.md");
  }),
);

it.effect("drops the files past the total size limit and names them", () =>
  Effect.gen(function* () {
    const files: Record<string, string> = {
      "home/.config/opencode/AGENTS.md": WORKER,
      "home/.claude/CLAUDE.md": "@a.md @b.md @c.md @d.md",
    };
    for (const name of ["a", "b", "c", "d"]) {
      files[`home/.claude/${name}.md`] = `${name.toUpperCase()} START ${name.repeat(90_000)}`;
    }
    const text = yield* resolveIn(files);
    for (const kept of ["A START", "B START", "C START"]) assert.include(text, kept);
    assert.notInclude(text, "D START");
    assert.match(text, /Instructions not sent, over the 300 KB limit: \S+d\.md$/);
  }),
);

it.effect.each([
  { name: "no instruction files", files: {} },
  {
    name: "a CLAUDE.md that only imports the AGENTS.md OpenCode loads",
    files: {
      "home/project/AGENTS.md": "PROJECT AGENTS",
      "home/project/CLAUDE.md": "@AGENTS.md",
    },
  },
])("adds nothing for $name", ({ files }) =>
  Effect.gen(function* () {
    assert.equal(yield* resolveIn(files), "");
  }),
);

it.effect("sends CLAUDE.md text OpenCode skips beside a project AGENTS.md", () =>
  Effect.gen(function* () {
    const text = yield* resolveIn({
      "home/project/AGENTS.md": "PROJECT AGENTS",
      "home/project/CLAUDE.md": "@AGENTS.md\nClaude-only note",
    });
    assert.include(text, "Claude-only note");
    assert.notInclude(text, "PROJECT AGENTS");
  }),
);

it.effect("sends the user CLAUDE.md when OpenCode has no global file of its own", () =>
  Effect.gen(function* () {
    const files = { "home/.claude/CLAUDE.md": "USER RULES" };
    assert.equal(yield* resolveIn(files), "");
    assert.include(
      yield* resolveIn(files, { OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: "1" }),
      "USER RULES",
    );
  }),
);
