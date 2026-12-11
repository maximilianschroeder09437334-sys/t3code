// Invoked only by the build-desktop.ps1 worker: node verify-artifact.cjs <kept-stage> <expected-SHA> <preset> <output stage> <version>
// Feature markers come from T3_FEATURE_MARKERS_JSON. Checks the embedded version/commit, that every marker is in the bundle,
// hashes the payload and confirms the exported installer equals the build output. Never installs; reads nothing from the live app.
const fs = require("fs"),
  path = require("path"),
  crypto = require("crypto"),
  cp = require("child_process");
const [buildStage, expectedArg, preset, stageArg, version] = process.argv.slice(2);
const expected = (expectedArg || "").toLowerCase();
const markers = JSON.parse(process.env.T3_FEATURE_MARKERS_JSON || "[]");
if (
  !buildStage ||
  !/^[0-9a-f]{40}$/.test(expected) ||
  preset !== "takeover" ||
  !stageArg ||
  !version ||
  markers.length === 0 ||
  markers.some((m) => typeof m !== "string" || m.length < 8)
)
  throw Error(
    "Build stage, reviewed 40-char SHA, preset, output stage, version and feature markers are required",
  );
const stage = path.resolve(stageArg),
  root = process.cwd(),
  payload = path.join(buildStage, "app/dist/win-unpacked");
const hash = (p) =>
  crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").toUpperCase();
const asarDir = fs
  .readdirSync(path.join(root, "node_modules/.pnpm"))
  .find((x) => x.startsWith("@electron+asar@"));
if (!asarDir) throw Error("asar library missing");
const asar = require(path.join(root, "node_modules/.pnpm", asarDir, "node_modules/@electron/asar"));
const meta = JSON.parse(asar.extractFile(path.join(payload, "resources/app.asar"), "package.json"));
const actual = cp
  .execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", windowsHide: true })
  .trim();
if (
  actual !== expected ||
  meta.version !== version ||
  !meta.t3codeCommitHash ||
  !expected.startsWith(meta.t3codeCommitHash.toLowerCase())
)
  throw Error(
    "Embedded app version/source SHA mismatch " +
      JSON.stringify({ actual, expected, version: meta.version, embedded: meta.t3codeCommitHash }),
  );
function scan(dir, needles) {
  const found = {};
  for (const archive of ["resources/app.asar", "resources/server.asar"]) {
    const f = path.join(dir, archive);
    for (const entry of asar
      .listPackage(f)
      .filter((x) => /\.(m?js|cjs)$/.test(x) && !/node_modules/.test(x))) {
      const body = asar.extractFile(f, entry.replace(/^[/\\]/, ""));
      for (const m of needles) if (body.includes(Buffer.from(m))) found[m] = archive + ":" + entry;
    }
  }
  return found;
}
const present = scan(payload, markers);
if (Object.keys(present).length !== markers.length)
  throw Error(
    "Required desktop feature marker(s) missing: " +
      JSON.stringify({ found: present, required: markers }),
  );
const payloadHashes = {};
for (const entry of ["T3 Code (Nightly).exe", "resources/app.asar", "resources/server.asar"])
  payloadHashes[entry] = hash(path.join(payload, entry));
const installer = path.join(stage, "windows-release", `T3-Code-${version}-x64.exe`),
  sourceInstaller = path.join(buildStage, "app/dist", `T3-Code-${version}-x64.exe`);
if (hash(installer) !== hash(sourceInstaller))
  throw Error("Exported installer differs from verified build output");
const result = {
  version,
  preset,
  usageFeatureMarkers: [],
  sourceHead: actual,
  expectedHead: expected,
  embeddedCommit: meta.t3codeCommitHash,
  featureMarkers: markers,
  usageMarkers: [],
  featureMarkerEntries: present,
  installer,
  installerSHA256: hash(installer),
  payloadHashes,
};
fs.writeFileSync(
  path.join(stage, "artifact-verification.json"),
  JSON.stringify(result, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    version,
    preset,
    sourceHead: actual,
    featureMarkers: Object.keys(present).length,
    installerSHA256: result.installerSHA256,
  }),
);
