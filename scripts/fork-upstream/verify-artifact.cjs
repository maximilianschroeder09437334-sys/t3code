// Run by build_desktop.py. Checks the packaged version and commit, that our feature markers are in
// the bundle, that no source came from another checkout, and writes artifact-verification.json.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const [worktree, buildStage, outDir, version, head, markersFile] = process.argv.slice(2);
const markers = JSON.parse(fs.readFileSync(markersFile, "utf8"));
const payload = path.join(buildStage, "app/dist/win-unpacked");
const hash = (file) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").toUpperCase();

const store = path.join(worktree, "node_modules/.pnpm");
const asarDir = fs.readdirSync(store).find((name) => name.startsWith("@electron+asar@"));
if (!asarDir) throw new Error("asar library missing");
const asar = require(path.join(store, asarDir, "node_modules/@electron/asar"));

const meta = JSON.parse(
  asar.extractFile(path.join(payload, "resources/app.asar"), "package.json").toString(),
);
const embedded = String(meta.t3codeCommitHash || "").toLowerCase();
if (meta.version !== version || !embedded || !head.startsWith(embedded))
  throw new Error(`Embedded version/commit mismatch: ${meta.version} ${embedded}`);

const found = {};
for (const archive of ["resources/app.asar", "resources/server.asar"]) {
  const file = path.join(payload, archive);
  for (const entry of asar.listPackage(file)) {
    if (!/\.(m?js|cjs)$/.test(entry) || entry.includes("node_modules")) continue;
    const body = asar.extractFile(file, entry.replace(/^[/\\]/, ""));
    for (const marker of markers)
      if (body.includes(Buffer.from(marker))) found[marker] = `${archive}:${entry}`;
  }
}
const missing = markers.filter((marker) => !found[marker]);
if (missing.length) throw new Error(`Feature markers missing: ${JSON.stringify(missing)}`);

const root = path.resolve(worktree).toLowerCase() + path.sep;
const maps = ["apps/server/dist", "apps/desktop/dist-electron", "apps/web/dist"]
  .map((dir) => path.join(worktree, dir))
  .filter((dir) => fs.existsSync(dir))
  .flatMap((dir) =>
    fs
      .readdirSync(dir, { recursive: true })
      .filter((name) => name.endsWith(".map"))
      .map((name) => path.join(dir, name)),
  );
if (!maps.length) throw new Error("No source maps to prove source resolution");
for (const map of maps) {
  const { sources = [], sourceRoot = "" } = JSON.parse(fs.readFileSync(map, "utf8"));
  for (const source of sources) {
    if (!source || /^[a-z]+:\/\//i.test(source) || source.startsWith("\0")) continue;
    const absolute = path.resolve(path.dirname(map), sourceRoot, source);
    const parts = absolute.split(path.sep);
    if (absolute.toLowerCase().startsWith(root) || parts.includes("node_modules")) continue;
    if (parts.includes("apps") || parts.includes("packages"))
      throw new Error(`Bundled source from another checkout: ${absolute}`);
  }
}

const installerName = `T3-Code-${version}-x64.exe`;
const installer = path.join(outDir, "windows-release", installerName);
if (hash(installer) !== hash(path.join(buildStage, "app/dist", installerName)))
  throw new Error("Exported installer differs from the build output");
const payloadHashes = {};
for (const entry of ["T3 Code (Nightly).exe", "resources/app.asar", "resources/server.asar"])
  payloadHashes[entry] = hash(path.join(payload, entry));
const result = {
  version,
  sourceHead: head,
  featureMarkers: markers,
  installer,
  installerSHA256: hash(installer),
  payloadHashes,
};
fs.writeFileSync(
  path.join(outDir, "artifact-verification.json"),
  JSON.stringify(result, null, 2) + "\n",
);
console.log(JSON.stringify({ version, sourceHead: head, installerSHA256: result.installerSHA256 }));
