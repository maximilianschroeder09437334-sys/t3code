import { describe, expect, it } from "vite-plus/test";

import { resolveLocaleSelection } from "./locales.ts";

const SUPPORTED = ["en", "pt-BR", "zh"];

describe("resolveLocaleSelection", () => {
  it.each([
    [["pt-BR-u-nu-latn", "en-GB"], "pt-BR", "pt-BR-u-nu-latn"],
    [["zh-TW-u-nu-latn", "en-US"], "en", "en-US"],
  ] as const)("system languages %j", (systemLocales, catalogLocale, formattingLocale) => {
    expect(resolveLocaleSelection("system", systemLocales, SUPPORTED, "en")).toEqual({
      catalogLocale,
      formattingLocale,
    });
  });
});

describe("English only", () => {
  it.each([
    ["de", ["de-DE", "en-GB"], "de-DE"],
    ["system", ["de-AT"], "de-AT"],
    ["de", ["tr-TR"], "en"],
  ] as const)("saved %s on %j shows English", (language, systemLocales, formattingLocale) => {
    expect(resolveLocaleSelection(language, systemLocales, ["en"], "en")).toEqual({
      catalogLocale: "en",
      formattingLocale,
    });
  });
});
