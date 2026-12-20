import { describe, expect, it } from "vite-plus/test";

import { clientBuildFreshness } from "./clientBuildFreshness.ts";

describe("clientBuildFreshness", () => {
  const offer = { buildId: "bbb222", builtAt: "2026-12-05T12:00:00.000Z" };
  const phone = { os: "Android", serverVersion: "0.9.0" } as const;

  it("judges an Android phone by the offered build", () => {
    const old = { buildId: "aaa111", builtAt: "2026-12-05T10:00:00.000Z", buildLabel: "i61" };
    expect(clientBuildFreshness({ ...phone, build: old, offer })).toBe("newer-available");
    expect(clientBuildFreshness({ ...phone, build: { buildId: "bbb222" }, offer })).toBe("current");
    expect(
      clientBuildFreshness({
        ...phone,
        build: { buildId: "ccc333", builtAt: "2026-12-06T10:00:00.000Z" },
        offer,
      }),
    ).toBe("current");
    expect(clientBuildFreshness({ ...phone, build: old, offer: null })).toBe("unknown");
    expect(clientBuildFreshness({ ...phone, build: undefined, offer })).toBe("unknown");
  });

  it("judges other clients by version against the PC", () => {
    const base = { os: "Windows", offer: null, serverVersion: "0.10.1" } as const;
    expect(clientBuildFreshness({ ...base, build: { appVersion: "0.9.9" } })).toBe(
      "newer-available",
    );
    expect(clientBuildFreshness({ ...base, build: { appVersion: "0.10.1" } })).toBe("current");
    expect(clientBuildFreshness({ ...base, build: { appVersion: "0.11.0" } })).toBe("current");
    expect(clientBuildFreshness({ ...base, build: { appVersion: "nightly" } })).toBe("unknown");
    expect(clientBuildFreshness({ ...base, build: {} })).toBe("unknown");
  });
});
