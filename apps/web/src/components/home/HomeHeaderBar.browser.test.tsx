import type { ComputeClaimEnvironmentSnapshot } from "@t3tools/client-runtime/state/compute-claim";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import { createElement, type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import "../../index.css";
import { SidebarChromeHeader } from "../sidebar/SidebarChrome";
import { SidebarProvider } from "../ui/sidebar";
import { HomeHeaderBar } from "./HomeHeaderBar";
import { ComputeClaimIndicator } from "./ComputeClaimIndicator";

// Set VITE_T3_PROOF_DIR (a folder Vite may write to) to also save PNGs.
const PROOF_DIR: string | undefined = import.meta.env.VITE_T3_PROOF_DIR;

const compute = vi.hoisted(() => ({
  snapshots: [] as ComputeClaimEnvironmentSnapshot[],
  connected: [] as EnvironmentId[],
  stop: vi.fn(async () => ({
    _tag: "Success",
    value: { notifiedThreadIds: ["t"], holdUntil: 0 },
  })),
  gaming: vi.fn(async () => ({ _tag: "Success" })),
}));
vi.mock("../../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/environments")>()),
  useConnectedEnvironmentIds: () => compute.connected,
  useEnvironment: (id: string) => ({ label: id.toUpperCase() }),
}));
vi.mock("../../hooks/useNowMinute", () => ({ useNowMinute: () => "2026-11-05T12:00" }));
vi.mock("../../env", () => ({ isElectron: true }));
vi.mock("../../state/checklist", () => ({
  useChecklistSnapshots: () => [],
  setChecklistItemHidden: () => Promise.resolve(),
}));
vi.mock("../../state/computeClaim", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/computeClaim")>()),
  useComputeClaimSnapshots: (ids: EnvironmentId[]) =>
    compute.snapshots.filter((entry) => ids.includes(entry.environmentId)),
  stopComputeClaim: compute.stop,
  setComputeGaming: compute.gaming,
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

it("keeps controls on connected machines and ignores expired jobs for Stop", async () => {
  const a = EnvironmentId.make("pc");
  const b = EnvironmentId.make("laptop");
  const gaming = { enabled: true, until: null };
  const idle = { state: "ok", claim: null, queue: [], gaming, stopRequest: null } as const;
  const etaAt = Date.parse("2026-11-05T12:15Z");
  const job = { owner: "one", what: "First job", threadId: "t", startedAt: 0, etaAt };
  const other = { ...job, owner: "two", what: "Unlinked job", threadId: null };
  const late = { ...other, etaAt: Date.parse("2026-11-05T11:45Z") };
  const laptop = { ...idle, gaming: { enabled: false, until: null } };
  const header = () => <ComputeClaimIndicator environmentIds={[b, a]} />;
  compute.connected = [a, b];
  compute.snapshots = [
    { environmentId: b, snapshot: { ...laptop, overdue: [late] } },
    { environmentId: a, snapshot: idle },
  ];
  await using screen = await render(header());
  await screen.getByRole("button", { name: "Compute blocked for gaming" }).click();
  await expect.element(page.getByText(/Past its planned end, may be done/)).toBeVisible();
  expect(page.getByRole("button", { name: /Stop now/ }).elements()).toHaveLength(0);
  await page.getByRole("switch", { name: "No compute (gaming) · PC" }).click();
  expect(compute.gaming).toHaveBeenCalledWith(a, false);
  compute.snapshots[0] = {
    environmentId: b,
    snapshot: { ...laptop, claim: job, claims: [job, other] },
  };
  await screen.rerender(header());
  await expect.element(page.getByText("First job")).toBeVisible();
  await expect.element(page.getByText("Unlinked job")).toBeVisible();
  await expect.element(page.getByRole("switch", { name: /PC/ })).toBeVisible();
  await page.getByRole("button", { name: "Stop now · LAPTOP" }).click();
  expect(compute.stop).toHaveBeenCalledWith(b, "now");
  compute.stop.mockResolvedValueOnce({
    _tag: "Failure",
    cause: Cause.fail(new Error("Hold not written")),
  } as never);
  await page.getByRole("button", { name: "Stop now · LAPTOP" }).click();
  await expect.element(page.getByText("Hold not written")).toBeVisible();
  compute.connected = [a];
  compute.snapshots[1] = {
    environmentId: a,
    snapshot: { ...laptop, stopRequest: { mode: "now", requestedAt: 0, holdUntil: job.etaAt } },
  };
  await screen.rerender(header());
  await expect.element(screen.getByRole("button", { name: "New compute on hold" })).toBeVisible();
  expect(page.getByText("First job").elements()).toHaveLength(0);
  compute.snapshots[1] = { environmentId: a, snapshot: { ...laptop, overdue: [late] } };
  await screen.rerender(header());
  const unsure = screen.getByRole("button", { name: "Compute may still be in use" });
  await expect.element(unsure).toBeVisible();
  await expect.element(page.getByText(/Past its planned end, may be done/)).toBeVisible();
  expect(page.getByText("Compute is free right now.").elements()).toHaveLength(0);
  compute.gaming.mockResolvedValueOnce({
    _tag: "Failure",
    cause: Cause.fail(new Error("Gaming not written")),
  } as never);
  await page.getByRole("button", { name: "2 h" }).click();
  await expect.element(page.getByText("Gaming not written")).toBeVisible();
});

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
