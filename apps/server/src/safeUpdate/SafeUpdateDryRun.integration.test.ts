// oxlint-disable effecttsgo/node-builtin-import -- synchronous Node builtin outside an Effect context
/**
 * Opt-in, Windows-only dry run of t3_safe_update: SAFE_UPDATE_DRY_RUN_WATCHDOG=<skill>\scripts\t3-update-watchdog.ps1.
 * Real service, host (Scheduled Task running the skill watchdog) and this worktree's server as the
 * restarted T3, on a temp base dir. Fake: installers, installed app, preflight and threads.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import packageJson from "../../package.json" with { type: "json" };
import * as ServerConfig from "../config.ts";
import * as DispatchHold from "../orchestration-v2/DispatchHold.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as SafeUpdateConfig from "./SafeUpdateConfig.ts";
import type * as Intent from "./SafeUpdateIntent.ts";
import * as SafeUpdateService from "./SafeUpdateService.ts";
import { expect, it } from "@effect/vitest";
import type {
  OrchestrationV2ServerCommand,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

const WATCHDOG = process.env.SAFE_UPDATE_DRY_RUN_WATCHDOG ?? "";
const KEEP = process.env.SAFE_UPDATE_DRY_RUN_KEEP === "1";
const ENABLED =
  HostProcess.Platform.defaultValue() === "win32" && WATCHDOG !== "" && NodeFS.existsSync(WATCHDOG);
const TARGET = packageJson.version; // the real server below reports this version
/**
 * The old T3 Code is a plain copy of node.exe, so its version is Node's: the watchdog reads the version
 * from the exe and asks the old server for the same one, before the update and after a rollback.
 */
const FROM = process.versions.node;
const ISSUER = ThreadId.make("dry-run-issuer");
const A = ThreadId.make("dry-run-thread-a");
const SERVER_DIR = NodePath.resolve(import.meta.dirname, "../..");
const POWERSHELL = NodePath.join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32\\WindowsPowerShell\\v1.0\\powershell.exe",
);

const SETUP_CS = String.raw`
using System; using System.IO; using System.Reflection;
[assembly: AssemblyFileVersion("@V@")]
public static class FakeSetup@T@ {
  public static int Main(string[] args) {
    if (Array.IndexOf(args, "/S") < 0) return 3;
    File.AppendAllText(@"@HISTORY@", "@V@@KIND@" + Environment.NewLine);
    string kind = Environment.GetCommandLineArgs().Length > 0 ? "@KIND@" : "";
    if (kind == "-fail") return 2;
    File.Copy(@"@PAYLOAD@", Path.Combine(@"@DIR@", "T3 Code (Fake).exe"), true);
    Directory.CreateDirectory(Path.Combine(@"@DIR@", "resources"));
    File.WriteAllText(Path.Combine(@"@DIR@", "resources", "app.asar"), "app @V@");
    File.WriteAllText(Path.Combine(@"@DIR@", "resources", "server.asar"), "server @V@");
    return 0;
  }
}`;
/** The fake resources/*.asar the fake setup writes for a version (UTF-8, no BOM). */
const asar = (name: "app" | "server", version: string) =>
  NodeCrypto.createHash("sha256").update(`${name} ${version}`, "utf8").digest("hex");
const APP_CS = String.raw`
using System; using System.Threading; using System.Reflection;
[assembly: AssemblyFileVersion("@V@")]
public static class FakeApp@T@ { public static void Main() { Thread.Sleep(TimeSpan.FromMinutes(20)); } }`;

/**
 * The old version's server, run by the installed exe: names itself next to the database and answers
 * with its version. Arguments: server-runtime.json, version.
 */
const OLD_SERVER_MJS = `import { renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
const [runtimeFile, serverVersion] = process.argv.slice(2);
const server = createServer((request, response) => {
  const known = request.url === "/.well-known/t3/environment";
  response.writeHead(known ? 200 : 404, { "content-type": "application/json" });
  response.end(JSON.stringify(known ? { environmentId: "dry-run-old", serverVersion } : {}));
});
server.listen(0, "127.0.0.1", () => {
  const { port } = server.address();
  const origin = "http://127.0.0.1:" + port;
  const startedAt = new Date().toISOString();
  const record = { version: 1, pid: process.pid, port, origin, startedAt, serverVersion };
  writeFileSync(runtimeFile + ".tmp", JSON.stringify(record));
  renameSync(runtimeFile + ".tmp", runtimeFile);
});
`;

/** Passes and names the payload the fake target setup installs (@EXE@/@APP@/@SERVER@ hashes). */
const PREFLIGHT_PS1 = `param($Installer, $Sha256, $TargetVersion, $DatabaseFile, $WorkDir, $ReceiptFile)
Set-Content -LiteralPath (Join-Path (Split-Path -Parent $WorkDir) 'fake-preflight.txt') -Value "$TargetVersion $Sha256"
$payload = [ordered]@{ 'T3 Code (Fake).exe' = '@EXE@'; 'resources/app.asar' = '@APP@'; 'resources/server.asar' = '@SERVER@' }
[ordered]@{ result = 'pass'; sha256 = $Sha256; targetVersion = $TargetVersion; payloadHashes = $payload } | ConvertTo-Json | Set-Content -LiteralPath $ReceiptFile -Encoding utf8
exit 0
`;

const powershell = (command: string) => {
  const done = NodeChildProcess.spawnSync(
    POWERSHELL,
    ["-NoProfile", "-NonInteractive", "-Command", command],
    {
      encoding: "utf8",
      windowsHide: true,
    },
  );
  if (done.status !== 0) throw new Error(done.stderr || done.stdout);
  return done.stdout;
};
/** Cleanup: never fails the test (a process or task may already be gone). */
const powershellBestEffort = (command: string) =>
  void NodeChildProcess.spawnSync(
    POWERSHELL,
    ["-NoProfile", "-NonInteractive", "-Command", command],
    {
      windowsHide: true,
    },
  );
const sha256 = (file: string) =>
  NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(file)).digest("hex");
const readJson = <T>(file: string): T | undefined => {
  try {
    return JSON.parse(NodeFS.readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as T;
  } catch {
    return undefined;
  }
};
/**
 * The Scheduled Task does not inherit this process's environment, so the launcher itself is told to
 * write its toast to a file and to post no alert on the real board.
 */
const muteLauncher = (launcher: string, toastFile: string) => {
  let script = NodeFS.readFileSync(launcher, "utf8");
  for (const [from, to] of [
    [
      "$ErrorActionPreference = 'Stop'",
      `$ErrorActionPreference = 'Stop'\n$env:T3_UPDATE_TOAST_XML_FILE = '${toastFile.replace(/'/g, "''")}'`,
    ],
    [
      "& $WatchdogScript -PlanFile $PlanFile",
      "& $WatchdogScript -PlanFile $PlanFile -BoardScript ''",
    ],
  ] as const) {
    if (script.split(from).length !== 2) throw new Error(`launcher changed, not muted: ${from}`);
    script = script.replace(from, () => to);
  }
  NodeFS.writeFileSync(launcher, script);
};
const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = NodeNet.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });

function shell(
  id: ThreadId,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    id,
    projectId: ProjectId.make("dry-run-project"),
    title: `Dry run ${id}`,
    providerInstanceId: ProviderInstanceId.make("claude"),
    modelSelection: { instanceId: ProviderInstanceId.make("claude"), model: "test-model" },
    runtimeMode: "full-access",
    interactionMode: "default",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeRunId: null,
    latestVisibleMessage: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    lastVisitedAt: null,
    deletedAt: null,
    branch: null,
    linkedPullRequest: null,
    status: "idle",
    activityRunStatus: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    latestRunId: null,
    latestRunHumanAuthored: true,
    latestRunRequestedAt: null,
    latestRunStartedAt: null,
    latestRunCompletedAt: null,
    latestUserMessageAt: null,
    createdAt: DateTime.makeUnsafe(0),
    updatedAt: DateTime.makeUnsafe(0),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    ...overrides,
  };
}
type Message = Extract<OrchestrationV2ServerCommand, { readonly type: "message.dispatch" }>;
const kindOf = (message: Message) => message.commandId.split(":")[3];

const CLIENT: RequestInit = {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    client_name: "Dry run",
    redirect_uris: ["http://localhost/callback"],
    grant_types: ["authorization_code", "refresh_token"],
    token_endpoint_auth_method: "none",
  }),
};
const statusOf = async (url: string, init?: RequestInit) =>
  // oxlint-disable-next-line effecttsgo/global-fetch -- plain requests to a separate server process, outside any Effect.
  (await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) })).status;

/** Files written by the out-of-process watchdog and server are the milestones here. */
const waitFor = <T>(probe: () => T | undefined | false, seconds: number, what: string) =>
  Effect.promise(() =>
    expect
      .poll(probe, { timeout: seconds * 1000, interval: 500, message: `waiting for ${what}` })
      .toBeTruthy(),
  ).pipe(Effect.map(() => probe() as T));

/** One isolated world: temp base dir, fake install, fake installers, store, fake threads. */
const world = Effect.fn("dryRun.world")(function* (
  kind: "ok" | "fail" | "stall" | "late" | "claimed",
) {
  const tmp = NodeFS.realpathSync.native(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-dry-run-")),
  );
  const dirs = {
    tmp,
    base: NodePath.join(tmp, "home"),
    install: NodePath.join(tmp, "install"),
    store: NodePath.join(tmp, "store"),
    fakes: NodePath.join(tmp, "fakes"),
    user: NodePath.join(tmp, "user"),
  };
  for (const dir of Object.values(dirs)) NodeFS.mkdirSync(dir, { recursive: true });
  const history = NodePath.join(tmp, "setup-history.txt");
  const compile: Array<string> = ["$ErrorActionPreference = 'Stop'"];
  const build = (name: string, source: string) => {
    const src = NodePath.join(dirs.fakes, `${name}.cs`);
    NodeFS.writeFileSync(src, source);
    compile.push(
      `Add-Type -TypeDefinition ([IO.File]::ReadAllText('${src}')) -OutputAssembly '${NodePath.join(dirs.fakes, `${name}.exe`)}' -OutputType WindowsApplication`,
    );
    return NodePath.join(dirs.fakes, `${name}.exe`);
  };
  const tag = (value: string) => value.replace(/[^A-Za-z0-9]/g, "_");
  const setup = (version: string, payload: string, suffix: "" | "-fail") =>
    build(
      `setup-${version}${suffix}`,
      SETUP_CS.replaceAll("@V@", version)
        .replace("@T@", tag(version + suffix))
        .replaceAll("@KIND@", suffix)
        .replace("@HISTORY@", history)
        .replace("@PAYLOAD@", () => payload)
        .replaceAll("@DIR@", dirs.install),
    );
  const targetApp = build(
    `app-${TARGET}`,
    APP_CS.replace("@V@", TARGET).replace("@T@", tag(TARGET)),
  );
  const fromSetup = setup(FROM, process.execPath, "");
  const targetSetup = setup(TARGET, targetApp, kind === "fail" ? "-fail" : "");
  powershell(compile.join("; "));

  NodeFS.copyFileSync(fromSetup, NodePath.join(dirs.store, `${FROM}.exe`));
  NodeFS.writeFileSync(NodePath.join(dirs.store, `${FROM}.exe.sha256`), sha256(fromSetup));
  const installedExe = NodePath.join(dirs.install, "T3 Code (Fake).exe");
  NodeFS.copyFileSync(process.execPath, installedExe);
  NodeFS.mkdirSync(NodePath.join(dirs.install, "resources"));
  for (const name of ["app", "server"])
    NodeFS.writeFileSync(
      NodePath.join(dirs.install, "resources", `${name}.asar`),
      `${name} ${FROM}`,
    );
  const preflight = NodePath.join(tmp, "preflight-pass.ps1");
  NodeFS.writeFileSync(
    preflight,
    PREFLIGHT_PS1.replace("@EXE@", sha256(targetApp))
      .replace("@APP@", asar("app", TARGET))
      .replace("@SERVER@", asar("server", TARGET)),
  );
  const db = NodePath.join(dirs.base, "userdata", "statev2.sqlite");
  NodeFS.mkdirSync(NodePath.dirname(db), { recursive: true });
  /** Rows of a table that T3 does not know: what was in the database at some moment. */
  const database = <T>(use: (open: NodeSqlite.DatabaseSync) => T) => {
    const open = new NodeSqlite.DatabaseSync(db, { timeout: 10_000 });
    try {
      return use(open);
    } finally {
      open.close();
    }
  };
  const addRow = (text: string) =>
    void database((open) => open.prepare("INSERT INTO dry_run_rows VALUES (?)").run(text));
  const rows = () =>
    database((open) =>
      open
        .prepare("SELECT text FROM dry_run_rows ORDER BY rowid")
        .all()
        .map((row) => row.text),
    );
  const tables = () =>
    database((open) =>
      open
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => row.name),
    );
  // Nothing of T3's own is in it; the real server migrates it.
  database((open) =>
    open.exec("PRAGMA journal_mode = WAL; CREATE TABLE dry_run_rows (text TEXT NOT NULL)"),
  );
  addRow("long before the update");
  const servers: Array<NodeChildProcess.ChildProcess> = [];
  const runtimeFile = NodePath.join(NodePath.dirname(db), "server-runtime.json");
  const oldServerScript = NodePath.join(dirs.fakes, "apps", "server", "dist", "bin.mjs");
  NodeFS.mkdirSync(NodePath.dirname(oldServerScript), { recursive: true });
  NodeFS.writeFileSync(oldServerScript, OLD_SERVER_MJS);
  /** The old desktop app and its server are the same exe, as Electron runs them. */
  const launch = (args: ReadonlyArray<string>) => {
    const child = NodeChildProcess.spawn(installedExe, args, {
      cwd: dirs.user,
      env: { SystemRoot: process.env.SystemRoot, USERPROFILE: dirs.user, TEMP: tmp, TMP: tmp },
      windowsHide: true,
      stdio: "ignore",
      detached: true,
    });
    child.unref();
    return child;
  };
  /** The server of the old version; after a rollback the relaunched fake app starts none itself. */
  const startOldServer = Effect.fn("dryRun.startOldServer")(function* () {
    const child = launch([oldServerScript, runtimeFile, FROM]);
    servers.push(child);
    yield* waitFor(
      () => readJson<{ pid: number }>(runtimeFile)?.pid === child.pid,
      60,
      "the old server's runtime record",
    );
    return child;
  });
  const oldApp = launch(["-e", "setInterval(() => {}, 60_000)"]);
  const oldBackend = yield* startOldServer();
  /** Freezes or thaws the one process that `ids`, a PowerShell expression, finds. */
  const freeze = (ids: string, action: "Suspend" | "Resume") => {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `Add-Type -Name P -Namespace DryRun -MemberDefinition '[DllImport("ntdll.dll")] public static extern int Nt${action}Process(IntPtr h);'`,
      `$ids = @(${ids})`,
      `if ($ids.Count -ne 1) { throw "expected one process, found $($ids.Count)" }`,
      `$code = [DryRun.P]::Nt${action}Process((Get-Process -Id $ids[0]).Handle)`,
      `if ($code -ne 0) { throw "Nt${action}Process returned $code" }`,
    ].join("\n");
    const done = NodeChildProcess.spawnSync(
      POWERSHELL,
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      { encoding: "utf8", windowsHide: true },
    );
    if (done.status !== 0) throw new Error(done.stderr || done.stdout);
  };
  /** The real watchdog (its PowerShell process) of one update. */
  const watchdogProcess = (id: string, action: "Suspend" | "Resume") =>
    freeze(
      `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'powershell.exe' -and $_.CommandLine -like '*${id}*plan.json*' } | ForEach-Object { $_.ProcessId }`,
      action,
    );

  const shells = new Map<ThreadId, OrchestrationV2ThreadShell>([
    [ISSUER, shell(ISSUER, { activeRunId: RunId.make("run-issuer") })],
    [A, shell(A, { activeRunId: RunId.make("run-a") })],
  ]);
  const sent: Array<Message> = [];
  /** Threads whose messages reached a run that started. */
  const pickedUp = new Set<ThreadId>();
  const threads = Layer.mock(ThreadManagementService.ThreadManagementService)({
    listActiveShellIndex: () =>
      Effect.sync(() =>
        Array.from(shells.values(), (entry) => ({
          ...entry,
          mayBeLive: true,
          hasRemoteTasks: false,
          openRunSenderThreadId: null,
        })),
      ),
    getShellSnapshot: () =>
      Effect.sync(() => ({
        schemaVersion: 1 as const,
        snapshotSequence: 0,
        threads: Array.from(shells.values()),
        archivedThreads: [],
      })),
    getThreadRecords: (threadId) =>
      Effect.sync(
        () =>
          ({
            runs: sent
              .filter((message) => message.threadId === threadId && pickedUp.has(threadId))
              .map(({ messageId }) => ({
                userMessageId: messageId,
                startedAt: DateTime.makeUnsafe(0),
              })),
          }) as never,
      ),
    getThreadShell: (threadId) => Effect.sync(() => shells.get(threadId) ?? null),
    // A thread in the middle of a turn gets its notice steered into that turn.
    sendToThread: (input) =>
      Effect.sync(() => {
        sent.push({
          type: "message.dispatch",
          commandId: input.commandId,
          threadId: input.threadId,
          messageId: input.messageId,
          text: input.text,
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "agent",
          creationSource: "server",
        });
        return {} as never;
      }),
    dispatch: (command) =>
      Effect.sync(() => {
        if (command.type === "message.dispatch") sent.push(command);
        return { sequence: 1, storedEvents: [] };
      }),
  });
  const orchestrator = Layer.mock(Orchestrator.OrchestratorV2)({
    resumeQueuedRunsAfterUpdateHold: () => Effect.succeed(0),
  });
  const realHost = yield* SafeUpdateService.SafeUpdateHost.pipe(
    Effect.provide(
      SafeUpdateService.hostLayer.pipe(Layer.provide(Layer.succeed(HostProcess.Platform, "win32"))),
    ),
  );
  // Never fall back to the live install dir: every update here names the temp install.
  const host = Layer.succeed(
    SafeUpdateService.SafeUpdateHost,
    SafeUpdateService.SafeUpdateHost.of({
      ...realHost,
      defaultInstallDir: Option.none(),
      launchWatchdog: (input) =>
        Effect.suspend(() => {
          muteLauncher(input.scriptFile, NodePath.join(tmp, "toast.xml"));
          return realHost.launchWatchdog(input);
        }),
    }),
  );
  const config = ServerConfig.layerTest(SERVER_DIR, dirs.base);
  // Built here so its database stays open for as long as the test runs.
  const outbox = Layer.succeedContext(
    yield* Layer.build(EffectOutbox.layer.pipe(Layer.provide(SqlitePersistence.layerMemory))),
  );
  const limits: SafeUpdateConfig.SafeUpdateLimits = {
    ...SafeUpdateConfig.defaults,
    etaReplyMinutes: 1,
    alignedCapMinutes: 1,
    pickupMinutes: 0,
    armTimeoutMinutes: 6,
    goTimeoutMinutes: 2,
    ackTimeoutSeconds: 120,
    pollSeconds: 1,
    watchdogScript: Option.some(WATCHDOG),
    installerStoreDir: Option.some(dirs.store),
    preflightScript: Option.some(preflight),
    // "stall": the server gives up on a released watchdog after 15 s instead of 5 min.
    closeStallMinutes: kind === "stall" ? 0.25 : SafeUpdateConfig.defaults.closeStallMinutes,
  };
  /** One server process in-process; a second call is T3 after a restart. */
  const boot = (runningVersion: string) =>
    Effect.gen(function* () {
      const hold = yield* DispatchHold.DispatchHold.pipe(Effect.provide(DispatchHold.layer));
      const service = yield* SafeUpdateService.make({ runningVersion, drive: false }).pipe(
        Effect.provide(
          Layer.mergeAll(
            threads,
            orchestrator,
            host,
            config,
            Layer.succeed(DispatchHold.DispatchHold, hold),
            outbox,
            Layer.succeed(SafeUpdateConfig.SafeUpdateConfig, limits),
          ),
        ),
      );
      return { service, hold };
    });
  const files = (id: string) => {
    const dir = NodePath.join(dirs.base, "runtime", "safe-update", id);
    return {
      dir,
      plan: NodePath.join(dir, "plan.json"),
      status: NodePath.join(dir, "status.json"),
      go: NodePath.join(dir, "go.json"),
      ack: NodePath.join(dir, "ack.json"),
      log: NodePath.join(dir, "watchdog.log"),
      archived: NodePath.join(dir, "intent.final.json"),
      preflight: NodePath.join(dir, "rollback", "fake-preflight.txt"),
    };
  };
  const status = (id: string) => readJson<Intent.WatchdogStatus>(files(id).status);
  const installedVersion = () =>
    powershell(
      `[Diagnostics.FileVersionInfo]::GetVersionInfo('${installedExe}').FileVersion`,
    ).trim();
  const taskIds: Array<string> = [];

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const server of servers)
        if (server.pid !== undefined && server.exitCode === null)
          NodeChildProcess.spawnSync("taskkill.exe", ["/PID", String(server.pid), "/T", "/F"], {
            windowsHide: true,
          });
      const quoted = tmp.replace(/'/g, "''");
      powershellBestEffort(
        `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${quoted}\\', [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
      );
      // A watchdog still running (e.g. left suspended by a failed stall run): its plan is in tmp.
      powershellBestEffort(
        `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'powershell.exe' -and $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains('${quoted}\\home\\runtime\\safe-update\\') -and $_.CommandLine.Contains('plan.json') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
      );
      // The watchdog removes its own task when it ends; this only covers a run cut short.
      for (const id of taskIds)
        powershellBestEffort(
          `Unregister-ScheduledTask -TaskName 'T3CodeSafeUpdate-${id}' -Confirm:$false -ErrorAction SilentlyContinue`,
        );
      if (!KEEP)
        NodeFS.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    }),
  );

  /** This worktree's server as the restarted T3, on the same isolated base dir. */
  const startRealServer = Effect.fn("dryRun.startRealServer")(function* () {
    const port = yield* Effect.promise(freePort);
    const blocked =
      /^(T3CODE_|ELECTRON_|NODE_|VITE|OTEL_|ANTHROPIC_|OPENAI_|CLAUDE|CODEX_|GEMINI_|GOOGLE_API|CURSOR_|GITHUB_TOKEN$|GH_TOKEN$)/i;
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env))
      if (value !== undefined && !blocked.test(key)) env[key] = value;
    for (const sub of ["AppData/Roaming", "AppData/Local", "codex", "claude"])
      NodeFS.mkdirSync(NodePath.join(dirs.user, sub), { recursive: true });
    Object.assign(env, {
      HOME: dirs.user,
      USERPROFILE: dirs.user,
      APPDATA: NodePath.join(dirs.user, "AppData", "Roaming"),
      LOCALAPPDATA: NodePath.join(dirs.user, "AppData", "Local"),
      CODEX_HOME: NodePath.join(dirs.user, "codex"),
      CLAUDE_CONFIG_DIR: NodePath.join(dirs.user, "claude"),
      T3CODE_NO_BROWSER: "true",
      T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "false",
      T3CODE_TAILSCALE_SERVE: "false",
      T3CODE_TELEMETRY_ENABLED: "false",
      T3CODE_SAFE_UPDATE_WATCHDOG_SCRIPT: WATCHDOG,
      T3CODE_SAFE_UPDATE_PREFLIGHT_SCRIPT: preflight,
      T3CODE_SAFE_UPDATE_INSTALLER_STORE: dirs.store,
      T3CODE_SAFE_UPDATE_POLL_SECONDS: "1",
      T3CODE_SAFE_UPDATE_PICKUP_MINUTES: "1",
      T3CODE_SAFE_UPDATE_VERDICT_WAIT_MINUTES: "3",
      // "claimed": as long as this rehearsal's watchdog waits, so this server may take the decision
      // 6 min (120 + 240 s) after the relaunch, not 12.
      ...(kind === "claimed" ? { T3CODE_SAFE_UPDATE_ACK_TIMEOUT_SECONDS: "120" } : {}),
    });
    const log = NodeFS.openSync(NodePath.join(tmp, "real-server.log"), "a");
    // The watchdog only trusts a server that runs from the install, as Electron's does.
    const serverExe = NodePath.join(dirs.install, "T3 Code Server (Fake).exe");
    NodeFS.copyFileSync(process.execPath, serverExe);
    const child = NodeChildProcess.spawn(
      serverExe,
      [
        "src/bin.ts",
        "start",
        "--mode",
        "desktop",
        "--no-browser",
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--base-dir",
        dirs.base,
      ],
      { cwd: SERVER_DIR, env, windowsHide: true, stdio: ["ignore", log, log] },
    );
    servers.push(child);
    return child;
  });
  const origin = () => readJson<{ origin: string }>(runtimeFile)?.origin ?? "";
  /** HTTP status of a request that writes the database: the registration of an MCP client. */
  const register = () => Effect.promise(() => statusOf(`${origin()}/oauth/mcp/register`, CLIENT));
  /** HTTP status of a request that only reads. */
  const read = () => Effect.promise(() => statusOf(`${origin()}/.well-known/t3/environment`));

  return {
    dirs,
    shells,
    pickedUp,
    sent,
    boot,
    files,
    status,
    installedVersion,
    history: () => (NodeFS.existsSync(history) ? NodeFS.readFileSync(history, "utf8") : ""),
    targetSetup,
    targetSha: sha256(targetSetup),
    oldApp,
    oldBackend,
    watchdogProcess,
    freeze,
    addRow,
    rows,
    tables,
    register,
    read,
    rollbackClaim: (id: string) =>
      readJson<{ by: string }>(NodePath.join(files(id).dir, "rollback.claim")),
    closeClaim: (id: string) =>
      readJson<{ by: string }>(NodePath.join(files(id).dir, "close.claim")),
    taskIds,
    startOldServer,
    startRealServer,
    serverLog: () => NodeFS.readFileSync(NodePath.join(tmp, "real-server.log"), "utf8"),
  };
});

type World = Effect.Success<ReturnType<typeof world>>;
type Server = Effect.Success<ReturnType<World["boot"]>>;

/** queue -> ETA round -> aligned target -> quiesce -> watchdog armed -> go. */
const throughGo = Effect.fn("dryRun.throughGo")(function* (
  w: World,
  old: Server,
  beforeGo: (id: string) => void = () => {},
) {
  const queued = yield* old.service.enqueue({
    issuingThreadId: ISSUER,
    installerPath: w.targetSetup,
    sha256: w.targetSha,
    targetVersion: TARGET,
    installDir: w.dirs.install,
  });
  w.taskIds.push(queued.intentId);
  const id = queued.intentId;
  const plan = readJson<Intent.WatchdogPlan>(w.files(id).plan);
  expect(plan?.preflightScript).toMatch(/preflight-pass\.ps1$/);
  expect(plan?.installerStoreDir).toBe(w.dirs.store);

  // ETA round: the other running thread is asked (the issuer was asked in the tool result).
  expect(yield* old.service.step).toEqual(Option.some("collecting_eta"));
  expect(w.sent.filter((m) => kindOf(m) === "eta_request").map((m) => m.threadId)).toEqual([A]);
  yield* old.service.reportEta({ threadId: ISSUER, minutes: 0, savePoint: "queued the update" });
  yield* old.service.reportEta({ threadId: A, minutes: 1, savePoint: "commit and push" });
  // Aligned target: the largest ETA, capped; everyone gets the save point once.
  expect(yield* old.service.step).toEqual(Option.some("aligned_wait"));
  const aligned = readJson<Intent.SafeUpdateIntent>(
    NodePath.join(w.dirs.base, "runtime", "safe-update", "intent.json"),
  );
  const targetAt = Date.parse(aligned?.targetAt ?? "");
  const now = yield* Clock.currentTimeMillis;
  expect(targetAt - now).toBeGreaterThan(30_000);
  expect(targetAt - now).toBeLessThanOrEqual(61_000);
  expect(w.sent.filter((m) => kindOf(m) === "save_point").map((m) => m.threadId)).toEqual(
    expect.arrayContaining([ISSUER, A]),
  );

  // Both threads reach their save point.
  for (const threadId of [ISSUER, A])
    w.shells.set(
      threadId,
      shell(threadId, {
        latestRunId: RunId.make(`run-${threadId}`),
        latestRunStartedAt: DateTime.makeUnsafe(now - 60_000),
        latestRunCompletedAt: DateTime.makeUnsafe(now),
      }),
    );

  // The real watchdog (Scheduled Task) arms while threads work: rollback verified, fake preflight passed.
  const armed = yield* waitFor(
    () => {
      const s = w.status(id);
      if (s?.outcome !== undefined && s.outcome !== "pending")
        throw new Error(`watchdog stopped: ${s.message}`);
      return s?.phase === "armed" ? s : undefined;
    },
    300,
    "the watchdog to arm",
  );
  expect(armed.rollback?.verified).toBe(true);
  expect(armed.rollback?.installerPath).toBe(NodePath.join(w.dirs.store, `${FROM}.exe`));
  expect(NodeFS.readFileSync(w.files(id).preflight, "utf8")).toContain(`${TARGET} ${w.targetSha}`);

  beforeGo(id);
  // Quiesce, hold new runs, hand over, go.
  yield* old.service.step.pipe(
    Effect.repeat({
      // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- the server waits for real seconds of quiet; this polls for its go.
      schedule: Schedule.spaced("1 second"),
      until: () => NodeFS.existsSync(w.files(id).go),
    }),
    Effect.timeout("60 seconds"),
  );
  expect(yield* old.hold.isHeld).toBe(true);
  return id;
});

it.live.skipIf(!ENABLED)(
  "installs, the restarted real server acknowledges, continuations and pickup are checked",
  () =>
    Effect.gen(function* () {
      const w = yield* world("ok");
      const old = yield* w.boot(FROM);
      const id = yield* throughGo(w, old);

      // The watchdog closes the old app, takes the save point, installs, relaunches, waits for ack.
      yield* waitFor(() => w.status(id)?.phase === "health_check", 240, "health_check");
      expect(w.installedVersion()).toBe(TARGET);
      expect(w.history()).toContain(TARGET);

      // The restarted T3: this worktree's server on the same base dir picks the update up.
      const server = yield* w.startRealServer();
      const ack = yield* waitFor(
        () => readJson<{ id: string; serverVersion: string }>(w.files(id).ack),
        120,
        "the real server's ack",
      );
      expect(ack).toEqual({ id, serverVersion: TARGET });
      expect(yield* w.register()).toBe(503);
      expect(yield* w.read()).toBe(200);
      const done = yield* waitFor(
        () => (w.status(id)?.phase === "done" ? w.status(id) : undefined),
        120,
        "the watchdog verdict",
      );
      expect(done.outcome).toBe("installed");

      // Continuations go out; these thread ids do not exist in the real server's database, so
      // nobody picks up. The real server treats such a thread like a deleted one and leaves it out.
      const final = yield* waitFor(
        () => readJson<Intent.SafeUpdateIntent>(w.files(id).archived),
        240,
        "the pickup check",
      );
      expect(server.exitCode).toBeNull();
      expect(final.phase).toBe("done");
      expect(final.outcome?.result).toBe("installed");
      expect(final.pickup?.pickedUp).toEqual([]);
      expect(yield* w.register()).toBe(201);
      expect(w.rollbackClaim(id)).toBeUndefined();
      const log = NodeFS.readFileSync(w.files(id).log, "utf8");
      expect(log).toContain("rollback store");
      expect(log).toContain(`removed task T3CodeSafeUpdate-${id}`);
      expect(NodeFS.existsSync(NodePath.join(w.dirs.store, `${TARGET}.exe`))).toBe(true);
    }).pipe(Effect.provide(NodeServices.layer)),
  15 * 60_000,
);

it.live.skipIf(!ENABLED)(
  "a failing setup rolls back; the restarted old server resumes and alerts the issuer",
  () =>
    Effect.gen(function* () {
      const w = yield* world("fail");
      const old = yield* w.boot(FROM);
      const id = yield* throughGo(w, old);

      // The rollback relaunches the old app and then wants proof that its server works again.
      yield* waitFor(
        () =>
          NodeFS.existsSync(w.files(id).log) &&
          NodeFS.readFileSync(w.files(id).log, "utf8").includes("relaunch "),
        300,
        "the relaunch after the rollback",
      );
      yield* w.startOldServer();
      const done = yield* waitFor(
        () => (w.status(id)?.phase === "done" ? w.status(id) : undefined),
        300,
        "the rollback verdict",
      );
      expect(done.outcome).toBe("rolled_back");
      expect(done.message).toContain("install setup exit code 2");
      expect(w.installedVersion()).toBe(FROM);
      expect(w.history()).toBe(`${TARGET}-fail\r\n${FROM}\r\n`);

      // The rolled-back T3 (FROM again) restarts and continues the paused threads.
      const sentBefore = w.sent.length;
      const restarted = yield* w.boot(FROM);
      expect(yield* restarted.service.step).toEqual(Option.some("resuming"));
      const continued = w.sent.slice(sentBefore);
      const issuerContinue = continued.find(
        (m) => m.threadId === ISSUER && kindOf(m) === "continue",
      );
      expect(issuerContinue?.notification?.outcome).toBe("failed");
      expect(issuerContinue?.text).toContain("rolled back");
      // Thread A's continuation starts; the issuer's is lost.
      w.pickedUp.add(A);
      yield* restarted.service.step; // retry for the issuer
      const final = yield* restarted.service.step; // pickup check
      expect(final).toEqual(Option.some("rolled_back"));
      const archived = readJson<Intent.SafeUpdateIntent>(w.files(id).archived);
      expect(archived?.outcome?.result).toBe("rolled_back");
      expect(archived?.pickup).toMatchObject({ pickedUp: [A], missing: [ISSUER] });
      const alert = w.sent.find((m) => kindOf(m) === "alert-pickup");
      expect(alert?.threadId).toBe(ISSUER);
      expect(alert?.notification?.outcome).toBe("failed");
    }).pipe(Effect.provide(NodeServices.layer)),
  15 * 60_000,
);

it.live.skipIf(!ENABLED)(
  "a released watchdog that never closes T3: the server calls the close off, the late watchdog backs off",
  () =>
    Effect.gen(function* () {
      const w = yield* world("stall");
      const old = yield* w.boot(FROM);
      // The watchdog freezes right before go (as if it hung or died after its release).
      const id = yield* throughGo(w, old, (intentId) => w.watchdogProcess(intentId, "Suspend"));
      expect(yield* old.hold.isHeld).toBe(true);

      // 15 s without the close or a status update: the server claims the close and resumes.
      const verdict = yield* old.service.step.pipe(
        Effect.repeat({
          // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- the frozen watchdog is a real process, so the server must see real minutes pass; this polls for its verdict.
          schedule: Schedule.spaced("1 second"),
          until: (step) => Option.getOrUndefined(step) !== "handed_to_watchdog",
        }),
        Effect.timeout("60 seconds"),
      );
      expect(verdict).toEqual(Option.some("resuming"));
      expect(w.closeClaim(id)?.by).toBe("server");
      expect(yield* old.hold.isHeld).toBe(false);
      const alert = w.sent.find((m) => m.threadId === ISSUER && kindOf(m) === "continue");
      expect(alert?.notification?.outcome).toBe("failed");
      expect(alert?.text).toContain("did not close T3 Code");

      // The watchdog wakes up late, reads go, loses the close claim and touches nothing.
      w.watchdogProcess(id, "Resume");
      const done = yield* waitFor(
        () => (w.status(id)?.phase === "done" ? w.status(id) : undefined),
        120,
        "the late watchdog's verdict",
      );
      expect(done.outcome).toBe("failed");
      expect(done.message).toContain("called the update off");
      expect(w.oldApp.exitCode).toBeNull();
      expect(w.oldBackend.exitCode).toBeNull();
      expect(w.installedVersion()).toBe(FROM);
      expect(w.history()).toBe("");
    }).pipe(Effect.provide(NodeServices.layer)),
  15 * 60_000,
);

/** Installed, the real new server runs and has acknowledged, and the watchdog still checks it. */
const untilAcknowledged = Effect.fn("dryRun.untilAcknowledged")(function* (w: World, old: Server) {
  // Written after the watchdog's first copy of the database, so only the save point has it.
  const id = yield* throughGo(w, old, () => w.addRow("right before the close"));
  yield* waitFor(() => w.status(id)?.phase === "health_check", 240, "health_check");
  expect(w.installedVersion()).toBe(TARGET);
  const server = yield* w.startRealServer();
  yield* waitFor(() => readJson(w.files(id).ack), 120, "the real server's ack");
  return { id, server };
});

it.live.skipIf(!ENABLED)(
  "a new server that hangs after its ack is rolled back late: it took no work, and the old rows are back",
  () =>
    Effect.gen(function* () {
      const w = yield* world("late");
      const old = yield* w.boot(FROM);
      const { id, server } = yield* untilAcknowledged(w, old);

      // The new version has migrated the database and takes no work while it can be rolled back.
      expect(w.tables()).toContain("orchestration_events");
      expect(yield* w.register()).toBe(503);
      expect(yield* w.read()).toBe(200);
      expect(w.status(id)?.outcome).toBe("pending");
      w.addRow("written by the new version");
      w.freeze(String(server.pid), "Suspend");

      yield* waitFor(
        () => NodeFS.readFileSync(w.files(id).log, "utf8").split("relaunch ").length > 2,
        420,
        "the relaunch after the rollback",
      );
      expect(w.rollbackClaim(id)?.by).toBe("watchdog");
      expect(server.exitCode ?? server.signalCode).not.toBeNull();
      yield* w.startOldServer();
      const done = yield* waitFor(
        () => (w.status(id)?.phase === "done" ? w.status(id) : undefined),
        300,
        "the rollback verdict",
      );
      expect(done.outcome).toBe("rolled_back");
      expect(done.message).toContain(`${TARGET} acknowledged, but its server runs but does not`);
      expect(w.installedVersion()).toBe(FROM);
      expect(w.history()).toBe(`${TARGET}\r\n${FROM}\r\n`);
      // Exactly the database the old version left: its rows, nothing of the new version.
      expect(w.rows()).toEqual(["long before the update", "right before the close"]);
      expect(w.tables()).toEqual(["dry_run_rows"]);

      // The new version's server wrote the journal last; the old one goes on from there.
      const sentBefore = w.sent.length;
      const restarted = yield* w.boot(FROM);
      expect(yield* restarted.service.step).toEqual(Option.some("resuming"));
      const continued = w.sent.slice(sentBefore).filter((m) => kindOf(m) === "continue");
      expect(continued.map((m) => m.threadId).toSorted()).toEqual([ISSUER, A].toSorted());
      const alert = continued.find((m) => m.threadId === ISSUER);
      expect(alert?.notification?.outcome).toBe("failed");
      expect(alert?.text).toContain("rolled back");
    }).pipe(Effect.provide(NodeServices.layer)),
  20 * 60_000,
);

it.live.skipIf(!ENABLED)(
  "a new server that waited too long takes the decision: a late watchdog erases nothing",
  () =>
    Effect.gen(function* () {
      const w = yield* world("claimed");
      const old = yield* w.boot(FROM);
      const { id, server } = yield* untilAcknowledged(w, old);
      w.watchdogProcess(id, "Suspend");
      expect(w.status(id)?.outcome).toBe("pending");

      // Nobody gives a verdict: the server claims the decision and takes work again.
      yield* waitFor(() => w.rollbackClaim(id)?.by === "server", 420, "the server's claim");
      yield* w.register().pipe(
        Effect.repeat({
          // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- the server is a real process; this polls for its first accepted write.
          schedule: Schedule.spaced("1 second"),
          until: (status) => status === 201,
        }),
        Effect.timeout("30 seconds"),
      );
      w.addRow("work of the new version");

      // Now the server dies and the watchdog wakes up: it wants to roll back and must not.
      server.kill("SIGKILL");
      w.watchdogProcess(id, "Resume");
      const done = yield* waitFor(
        () => (w.status(id)?.phase === "done" ? w.status(id) : undefined),
        300,
        "the late watchdog's verdict",
      );
      expect(done.outcome).toBe("failed");
      expect(done.message).toContain("Nothing was rolled back, because its server has stopped");
      expect(w.installedVersion()).toBe(TARGET);
      expect(w.history()).toBe(`${TARGET}\r\n`);
      expect(w.rows()).toEqual([
        "long before the update",
        "right before the close",
        "work of the new version",
      ]);
      expect(w.tables()).toContain("orchestration_events");
    }).pipe(Effect.provide(NodeServices.layer)),
  20 * 60_000,
);
