import { describe, expect, it } from "vite-plus/test";
import { mFallback } from "gt-i18n";

import { isStaleCarriedSubagent } from "../state/threadHistoryTime.ts";
import { mobileAgentRows, type ThreadFeedActivity } from "./threadFeed.ts";

const takeoverAt = "2026-12-15T14:00:00.000Z";

function agent(
  id: string,
  status: "completed" | "failed" | "running" | "waiting",
  completedAt: string | null,
): ThreadFeedActivity {
  return {
    id,
    projectedItem: {
      item: {
        id,
        type: "subagent",
        status,
        title: id,
        prompt: id,
        origin: "app_owned",
        subagentId: id,
        childThreadId: null,
        startedAt: completedAt ?? takeoverAt,
        completedAt,
        updatedAt: id.startsWith("takeover:") ? takeoverAt : (completedAt ?? takeoverAt),
      },
    },
  } as unknown as ThreadFeedActivity;
}

const display = { toolCallVisibility: "all", revealedMessageId: null } as never;

describe("isStaleCarriedSubagent (D579)", () => {
  const item = (id: string, status: string, completedAt: string | null, updatedAt: string) => ({
    id,
    status,
    completedAt,
    updatedAt,
  });

  it("marks only carried children that ended over 6 hours before the takeover", () => {
    expect(
      isStaleCarriedSubagent(item("takeover:a", "failed", "2026-11-28T10:00:00Z", takeoverAt)),
    ).toBe(true);
    expect(
      isStaleCarriedSubagent(item("takeover:b", "failed", "2026-12-15T09:00:00Z", takeoverAt)),
    ).toBe(false);
    expect(
      isStaleCarriedSubagent(item("child-c", "failed", "2026-11-28T10:00:00Z", takeoverAt)),
    ).toBe(false);
    expect(isStaleCarriedSubagent(item("takeover:d", "running", null, takeoverAt))).toBe(false);
    expect(
      isStaleCarriedSubagent(item("takeover:e", "waiting", "2026-11-28T10:00:00Z", takeoverAt)),
    ).toBe(false);
  });
});

describe("mobileAgentRows fold of carried children (D579)", () => {
  const agents = [
    agent("takeover:old-fail", "failed", "2026-11-28T10:00:00Z"),
    agent("takeover:old-done", "completed", "2026-12-01T10:00:00Z"),
    agent("takeover:recent-fail", "failed", "2026-12-15T12:00:00Z"),
    agent("fresh-done", "completed", "2026-12-15T14:05:00Z"),
    agent("fresh-live", "running", null),
  ];
  const visibleIds = (rows: ReturnType<typeof mobileAgentRows>) =>
    [...rows.visible].map((activity) => activity.id).toSorted();

  it("pins recent failures and folds old carried ones behind Show more", () => {
    const rows = mobileAgentRows(agents, true, display, "g", new Set(), mFallback);
    expect(visibleIds(rows)).toEqual(["fresh-done", "fresh-live", "takeover:recent-fail"]);
    expect(rows.toggle).toMatchObject({ groupId: "g", count: 2, expanded: false });
  });

  it("keeps old carried children reachable when expanded", () => {
    const rows = mobileAgentRows(agents, true, display, "g", new Set(["g"]), mFallback);
    expect(visibleIds(rows)).toEqual([
      "fresh-done",
      "fresh-live",
      "takeover:old-done",
      "takeover:old-fail",
      "takeover:recent-fail",
    ]);
    expect(rows.toggle).toMatchObject({ count: 2, expanded: true });
  });
});
