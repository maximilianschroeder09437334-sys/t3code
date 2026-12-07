import { describe, expect, it } from "vite-plus/test";

import {
  browserOpenErrorMessage,
  loopbackUrlForDevice,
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

describe("loopbackUrlForDevice", () => {
  it("opens only the environment's loopback pages on this device", () => {
    expect(loopbackUrlForDevice("http://localhost:5173/app?x=1")).toBe(
      "http://localhost:5173/app?x=1",
    );
    expect(loopbackUrlForDevice("http://127.0.0.1:3000/")).toBe("http://127.0.0.1:3000/");
    expect(loopbackUrlForDevice("http://[::1]:3000/")).toBe("http://[::1]:3000/");
    // The unspecified address would name the phone's own interfaces.
    expect(loopbackUrlForDevice("http://0.0.0.0:3000/")).toBe("http://localhost:3000/");
    expect(loopbackUrlForDevice("http://[::]:3000/")).toBe("http://localhost:3000/");
    expect(loopbackUrlForDevice("https://example.com/")).toBeNull();
    expect(loopbackUrlForDevice("http://192.168.1.5:3000/")).toBeNull();
    expect(loopbackUrlForDevice("file:///tmp/a.html")).toBeNull();
    expect(loopbackUrlForDevice("")).toBeNull();
  });
});
