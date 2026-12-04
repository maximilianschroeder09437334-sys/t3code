import { expect, it } from "vite-plus/test";

import {
  browserOpenErrorMessage,
  resolveBrowserAddressDraft,
  shouldFitTabViewportToScreen,
} from "./browserTabs";

it("resolves addresses like the desktop address bar", () => {
  expect(resolveBrowserAddressDraft("https://example.com/path")).toBe("https://example.com/path");
  expect(resolveBrowserAddressDraft("youtube.com")).toBe("https://youtube.com/");
  expect(resolveBrowserAddressDraft("localhost:5173")).toBe("http://localhost:5173/");
  expect(resolveBrowserAddressDraft("cute cats")).toBe("https://duckduckgo.com/?q=cute%20cats");
  expect(resolveBrowserAddressDraft("ftp://example.com")).toBeNull();
  expect(resolveBrowserAddressDraft(" ")).toBeNull();
});

it("keeps a useful fallback when browser open fails without an Error", () => {
  expect(browserOpenErrorMessage(new Error("server refused the request"))).toBe(
    "server refused the request",
  );
  expect(browserOpenErrorMessage({ message: "This connection requires preview:operate." })).toBe(
    "This connection requires preview:operate.",
  );
  expect(browserOpenErrorMessage("unknown failure")).toBe(
    "Check the server connection and try again.",
  );
});

it("fits a fixed-size tab to the phone once, only while the phone drives the stream", () => {
  const fixed = { _tag: "freeform", width: 1280, height: 800 } as const;
  const base = { viewport: fixed, streaming: true, canControl: true, alreadyFitted: false };
  expect(shouldFitTabViewportToScreen(base)).toBe(true);
  expect(shouldFitTabViewportToScreen({ ...base, viewport: { _tag: "fill" } })).toBe(false);
  expect(shouldFitTabViewportToScreen({ ...base, viewport: undefined })).toBe(false);
  expect(shouldFitTabViewportToScreen({ ...base, streaming: false })).toBe(false);
  expect(shouldFitTabViewportToScreen({ ...base, canControl: false })).toBe(false);
  expect(shouldFitTabViewportToScreen({ ...base, alreadyFitted: true })).toBe(false);
});
