// Invoked only by the build-desktop.ps1 worker: node check-source-maps.cjs <worktree> <out-json>
// Fails when any bundled source in the fresh build's source maps comes from another worktree's
// workspace packages (third-party code from a shared node_modules store is allowed).
const fs = require("fs"),
  path = require("path");
const [worktreeArg, outPath] = process.argv.slice(2);
const W = path.resolve(worktreeArg),
  hooksRoot = path.dirname(W);
const roots = ["apps/server/dist", "apps/desktop/dist-electron", "apps/web/dist"]
  .map((r) => path.join(W, r))
  .filter((r) => fs.existsSync(r));
if (
  !roots.some((r) => r.endsWith("server" + path.sep + "dist")) ||
  !roots.some((r) => r.endsWith("dist-electron"))
)
  throw Error("Fresh server and desktop build outputs are required: " + JSON.stringify(roots));
const maps = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".map")) maps.push(p);
  }
};
roots.forEach(walk);
const lower = (s) => s.toLowerCase();
const offenders = [];
let sources = 0,
  own = 0,
  thirdParty = 0,
  other = 0;
for (const m of maps) {
  const j = JSON.parse(fs.readFileSync(m, "utf8"));
  for (const s of j.sources || []) {
    if (!s || /^[a-z]+:\/\//i.test(s) || s.startsWith("\0")) continue;
    sources++;
    const abs = path.resolve(path.dirname(m), j.sourceRoot || "", s);
    if (lower(abs).startsWith(lower(W + path.sep))) {
      own++;
      continue;
    }
    if (lower(abs).startsWith(lower(hooksRoot + path.sep))) {
      const inner = abs
        .slice(hooksRoot.length + 1)
        .split(path.sep)
        .slice(1);
      if (inner.includes("node_modules")) {
        thirdParty++;
        continue;
      }
      offenders.push({ map: path.relative(W, m), source: abs });
      continue;
    }
    if (abs.split(path.sep).includes("node_modules")) {
      thirdParty++;
      continue;
    }
    other++;
  }
}
const result = {
  worktree: W,
  mapCount: maps.length,
  sourceCount: sources,
  ownWorktreeSources: own,
  thirdPartyStoreSources: thirdParty,
  otherSources: other,
  crossWorktreeWorkspaceSources: offenders.length,
  offenders: offenders.slice(0, 50),
};
fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + "\n");
if (maps.length === 0) throw Error("No source maps found to prove source resolution");
if (offenders.length)
  throw Error("Bundled workspace sources from another worktree: " + offenders.length);
console.log(
  JSON.stringify({
    mapCount: maps.length,
    ownWorktreeSources: own,
    crossWorktreeWorkspaceSources: 0,
  }),
);
