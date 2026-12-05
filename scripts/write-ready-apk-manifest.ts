// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
// Marks a built Android APK as the one the phone app offers as "Update available".
// It copies the APK into the folder named by T3CODE_SAFE_UPDATE_READY_APK_DIR (or --dir), which
// the server only offers APKs from, and writes `ready-apk.json` beside it.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const READY_APK_MANIFEST = "ready-apk.json";
const APP_CONFIG = NodePath.join(import.meta.dirname, "..", "apps", "mobile", "app.config.ts");

function sha256OfFile(file: string) {
  const hash = NodeCrypto.createHash("sha256");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = NodeFS.openSync(file, "r");
  try {
    for (let read = NodeFS.readSync(fd, buffer); read > 0; read = NodeFS.readSync(fd, buffer))
      hash.update(buffer.subarray(0, read));
  } finally {
    NodeFS.closeSync(fd);
  }
  return hash.digest("hex");
}

/** The Maxi Android release numbers the APK is built with, as app.config.ts declares them. */
function readAppConfigVersion(appConfig: string) {
  const text = NodeFS.readFileSync(appConfig, "utf8");
  const versionName = /MAXI_ANDROID_MARKETING_VERSION = "([^"]+)"/.exec(text)?.[1];
  const versionCode = /MAXI_ANDROID_VERSION_CODE = (\d+)/.exec(text)?.[1];
  return {
    ...(versionName === undefined ? {} : { versionName }),
    ...(versionCode === undefined ? {} : { versionCode: Number(versionCode) }),
  };
}

function gitHead() {
  return NodeChildProcess.execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
    windowsHide: true,
  }).trim();
}

export function writeReadyApkManifest(input: {
  readonly apk: string;
  readonly dir: string;
  readonly buildId?: string;
  readonly versionName?: string;
  readonly versionCode?: number;
  readonly now?: Date;
  readonly appConfig?: string;
}) {
  const apkPath = NodePath.resolve(input.apk);
  if (!NodeFS.statSync(apkPath, { throwIfNoEntry: false })?.isFile())
    throw new Error(`APK not found: ${apkPath}`);
  if (!/\.apk$/i.test(apkPath)) throw new Error(`Not an .apk file: ${apkPath}`);
  const fromConfig =
    input.versionName === undefined || input.versionCode === undefined
      ? readAppConfigVersion(input.appConfig ?? APP_CONFIG)
      : {};
  const versionName = input.versionName ?? fromConfig.versionName;
  const versionCode = input.versionCode ?? fromConfig.versionCode;
  if (versionName === undefined || versionCode === undefined)
    throw new Error("No version: pass --version-name and --version-code.");
  const buildId = input.buildId ?? gitHead();
  const dir = NodePath.resolve(input.dir);
  NodeFS.mkdirSync(dir, { recursive: true });
  const target = NodePath.join(dir, READY_APK_MANIFEST);
  const previous = readPreviousApk(target, dir);
  const fileName = NodePath.basename(apkPath);
  const placed = NodePath.join(dir, fileName);
  if (NodePath.relative(placed, apkPath) !== "") {
    NodeFS.copyFileSync(apkPath, `${placed}.tmp`);
    NodeFS.renameSync(`${placed}.tmp`, placed);
  }
  const manifest = {
    apkPath: fileName,
    sha256: sha256OfFile(placed),
    buildId,
    versionName,
    versionCode,
    builtAt: (input.now ?? new Date()).toISOString(),
  };
  const temp = `${target}.${process.pid}.tmp`;
  NodeFS.writeFileSync(temp, `${JSON.stringify(manifest, null, 2)}\n`);
  NodeFS.renameSync(temp, target);
  // The folder keeps only the ready APK: drop the one the replaced manifest offered.
  if (previous !== undefined && previous !== placed) NodeFS.rmSync(previous, { force: true });
  return { target, manifest };
}

/** The APK the existing manifest offers, if it lies inside `dir`. */
function readPreviousApk(target: string, dir: string): string | undefined {
  if (!NodeFS.existsSync(target)) return undefined;
  try {
    const { apkPath } = JSON.parse(NodeFS.readFileSync(target, "utf8"));
    if (typeof apkPath !== "string") return undefined;
    const resolved = NodePath.resolve(dir, apkPath);
    const relative = NodePath.relative(dir, resolved);
    return relative === "" || relative.startsWith("..") || NodePath.isAbsolute(relative)
      ? undefined
      : resolved;
  } catch {
    return undefined;
  }
}

if (import.meta.main) {
  const { values } = NodeUtil.parseArgs({
    options: {
      apk: { type: "string" },
      dir: { type: "string" },
      "build-id": { type: "string" },
      "version-name": { type: "string" },
      "version-code": { type: "string" },
    },
  });
  const dir = values.dir ?? process.env.T3CODE_SAFE_UPDATE_READY_APK_DIR;
  if (!values.apk || !dir)
    throw new Error(
      "Usage: write-ready-apk-manifest.ts --apk <app-release.apk> [--dir <ready folder>] [--build-id <git sha>] [--version-name <x.y.z>] [--version-code <n>]\n" +
        "--dir defaults to T3CODE_SAFE_UPDATE_READY_APK_DIR; the build id defaults to `git rev-parse HEAD`, the version to app.config.ts.",
    );
  const { target, manifest } = writeReadyApkManifest({
    apk: values.apk,
    dir,
    ...(values["build-id"] === undefined ? {} : { buildId: values["build-id"] }),
    ...(values["version-name"] === undefined ? {} : { versionName: values["version-name"] }),
    ...(values["version-code"] === undefined
      ? {}
      : { versionCode: Number(values["version-code"]) }),
  });
  console.log(`Wrote ${target} for build ${manifest.buildId}`);
}
