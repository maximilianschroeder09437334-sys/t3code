import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { supportedHookEvents } from "./hooks.ts";

const oldServerEvents = Schema.Array(
  Schema.Literals([
    "before_file_write",
    "before_provider_turn_start",
    "turn_end",
    "before_github_push",
    "before_browser_action",
  ]),
);

describe("hook events across server versions", () => {
  it("sends only events an older server can decode until the new capability is advertised", () => {
    expect(Schema.is(oldServerEvents)(supportedHookEvents(false))).toBe(true);
    expect(supportedHookEvents(false)).not.toContain("before_browser_navigation");
    expect(supportedHookEvents(true)).toContain("before_browser_navigation");
    expect(Schema.is(oldServerEvents)(supportedHookEvents(true))).toBe(false);
  });
});
