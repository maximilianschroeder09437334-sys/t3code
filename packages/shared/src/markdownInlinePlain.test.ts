import { describe, expect, it } from "vite-plus/test";
import { markdownInlinePlain } from "./markdownInlinePlain.ts";

describe("markdownInlinePlain", () => {
  it("reads inline markdown as words and keeps every sentence by default", () => {
    expect(
      markdownInlinePlain(
        "Answer the **FlowLite 114** phone update survey. The `reboot` test passed.",
      ),
    ).toBe("Answer the FlowLite 114 phone update survey. The reboot test passed.");
    expect(markdownInlinePlain("> - Review [the build](https://example.com) _today_")).toBe(
      "Review the build today",
    );
    expect(markdownInlinePlain("Check src/**/*.ts and snake_case_name")).toBe(
      "Check src/**/*.ts and snake_case_name",
    );
  });

  it("cuts to the first sentence when asked, never inside code", () => {
    expect(markdownInlinePlain("Run `a.b` now. Then wait.", true)).toBe("Run a.b now.");
  });
});
