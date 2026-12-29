import * as DateTime from "effect/DateTime";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import type { AuthClientSession } from "@t3tools/contracts/auth";
import { describe, expect, it } from "vite-plus/test";
import { clientBuildsReport } from "./ClientBuilds.ts";

const session = (
  id: string,
  overrides: Partial<AuthClientSession> & Pick<AuthClientSession, "client">,
): AuthClientSession => ({
  sessionId: AuthSessionId.make(id),
  subject: "client",
  scopes: [],
  method: "dpop-access-token",
  issuedAt: DateTime.makeUnsafe("2026-12-05T10:00:00.000Z"),
  expiresAt: DateTime.makeUnsafe("2026-12-06T10:00:00.000Z"),
  lastConnectedAt: DateTime.makeUnsafe("2026-12-05T11:00:00.000Z"),
  connected: true,
  current: false,
  ...overrides,
});

describe("clientBuildsReport", () => {
  it("tells which phone is behind the offered build", () => {
    const report = clientBuildsReport({
      serverVersion: "0.9.0",
      offer: {
        apkPath: "x.apk",
        sha256: "a".repeat(64),
        buildId: "bbb222",
        versionName: "2.2.9",
        buildLabel: "i62",
        versionCode: 35,
        sizeBytes: 1,
        builtAt: "2026-12-05T12:00:00.000Z",
      },
      sessions: [
        session("old", {
          client: { deviceType: "mobile", os: "Android", label: "T3 Code Mobile" },
          build: { appVersion: "2.2.9", buildId: "aaa111", buildLabel: "i61" },
        }),
        session("new", {
          client: { deviceType: "mobile", os: "Android" },
          build: { appVersion: "2.2.9", buildId: "bbb222", buildLabel: "i62" },
        }),
        session("silent", { client: { deviceType: "desktop", os: "Windows" } }),
      ],
    });
    expect(report.offer).toEqual({
      buildId: "bbb222",
      buildLabel: "i62",
      versionName: "2.2.9",
      builtAt: "2026-12-05T12:00:00.000Z",
    });
    expect(report.clients.map((client) => [client.sessionId, client.freshness])).toEqual([
      ["old", "newer-available"],
      ["new", "current"],
      ["silent", "unknown"],
    ]);
    expect(report.clients[0]).toMatchObject({
      label: "T3 Code Mobile",
      connected: true,
      lastConnectedAt: "2026-12-05T11:00:00.000Z",
      build: { buildLabel: "i61" },
    });
  });
});
