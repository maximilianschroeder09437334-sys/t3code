import type {
  PreviewEvent,
  PreviewListResult,
  PreviewSessionSnapshot,
} from "@t3tools/contracts/preview";
import { expect, it } from "vite-plus/test";
import { createPreviewTabsModel } from "./previewTabsModel";

const snapshot = (tabId: string, url: string, updatedAt = "2026-12-04T10:00:00.000Z") =>
  ({
    threadId: "thread-1",
    tabId,
    runtime: "server",
    navStatus: { _tag: "Success", url, title: url },
    canGoBack: false,
    canGoForward: false,
    updatedAt,
  }) as unknown as PreviewSessionSnapshot;

const list = (revision: number, sessions: PreviewSessionSnapshot[], serverEpoch = "e1") =>
  ({ serverEpoch, revision, sessions }) as unknown as PreviewListResult;

const event = (
  type: "opened" | "navigated" | "closed",
  revision: number,
  tab: PreviewSessionSnapshot,
  serverEpoch = "e1",
) =>
  ({
    type,
    threadId: "thread-1",
    tabId: tab.tabId,
    createdAt: tab.updatedAt,
    serverEpoch,
    revision,
    ...(type === "closed" ? {} : { snapshot: tab }),
  }) as unknown as PreviewEvent;

it("shows a tab the desktop opens and follows its navigation and close", () => {
  const model = createPreviewTabsModel();
  expect(model.applyList(list(1, []))?.listed).toBe(true);

  const opened = model.applyEvent(event("opened", 2, snapshot("tab-1", "https://a.example/")));
  expect(opened.tabs?.sessions.map((tab) => tab.tabId)).toEqual(["tab-1"]);

  const navigated = model.applyEvent(
    event("navigated", 3, snapshot("tab-1", "https://b.example/")),
  );
  expect(navigated.tabs?.sessions).toHaveLength(1);
  expect(navigated.tabs?.sessions[0]?.navStatus).toMatchObject({ url: "https://b.example/" });

  const closed = model.applyEvent(event("closed", 4, snapshot("tab-1", "https://b.example/")));
  expect(closed.tabs?.sessions).toEqual([]);
});

it("replays events that arrived before the list that predates them", () => {
  const model = createPreviewTabsModel();
  model.applyEvent(event("opened", 3, snapshot("tab-2", "https://new.example/")));
  const next = model.applyList(list(2, [snapshot("tab-1", "https://old.example/")]));
  expect(next?.sessions.map((tab) => tab.tabId)).toEqual(["tab-1", "tab-2"]);
});

it("ignores events and lists older than what it already shows", () => {
  const model = createPreviewTabsModel();
  model.applyList(list(5, [snapshot("tab-1", "https://a.example/")]));
  expect(
    model.applyEvent(event("closed", 4, snapshot("tab-1", "https://a.example/"))).tabs,
  ).toBeNull();
  expect(model.applyList(list(3, []))).toBeNull();
  expect(model.state.sessions).toHaveLength(1);
});

it("asks for a fresh list when the server restarted", () => {
  const model = createPreviewTabsModel();
  model.applyList(list(5, [snapshot("tab-1", "https://a.example/")]));
  const applied = model.applyEvent(
    event("opened", 1, snapshot("tab-9", "https://x.example/"), "e2"),
  );
  expect(applied).toEqual({ tabs: null, needsList: true });
});

it("records a list failure so the panel can stop waiting", () => {
  const model = createPreviewTabsModel();
  expect(model.failList("offline")?.listError).toBe("offline");
  expect(model.state.listed).toBe(false);
  expect(model.applyList(list(1, []))?.listError).toBeNull();
});

it("clears a list failure while a retry is in flight", () => {
  const model = createPreviewTabsModel();
  expect(model.retryList()).toBeNull();
  model.failList("offline");
  expect(model.retryList()?.listError).toBeNull();
  expect(model.state.listed).toBe(false);
});
