#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot merge tool; synchronous Node APIs keep it small.
// Key-level 3-way merge for the translation catalogs, whose line conflicts cover whole files.
// During a merge: `node scripts/merge-translations.ts <path...>` reads index stages 1/2/3.
// Outside one:    `node scripts/merge-translations.ts --refs <base> <ours> <theirs> <path...>`.
// Upstream's adds and changes win; our added keys and changes upstream left alone are kept.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

type Catalog = Record<string, unknown>;

const args = process.argv.slice(2);
const refs = args[0] === "--refs" ? args.slice(1, 4) : undefined;
const paths = refs ? args.slice(4) : args;

function show(spec: string): string {
  return NodeChildProcess.execFileSync("git", ["show", spec], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  });
}

const isSorted = (keys: string[]) => keys.every((key, i) => i === 0 || keys[i - 1]! <= key);

for (const path of paths) {
  const [base, ours, theirs] = [0, 1, 2].map(
    (side) => JSON.parse(show(refs ? `${refs[side]}:${path}` : `:${side + 1}:${path}`)) as Catalog,
  ) as [Catalog, Catalog, Catalog];
  const text = (catalog: Catalog, key: string) =>
    Object.hasOwn(catalog, key) ? JSON.stringify(catalog[key]) : undefined;

  const merged = new Map<string, unknown>();
  const conflicts: string[] = [];
  const counts = { fromTheirs: 0, keptOurs: 0, removed: 0 };
  const keys = new Set([...Object.keys(theirs), ...Object.keys(ours), ...Object.keys(base)]);
  for (const key of keys) {
    const [b, o, t] = [text(base, key), text(ours, key), text(theirs, key)];
    let winner: Catalog;
    if (o === t) winner = theirs;
    else if (o === b) {
      winner = theirs;
      counts.fromTheirs++;
    } else if (t === b) {
      winner = ours;
      counts.keptOurs++;
    } else {
      // Both sides moved. Upstream wins, except that a deletion never discards a changed string.
      winner = t === undefined ? ours : theirs;
      conflicts.push(key);
    }
    if (Object.hasOwn(winner, key)) merged.set(key, winner[key]);
    else if (b !== undefined) counts.removed++;
  }

  const sorted = [base, ours, theirs].every((catalog) => isSorted(Object.keys(catalog)));
  const order = sorted ? [...merged.keys()].sort() : [...merged.keys()];
  const result = Object.fromEntries(order.map((key) => [key, merged.get(key)]));
  NodeFS.writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`);

  console.log(
    `${path}: base=${Object.keys(base).length} ours=${Object.keys(ours).length} ` +
      `theirs=${Object.keys(theirs).length} merged=${order.length} ` +
      `fromTheirs=${counts.fromTheirs} keptOurs=${counts.keptOurs} removed=${counts.removed} ` +
      `conflicts=${conflicts.length}`,
  );
  for (const key of conflicts) {
    const brief = (catalog: Catalog) => (text(catalog, key) ?? "(deleted)").slice(0, 120);
    console.log(`  conflict ${key}: ours=${brief(ours)} theirs=${brief(theirs)}`);
  }
}
