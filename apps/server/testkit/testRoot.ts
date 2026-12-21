// oxlint-disable effecttsgo/node-builtin-import -- the root exists before any Effect runtime.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll } from "vite-plus/test";

/**
 * A temp folder for one test file's made-up project and worktree paths, removed afterwards.
 * Starting a run writes under the project folder, so a root like `/workspace/x` is a real folder.
 * Returned without a drive letter, so tests that fake POSIX paths can use it on Windows too.
 */
export function makeTestRoot(name: string): string {
  const created = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), `t3-${name}-`));
  const root = created.replaceAll("\\", "/").replace(/^[a-z]:/iu, "");
  afterAll(() => {
    // Differs from `created` only when the temp dir is on another drive than the checkout.
    for (const folder of [created, NodePath.resolve(root)]) {
      NodeFS.rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  return root;
}
