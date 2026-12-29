import { gitHubFilePatch } from "@t3tools/client-runtime/state/source-control";
import { expect, it } from "vite-plus/test";

import { getRenderablePatch } from "~/lib/diffRendering";

it.each([
  "src/list.ts",
  "src/über uns.ts",
  "src/日本.ts",
  'src/a "b".ts',
  "src/a\\b.ts",
  "a\tb.ts",
])("gives the diff view the real name of %s", (path) => {
  const text = gitHubFilePatch(path, "@@ -1 +1 @@\n-a\n+b");
  const parsed = getRenderablePatch(text, "test");
  expect(parsed?.kind === "files" ? parsed.files.map((file) => file.name) : parsed).toEqual([path]);
});
