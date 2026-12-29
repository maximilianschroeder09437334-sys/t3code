import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AgentRules } from "@t3tools/provider-core/server/AgentRules";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as Rules from "./AgentRules.ts";

const game: Rules.GameRule = {
  enabled: true,
  freshSeconds: 600,
  heartbeatFile: "",
  watchStateFile: "",
  programs: [
    ..."vitest jest pytest playwright tsc vue-tsc msbuild ninja ctest gradlew gradle".split(" "),
    ..."pyinstaller electron-builder unittest fast ffmpeg esbuild webpack rollup".split(" "),
  ],
  withWord: {
    cargo: "^(build|test|check|clippy|run|bench|b|t)$",
    dotnet: "^(build|test|publish|run)$",
    cmake: "^--build$",
    vp: "^(test|build|check|lint|dev|pack|run|install)$",
  },
  scripts:
    "^(test|tests|build|typecheck|type-check|lint|e2e|check|package|dist|dev|start|preview|install|i|ci|add|update)(:|-|$)",
};
const LINE = "NEON PLANS ONLY (D1693)";
const planner: Rules.PlannerRule = {
  enabled: true,
  providers: ["antigravity"],
  models: ["gemini"],
  line: LINE,
};

const HEAVY = [
  "npx vitest run test/voice.test.js --maxWorkers=2",
  "cd /c/t3s/relay && npx vitest run test/round-closes.test.js",
  'node "C:/x/node_modules/vitest/vitest.mjs" run a.test.js',
  "py -3.11 -m pytest -q test_a.py",
  "python -m unittest test_fast.py",
  "python test_fast.py",
  "npm test",
  "npm run build",
  "pnpm -C apps/web run typecheck",
  "pnpm --filter web test",
  "bun run test:unit",
  "npm run lint",
  "pnpm exec tsc -b",
  "npx tsc --noEmit",
  "cargo build --release",
  "dotnet publish x.csproj",
  "cmake --build out",
  "python C:/tools/fast.py node x.js",
  "python tools/quiet.py python tools/fast.py npm test",
  "CI=1 timeout 600 npx playwright test",
  'powershell -NoProfile -Command "npm test"',
  "node --test x.test.cjs",
  "(cd relay; npx jest)",
  "./gradlew assembleDebug",
  "x=$(npm test)",
  "npm install left-pad",
  "pnpm i",
  "npm run dev",
  "ffmpeg -i a.mp4 b.mp4",
  'bash -c "cd relay; npm test"',
  "bash <<'EOF'\nnpm test\nEOF",
  "cat > n.md <<'EOF'\nhi\nEOF\nnpm test",
  'echo "a|b" && npm test',
  "python -m pytest -c pytest.ini",
  "python -W ignore -m pytest",
  "cmd /c npm test",
  'cmd //c "npm test"',
  "cmd.exe /d /s /c npm test",
  "pnpm -w test",
  "npm -w web test",
  "yarn workspace web test",
  "vp test run src/a.test.ts",
  "../../node_modules/.bin/vp test run a.test.ts",
  "$result = npm test",
  "$result=npm test",
  "$out = & npx vitest run",
  "$out = & 'C:\\Program Files\\nodejs\\npm.cmd' test",
  "& 'C:\\Program Files\\nodejs\\npm.cmd' test",
  '"C:/Program Files/Git/bin/bash.exe" -c "npm test"',
  ". 'C:\\Program Files\\nodejs\\npm.ps1' test",
  "& 'C:\\Program Files (x86)\\nodejs\\npm.cmd' test",
  '& "C:\\Program Files (x86)\\nodejs\\npm.cmd" run build',
  "$out = & 'C:\\Program Files (x86)\\nodejs\\npm.cmd' test",
  'cmd /c "C:\\Program Files\\nodejs\\npm.cmd" test',
  'timeout 60 "C:/Program Files/nodejs/npm.cmd" test',
  'pwsh -Command "npm run build -- --output dist/app.exe"',
  'cmd /c "npm run build -- --output dist\\app.exe"',
  'cmd /c "C:\\nodejs\\npm.cmd run build -- --output C:\\out\\app.exe"',
  'bash -c "./node_modules/.bin/vitest run src/a.ps1"',
  'bash -c "cd relay/app; npm test"',
  ". npm test",
  "if ($ok) { & 'C:\\Program Files\\nodejs\\npm.cmd' test }",
  "timeout -k 5 600 npm test",
  'powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command "npm test"',
  'git commit -m "$(npm test)"',
  "if ($ok) { npm test }",
  "if ($ok) {\n  npm test\n}",
  "if ($a) { git status } else { npm run build }",
  "foreach ($d in $dirs) { npx vitest run $d }",
  "$dirs | % { npm test }",
  "try { npm test } finally { git status }",
  "if npm test; then echo ok; fi",
  "for d in a b; do npm test; done",
  "while ! npm test; do git pull; done",
  "{ npm test; }",
  "${ROOT}/node_modules/.bin/vitest run",
  "$out = (npm test)",
  "NAME='two words' npm test",
  'A=1 B="x y" npm test',
  'x="$(npm test)"',
  'powershell -Command "if ($ok) { npm test }"',
];
const LIGHT = [
  "git status",
  "grep -rn vitest src",
  'rg "npm test" docs',
  "cat test_fast.py",
  "python game_check.py",
  "npm view vitest version",
  "npx vitest --version",
  'git commit -m "add vitest tests"',
  "ls test",
  'python -c "import pytest"',
  "sed -n 1,20p tools/fast.py",
  "node script.mjs",
  "python tools/test_notes/show.py",
  "git log --oneline -- tools/test_fast.py",
  'rg "vitest|pytest|jest" src',
  "grep -E 'a|npm test' x.md",
  'git commit -m "Fix guard\nnpm test is green"',
  "cat > n.md <<'EOF'\nRun:\nnpm test\nEOF",
  "python - <<'EOF'\npytest = 1\nEOF",
  "rg -F '$(npm test)'",
  'rg -F "\\$(npm test)" docs',
  "vp fmt src/hooks/AgentRules.ts",
  "../../node_modules/.bin/vp fmt a.ts",
  "$text = Get-Content test.md",
  "python show.py -c test",
  "cat <<<'npm test'",
  "npm -w test view vitest",
  "cat > a.md <<'A'\nnpm test\nA\ncat > b.md <<'B'\nnpm run build\nB",
  "$text = 'npm test'",
  '$text = "npm test"',
  "$env:NOTE += 'npm test'",
  "$list = @('npm test', 'npm run build')",
  "$x = ('npm test')",
  "TEXT='npm test'",
  "TEXT='npm test' git status",
  'TEXT="npm test" && echo "$TEXT"',
  "if ($ok) { git status }",
  "if ($ok) { 'npm test' }",
  'if ($ok) { "npm test" } else { "npm run build" }',
  "'npm test' | Out-File note.txt",
  ". ./env.sh",
  "& 'C:\\Program Files (x86)\\Git\\cmd\\git.exe' status",
  'cmd /c "C:\\Program Files\\Git\\cmd\\git.exe" status',
  'pwsh -Command "Test-Path C:\\Tools\\ffmpeg.exe"',
  'cmd /c "dir C:\\Tools\\ffmpeg.exe"',
  'cat "docs/how to npm test.md"',
  "$out = & 'C:\\Program Files\\nodejs\\npm.cmd' view vitest",
  "rm -rf ${DIR}/vitest",
  "echo {npm,test}",
  "echo 'if ($ok) { npm test }'",
  'git commit -m "if (ok) { npm test }"',
  "curl -d '{ npm test }' http://localhost",
  "",
];

describe("heavy commands", () => {
  it.each(HEAVY)("holds back %s", (command) => {
    assert.isTrue(Rules.isHeavyCommand(command, game));
  });
  it.each(LIGHT)("leaves %s alone", (command) => {
    assert.isFalse(Rules.isHeavyCommand(command, game));
  });
  it.each([
    ["quotes", '"x" '.repeat(50_000)],
    ["quotes under the length limit", '"x" '.repeat(12_400)],
    ["shell quotes", 'sh -c "" '.repeat(5_500)],
    ["an open quote full of the other one", `& "${"' ".repeat(24_000)}`],
    ["a quoted text full of the other one", `& '${'" '.repeat(24_000)}'`],
    ["spaces in quotes", `& '${" ".repeat(48_000)}`],
    ["shell names", `${"sh ".repeat(8_000)}${'""'.repeat(12_000)}`],
    ["open heredocs", "<<a\n".repeat(12_400)],
    ["closed heredocs", "<<a\na\n".repeat(8_000)],
    ["one long line", "node ".repeat(9_900)],
    ["spaces", `a${" ".repeat(49_000)}b`],
    ["assignments", "a=b ".repeat(12_400)],
    ["one long assignment", `a=${"b".repeat(49_000)}'`],
    ["blocks", "{ ".repeat(24_000)],
    ["brackets", "(".repeat(49_000)],
  ])("reads through a long command of %s", (_name, command) => {
    // Work that grows with the square of the length would run into the project's timeout.
    assert.isFalse(Rules.isHeavyCommand(command, game));
  });
  it("refuses only during a game and without the user's word", () => {
    assert.include(Rules.gameRefusal("npm test", game, "bodycam"), "playing (bodycam)");
    assert.isNull(Rules.gameRefusal("npm test", game, null));
    assert.isNull(Rules.gameRefusal("npm test", { ...game, enabled: false }, "bodycam"));
    assert.isNull(Rules.gameRefusal('npm test # GAME-OK: "run it"', game, "bodycam"));
  });
});

describe("running game", () => {
  const now = 1_000_000;
  const watchState = (name: string | null, at: number) =>
    JSON.stringify({ confirmed: { game: name, editing: null }, checked_at: at, extra: 1 });
  it("reads either file and drops old signs", () => {
    const read = (heartbeat: string, watch = "") =>
      Rules.runningGame({ heartbeat, watchState: watch }, 600, now);
    assert.equal(read(`active|${now}|rustclient`), "rustclient");
    assert.isNull(read(`active|${now - 700}|rustclient`));
    assert.isNull(read(`idle|${now}|rustclient`));
    assert.equal(read("", watchState("rainbowsix", now)), "rainbowsix");
    assert.isNull(read("", watchState("rainbowsix", now - 700)));
    assert.isNull(read("", watchState(null, now)));
    assert.isNull(read("broken", "{"));
  });
});

describe("planning models", () => {
  const neon = { instanceId: "antigravity", driver: "antigravity", model: "gemini-4-neon" };
  const refused = (launch: Parameters<typeof Rules.plannerRefusal>[0]) =>
    Rules.plannerRefusal(launch, planner) !== null;
  it("needs the line in what the agent wrote", () => {
    assert.isTrue(refused({ ...neon, texts: ["make it 4x faster"] }));
    assert.isTrue(refused({ ...neon, texts: [undefined] }));
    assert.isTrue(refused({ ...neon, texts: ["PACE-OVERRIDE: D851"] }));
    assert.isFalse(refused({ ...neon, texts: [`${LINE}: plan it.`] }));
    assert.isFalse(refused({ ...neon, texts: ["and now part two", `${LINE}: plan it.`] }));
  });
  it("knows a planner by model, instance or driver, and leaves others alone", () => {
    assert.isTrue(refused({ instanceId: "other", model: "Gemini-4-Neon", texts: ["x"] }));
    assert.isTrue(refused({ instanceId: "antigravity_2", model: "x", texts: ["x"] }));
    assert.isTrue(refused({ instanceId: "mine", driver: "antigravity", model: "x", texts: [] }));
    assert.isFalse(
      refused({
        instanceId: "claudeAgent",
        driver: "claudeAgent",
        model: "claude-sonnet-5-6",
        texts: ["compare with gemini-4-neon on antigravity"],
      }),
    );
  });
});

const layerTest = Rules.layer.pipe(
  Layer.provideMerge(
    ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "t3-agent-rules-test-" }),
  ),
  Layer.provideMerge(NodeServices.layer),
);

describe("rules file", () => {
  it.effect("is off without a file, follows the file, and lets work run when it is broken", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const rules = yield* AgentRules;
      yield* fileSystem.makeDirectory(stateDir, { recursive: true });
      const file = path.join(stateDir, Rules.AGENT_RULES_FILE);
      const heartbeatFile = path.join(stateDir, "game.txt");
      const neon = { instanceId: "antigravity", model: "gemini-4-neon", texts: ["build it"] };

      assert.isFalse(yield* rules.gameRuleEnabled);
      assert.isNull(yield* rules.refuseCommand("npm test"));
      assert.isNull(yield* rules.refuseLaunch(neon));

      yield* fileSystem.writeFileString(
        file,
        JSON.stringify({ game: { ...game, heartbeatFile, watchStateFile: "" }, planner }),
      );
      yield* TestClock.adjust("2 seconds");
      assert.isTrue(yield* rules.gameRuleEnabled);
      assert.isNotNull(yield* rules.refuseLaunch(neon));
      assert.isNull(yield* rules.refuseCommand("npm test"));
      yield* fileSystem.writeFileString(heartbeatFile, "active|2|rustclient");
      yield* TestClock.adjust("2 seconds");
      assert.include(yield* rules.refuseCommand("npm test"), "rustclient");
      assert.isNull(yield* rules.refuseCommand("git status"));

      yield* fileSystem.writeFileString(
        file,
        JSON.stringify({ game: { ...game, heartbeatFile, scripts: "(" }, planner: undefined }),
      );
      yield* TestClock.adjust("2 seconds");
      assert.isNull(yield* rules.refuseCommand("npm test"));

      yield* fileSystem.writeFileString(file, "{");
      yield* TestClock.adjust("2 seconds");
      assert.isFalse(yield* rules.gameRuleEnabled);
      assert.isNull(yield* rules.refuseCommand("npm test"));
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("lets work run when a file never answers", () =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const real = yield* FileSystem.FileSystem;
      const stuck = yield* Ref.make("rules");
      const rulesText = JSON.stringify({
        game: { ...game, heartbeatFile: "heartbeat", watchStateFile: "watch" },
        planner,
      });
      const rules = yield* Rules.make.pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...real,
          readFileString: (file: string) =>
            Effect.flatMap(Ref.get(stuck), (which) => {
              const isRules = file.startsWith(stateDir);
              if (which === "defect") return Effect.die("broken");
              if (which === "rules" ? isRules : !isRules) return Effect.never;
              return Effect.succeed(isRules ? rulesText : "");
            }),
        }),
      );
      const settles = Effect.fnUntraced(function* <A>(effect: Effect.Effect<A>) {
        const fiber = yield* Effect.forkChild(effect);
        yield* TestClock.adjust("1 second");
        assert.isDefined(fiber.pollUnsafe());
        const value = yield* Fiber.join(fiber);
        yield* TestClock.adjust("2 seconds");
        return value;
      });
      const neon = { instanceId: "antigravity", model: "gemini-4-neon", texts: ["build it"] };

      assert.isFalse(yield* settles(rules.gameRuleEnabled));
      assert.isNull(yield* settles(rules.refuseCommand("npm test")));
      assert.isNull(yield* settles(rules.refuseLaunch(neon)));
      yield* Ref.set(stuck, "state files");
      assert.isTrue(yield* settles(rules.gameRuleEnabled));
      assert.isNull(yield* settles(rules.refuseCommand("npm test")));
      yield* Ref.set(stuck, "defect");
      assert.isFalse(yield* settles(rules.gameRuleEnabled));
      assert.isNull(yield* settles(rules.refuseCommand("npm test")));
      assert.isNull(yield* settles(rules.refuseLaunch(neon)));
    }).pipe(Effect.provide(layerTest)),
  );
});
