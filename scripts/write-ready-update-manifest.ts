// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date -- synchronous Node builtin outside an Effect context; one-shot tool output; wall-clock Date for display, comparison or a fixed instant
// Marks a verified desktop installer as the ready build that Settings' "Install update" offers.
// It copies the installer into the folder named by T3CODE_SAFE_UPDATE_READY_DIR (or --dir), which
// the server only offers installers from, and writes `ready-update.json` beside it.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const READY_UPDATE_MANIFEST = "ready-update.json";

interface Verification {
  readonly version?: unknown;
  readonly sourceHead?: unknown;
}

/** `artifact-verification.json` sits beside the installer or in the folder above it. */
function readVerification(installerDir: string): Verification {
  for (const dir of [installerDir, NodePath.dirname(installerDir)]) {
    const file = NodePath.join(dir, "artifact-verification.json");
    if (NodeFS.existsSync(file)) return JSON.parse(NodeFS.readFileSync(file, "utf8"));
  }
  return {};
}

export function writeReadyUpdateManifest(input: {
  readonly installer: string;
  readonly dir: string;
  readonly sourceHead?: string;
  readonly now?: Date;
}) {
  const installerPath = NodePath.resolve(input.installer);
  if (!NodeFS.statSync(installerPath, { throwIfNoEntry: false })?.isFile())
    throw new Error(`Installer not found: ${installerPath}`);
  const verification = readVerification(NodePath.dirname(installerPath));
  const version =
    typeof verification.version === "string"
      ? verification.version
      : /^T3-Code-(.+)-x64\.exe$/i.exec(NodePath.basename(installerPath))?.[1];
  if (version === undefined)
    throw new Error(
      "No version: need artifact-verification.json or a T3-Code-<version>-x64.exe name.",
    );
  const sourceHead =
    input.sourceHead ??
    (typeof verification.sourceHead === "string" ? verification.sourceHead : undefined);
  const dir = NodePath.resolve(input.dir);
  NodeFS.mkdirSync(dir, { recursive: true });
  const target = NodePath.join(dir, READY_UPDATE_MANIFEST);
  const previous = readPreviousInstaller(target, dir);
  const fileName = NodePath.basename(installerPath);
  const placed = NodePath.join(dir, fileName);
  if (NodePath.relative(placed, installerPath) !== "") {
    NodeFS.copyFileSync(installerPath, `${placed}.tmp`);
    NodeFS.renameSync(`${placed}.tmp`, placed);
  }
  const manifest = {
    installerPath: fileName,
    sha256: NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(placed)).digest("hex"),
    version,
    ...(sourceHead === undefined ? {} : { sourceHead }),
    builtAt: (input.now ?? new Date()).toISOString(),
  };
  const temp = `${target}.${process.pid}.tmp`;
  NodeFS.writeFileSync(temp, `${JSON.stringify(manifest, null, 2)}\n`);
  NodeFS.renameSync(temp, target);
  // The folder keeps only the ready build: drop the installer the replaced manifest offered.
  if (previous !== undefined && previous !== placed) NodeFS.rmSync(previous, { force: true });
  return { target, manifest };
}

/** The installer the existing manifest offers, if it lies inside `dir`. */
function readPreviousInstaller(target: string, dir: string): string | undefined {
  if (!NodeFS.existsSync(target)) return undefined;
  try {
    const { installerPath } = JSON.parse(NodeFS.readFileSync(target, "utf8"));
    if (typeof installerPath !== "string") return undefined;
    const resolved = NodePath.resolve(dir, installerPath);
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
      installer: { type: "string" },
      dir: { type: "string" },
      "source-head": { type: "string" },
    },
  });
  const dir = values.dir ?? process.env.T3CODE_SAFE_UPDATE_READY_DIR;
  if (!values.installer || !dir)
    throw new Error(
      "Usage: write-ready-update-manifest.ts --installer <T3-Code-x.y.z-x64.exe> [--dir <ready folder>] [--source-head <sha>]\n" +
        "--dir defaults to T3CODE_SAFE_UPDATE_READY_DIR.",
    );
  const { target, manifest } = writeReadyUpdateManifest({
    installer: values.installer,
    dir,
    ...(values["source-head"] === undefined ? {} : { sourceHead: values["source-head"] }),
  });
  console.log(`Wrote ${target} for ${manifest.version}`);
}
