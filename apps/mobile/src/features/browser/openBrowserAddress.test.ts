import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Cause from "effect/Cause";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { PreviewSessionSnapshot } from "@t3tools/contracts/preview";
import { afterEach, expect, it, vi } from "vite-plus/test";
import {
  BROWSER_OPEN_TIMEOUT_MS,
  browserServerOpenInput,
  openBrowserAddress,
  type OpenBrowserTabCommand,
} from "./openBrowserAddress";

const environmentId = EnvironmentId.make("environment-1");
const threadId = ThreadId.make("thread-1");
const snapshot = {
  threadId,
  tabId: "tab-1_epoch",
  navStatus: { _tag: "Loading", url: "https://youtube.com/", title: "" },
  canGoBack: false,
  canGoForward: false,
  updatedAt: "2026-12-04T10:00:00.000Z",
} as unknown as PreviewSessionSnapshot;

afterEach(() => {
  vi.useRealTimers();
});

it("opens a server-runtime tab so the phone's own tab list can show it", () => {
  // The phone lists only runtime "server" tabs; a tab opened without it stayed invisible.
  const input = browserServerOpenInput(threadId, "https://youtube.com/");
  expect(input.runtime).toBe("server");
  expect(input.threadId).toBe(threadId);
  expect(input.url).toBe("https://youtube.com/");
  expect(input.profileId).toBeDefined();
  expect(input.zoomFactor).toBeDefined();
  expect(input.colorScheme).toBeDefined();
});

it("turns a typed domain into an https tab and sends it to the server", async () => {
  const open = vi.fn<OpenBrowserTabCommand>(async () => AsyncResult.success(snapshot));
  const outcome = await openBrowserAddress({
    open,
    environmentId,
    threadId,
    address: "youtube.com",
  });
  expect(outcome).toEqual({ ok: true, snapshot });
  expect(open).toHaveBeenCalledTimes(1);
  expect(open.mock.calls[0]?.[0].environmentId).toBe(environmentId);
  expect(open.mock.calls[0]?.[0].input).toMatchObject({
    threadId,
    url: "https://youtube.com/",
    runtime: "server",
  });
});

it("searches the web for plain text, like the desktop address bar", async () => {
  const open = vi.fn<OpenBrowserTabCommand>(async () => AsyncResult.success(snapshot));
  await openBrowserAddress({ open, environmentId, threadId, address: "cute cats" });
  expect(open.mock.calls[0]?.[0].input.url).toBe("https://duckduckgo.com/?q=cute%20cats");
});

it("reports an empty or unsupported address without calling the server", async () => {
  const open = vi.fn<OpenBrowserTabCommand>(async () => AsyncResult.success(snapshot));
  const empty = await openBrowserAddress({ open, environmentId, threadId, address: "  " });
  const scheme = await openBrowserAddress({
    open,
    environmentId,
    threadId,
    address: "mailto:a@b.c",
  });
  expect(empty.ok).toBe(false);
  expect(scheme.ok).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

it("surfaces a server failure as a readable message", async () => {
  const open = vi.fn<OpenBrowserTabCommand>(async () =>
    AsyncResult.failure(Cause.fail(new Error("This connection requires preview:operate."))),
  );
  const outcome = await openBrowserAddress({ open, environmentId, threadId, address: "a.com" });
  expect(outcome).toMatchObject({
    ok: false,
    message: "This connection requires preview:operate.",
  });
});

it("surfaces a defect instead of staying silent", async () => {
  const open = vi.fn<OpenBrowserTabCommand>(async () =>
    AsyncResult.failure(Cause.die(new Error("boom"))),
  );
  const outcome = await openBrowserAddress({ open, environmentId, threadId, address: "a.com" });
  expect(outcome).toMatchObject({ ok: false, message: "boom" });
});

it("gives up with a message when the server never answers", async () => {
  vi.useFakeTimers();
  const open = vi.fn<OpenBrowserTabCommand>(() => new Promise(() => {}));
  const pending = openBrowserAddress({ open, environmentId, threadId, address: "a.com" });
  await vi.advanceTimersByTimeAsync(BROWSER_OPEN_TIMEOUT_MS + 1);
  const outcome = await pending;
  expect(outcome.ok).toBe(false);
  if (!outcome.ok) expect(outcome.message).toMatch(/did not answer/);
});
