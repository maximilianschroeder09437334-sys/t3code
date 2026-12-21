import { createElement, type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import "../../index.css";
import { SidebarChromeHeader } from "../sidebar/SidebarChrome";
import { SidebarProvider } from "../ui/sidebar";
import { HomeHeaderBar } from "./HomeHeaderBar";

// Set VITE_T3_PROOF_DIR (a folder Vite may write to) to also save PNGs.
const PROOF_DIR: string | undefined = import.meta.env.VITE_T3_PROOF_DIR;

vi.mock("../../env", () => ({ isElectron: true }));
vi.mock("../../state/checklist", () => ({
  useChecklistSnapshots: () => [],
  setChecklistItemHidden: () => Promise.resolve(),
}));
vi.mock("../../state/computeClaim", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/computeClaim")>()),
  useComputeClaimSnapshots: () => [],
}));
vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  // The primary server config reports a nightly build, so the Nightly artwork shows.
  useAtomValue: (_atom: unknown, select?: (config: unknown) => unknown) => {
    const config = { environment: { serverVersion: "0.0.1-nightly.20261206.1" } };
    return select ? select(config) : config;
  },
}));
vi.mock("../../hooks/useSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../hooks/useSettings")>()),
  useEnvironmentIdentificationMode: () => "artwork",
}));
vi.mock("../../navigationHistory", () => ({
  navigateHistory: () => {},
  useCanNavigateHistory: () => true,
}));
vi.mock("../../state/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/server")>()),
  primaryServerKeybindingsAtom: "keys",
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) =>
    createElement("a", { ...props, href: to }, children),
}));

const checklist = {
  environmentIds: [],
  projectTitles: [],
  showFinished: false,
  onShowFinishedChange: () => {},
  mode: "now",
  onModeChange: () => {},
  threads: [],
  onOpenThread: () => {},
} as never;

function useColorScheme(scheme: string): Disposable {
  document.documentElement.classList.toggle("dark", scheme === "dark");
  return { [Symbol.dispose]: () => document.documentElement.classList.remove("dark") };
}

const page$ = (node: ReactNode) => (
  <div className="relative flex w-full flex-col bg-background text-foreground">
    {node}
    <p className="px-4 py-2 text-sm">Page content right under the header bar.</p>
  </div>
);

const backdropOf = (container: HTMLElement) =>
  container.querySelector<HTMLElement>(".sidebar-stage-backdrop");

it.each([
  ["desktop", 1440, 900, "light"],
  ["desktop", 1440, 900, "dark"],
  ["phone", 390, 844, "light"],
  ["phone", 390, 844, "dark"],
])("Home header fades its artwork out like the sidebar (%s, %s)", async (name, w, h, scheme) => {
  await page.viewport(w, h);
  using _scheme = useColorScheme(scheme);
  await using screen = await render(page$(<HomeHeaderBar checklist={checklist} />));
  const header = screen.container.querySelector("header") as HTMLElement;
  const backdrop = backdropOf(screen.container)!;
  expect(backdrop).not.toBeNull();

  // The header no longer clips the backdrop, so the mask can fade it out below the bar.
  expect(getComputedStyle(header).overflow).toBe("visible");
  const style = getComputedStyle(backdrop);
  expect(style.pointerEvents).toBe("none");
  const mask = style.maskImage || style.webkitMaskImage;
  expect(mask).toContain("linear-gradient");
  expect(mask).toContain("rgba(0, 0, 0, 0) 92%");
  // Taller than the bar: the fade runs past the header's bottom edge.
  expect(backdrop.getBoundingClientRect().height).toBeGreaterThan(
    header.getBoundingClientRect().height,
  );
  // The overlay colour fades into the page background, not the sidebar colour.
  const headerVars = getComputedStyle(header);
  expect(headerVars.getPropertyValue("--sidebar-stage-fade").trim()).toBe(
    headerVars.getPropertyValue("--background").trim(),
  );
  // Header text and buttons stay in place and clickable.
  await expect.element(screen.getByText("Home")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Settings" })).toBeVisible();

  if (PROOF_DIR) await page.screenshot({ path: `${PROOF_DIR}/home-header-${name}-${scheme}.png` });
});

it("matches the sidebar header's mask", async () => {
  await page.viewport(1440, 900);
  await using home = await render(page$(<HomeHeaderBar checklist={checklist} />));
  await using side = await render(
    <SidebarProvider>
      <SidebarChromeHeader isElectron />
    </SidebarProvider>,
  );
  const homeStyle = getComputedStyle(backdropOf(home.container)!);
  const sideStyle = getComputedStyle(backdropOf(side.container)!);
  expect(homeStyle.maskImage).toBe(sideStyle.maskImage);
  expect(homeStyle.height).toBe(sideStyle.height);
  if (PROOF_DIR) await page.screenshot({ path: `${PROOF_DIR}/sidebar-header-compare.png` });
});
