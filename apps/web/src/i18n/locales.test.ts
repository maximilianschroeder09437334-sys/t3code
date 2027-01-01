import { describe, expect, it } from "vite-plus/test";

import { resolveWebLocaleSelection } from "./locales";

describe("resolveWebLocaleSelection", () => {
  it.each([
    ["system", ["zh-TW", "en-GB"]],
    ["de", ["en-US"]],
    ["de", ["de-DE"]],
  ] as const)("shows English for a saved %s with browser languages %j", (language, browser) => {
    expect(resolveWebLocaleSelection(language, browser)).toEqual({
      catalogLocale: "en",
      formattingLocale: undefined,
    });
  });

  it("formats the default English with the host over a regional English browser", () => {
    expect(resolveWebLocaleSelection("en", ["en-GB"]).formattingLocale).toBeUndefined();
    expect(resolveWebLocaleSelection("en", ["de-DE"]).formattingLocale).toBe("en");
  });
});
