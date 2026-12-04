import { expect, it } from "vite-plus/test";

import { browserOpenErrorMessage, resolveBrowserAddressDraft } from "./browserTabs";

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
