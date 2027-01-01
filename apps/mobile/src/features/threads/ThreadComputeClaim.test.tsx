import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ComputeClaimHolder } from "@t3tools/contracts/computeClaim";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vite-plus/test";
import { ThreadComputeClaim } from "./ThreadComputeClaim";

const state = vi.hoisted(() => ({
  claims: [] as ComputeClaimHolder[],
  overdue: [] as ComputeClaimHolder[],
  rows: {} as Record<string, string>,
  phase: "connected",
}));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- DOM adapter isolates native modules and the device runtime for this interaction test.
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (key: string, select?: (entries: unknown[]) => unknown) =>
    select ? select([{ snapshot: key === "pc" ? { state: "ok", ...state } : null }]) : state.rows,
}));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- DOM adapter isolates native modules and the device runtime for this interaction test.
vi.mock("@t3tools/client-runtime/state/compute-claim", () => ({
  createComputeClaimEnvironmentAtoms: () => ({ snapshots: (key: string) => key }),
  createComputeClaimRowsAtom: () => (environmentId: string) => environmentId,
  makeComputeClaimEnvironmentKey: ([id]: string[]) => id,
}));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- DOM adapter isolates native modules and the device runtime for this interaction test.
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- DOM adapter isolates native modules and the device runtime for this interaction test.
vi.mock("../../state/threads", () => ({ environmentThreadShells: {} }));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- exercise connection loss with a cached snapshot.
vi.mock("../../state/presentation", () => ({
  useEnvironmentConnection: () => ({ connection: { phase: state.phase } }),
}));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- DOM adapter isolates native modules and the device runtime for this interaction test.
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => 600000 }));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- DOM adapter isolates native modules and the device runtime for this interaction test.
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- DOM adapter isolates native modules and the device runtime for this interaction test.
vi.mock("../../components/ui/AppText", () => ({ AppText: "span" }));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- DOM adapter isolates native modules and the device runtime for this interaction test.
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
}));

it("scopes claims to connected rows, separates progress from the clock and clears recycled rows", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = (
    id = "owner",
    environmentId = "pc",
    connectionPhase: "connected" | "offline" = "connected",
  ) =>
    act(() =>
      root.render(
        <ThreadComputeClaim
          thread={{
            environmentId: environmentId as EnvironmentId,
            id: id as ThreadId,
            connectionPhase,
          }}
        />,
      ),
    );
  const job = {
    owner: "worker",
    what: "First job",
    threadId: "owner",
    kind: "cpu",
    startedAt: 0,
    etaAt: 1200000,
  };
  state.claims = [job];
  render("other");
  expect(host.textContent).toBe("");
  render("owner", "remote");
  expect(host.textContent).toBe("");
  state.phase = "offline";
  render();
  expect(host.textContent).toBe("");
  state.phase = "connected";
  render();
  expect(host.textContent).toBe("Compute claim");
  act(() => host.querySelector("button")!.click());
  expect(host.textContent).toContain("CPU only");
  expect(host.textContent).toContain("10 min elapsed");
  expect(host.textContent).toContain("est.");
  expect(host.textContent).not.toContain("%");
  expect(host.textContent).not.toContain("50%");
  state.rows = { subagent: "owner" };
  const child = {
    ...job,
    owner: "child",
    threadId: "subagent",
    what: "Second job",
    kind: "exclusive",
    vramGb: 4,
    progress: 0,
    etaAt: 120000,
  };
  state.claims = [job, child, { ...job, owner: "unlinked", threadId: null }];
  render();
  expect(host.querySelectorAll("button")).toHaveLength(2);
  expect(host.textContent).toContain("8 min overdue");
  expect(host.textContent).not.toContain("Second job");
  act(() => host.querySelectorAll("button")[1]!.click());
  expect(host.textContent).toContain("First job");
  expect(host.textContent).toContain("Second job");
  expect(host.textContent).toContain("4 GB VRAM requested");
  expect(host.textContent).toContain("0% complete");
  state.claims = [];
  state.overdue = [child];
  render();
  expect(host.textContent).not.toContain("First job");
  expect(host.textContent).toContain("Second job");
  expect(host.textContent).toContain("Past its planned end, may be done");
  expect(host.textContent).not.toContain("elapsed");
  state.overdue = [];
  state.claims = [{ ...child, what: "Replacement", startedAt: 30000 }];
  render();
  expect(host.textContent).not.toContain("Replacement");
  expect(host.textContent).not.toContain("Second job");
  state.claims = [{ ...job, startedAt: 90000 }];
  render();
  expect(host.textContent).toBe("Compute claim");
  state.claims = [];
  render();
  expect(host.textContent).toBe("");
  state.claims = [{ ...job, threadId: "subagent" }];
  state.rows = { subagent: "owner" };
  render();
  expect(host.textContent).toBe("Compute claim");
  render("other");
  expect(host.textContent).toBe("");
  act(() => root.unmount());
});
