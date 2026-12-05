import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { UpstreamUpdateStatus } from "./upstreamUpdates.ts";

const decode = Schema.decodeUnknownSync(UpstreamUpdateStatus);

describe("UpstreamUpdateStatus", () => {
  it("decodes a status with a source and features, and a status without a source", () => {
    const base = {
      checkedAt: "2026-12-05T10:00:00.000Z",
      remoteUrl: "https://github.com/pingdotgg/t3code",
      branch: "main",
      behind: 3,
      ahead: 1,
      featureCount: 1,
      message: null,
    };
    expect(
      decode({
        ...base,
        state: "ok",
        source: {
          projectId: "project-1",
          projectTitle: "T3 Code",
          workspaceRoot: "C:/t3",
          remoteName: "upstream",
        },
        features: [
          {
            key: "pr:12",
            title: "Add thing",
            prNumber: 12,
            commitCount: 3,
            filesChanged: 4,
            insertions: 10,
            deletions: 2,
            newestAt: "2026-12-04T10:00:00Z",
          },
        ],
      }).features[0]?.prNumber,
    ).toBe(12);
    expect(
      decode({ ...base, state: "no_source_checkout", source: null, features: [], behind: 0 })
        .source,
    ).toBeNull();
  });

  it("rejects a feature with no commits", () => {
    expect(() =>
      decode({
        checkedAt: "x",
        remoteUrl: "u",
        branch: "main",
        state: "ok",
        source: null,
        behind: 0,
        ahead: 0,
        featureCount: 1,
        message: null,
        features: [
          {
            key: "k",
            title: "t",
            prNumber: null,
            commitCount: 0,
            filesChanged: 0,
            insertions: 0,
            deletions: 0,
            newestAt: null,
          },
        ],
      }),
    ).toThrow();
  });
});
