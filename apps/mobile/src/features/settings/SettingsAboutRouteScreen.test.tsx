import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";

// React Native's flex sizing is not applied by the DOM test renderer.
it("reserves the Version label's intrinsic width and lets the build value wrap", () => {
  const source = NodeFS.readFileSync(
    new URL("./SettingsAboutRouteScreen.tsx", import.meta.url),
    "utf8",
  );
  expect(source).toMatch(/<Text className="[^"]*\bshrink-0\b[^"]*">\s*<T>Version<\/T>/);
  expect(source).toMatch(/<View className="[^"]*\bflex-1\b[^"]*">\s*<Text[^>]*>\{versionLabel\}/);
});
