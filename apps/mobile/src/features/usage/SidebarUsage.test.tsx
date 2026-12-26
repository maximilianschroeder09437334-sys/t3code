import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };

const state = vi.hoisted(() => ({
  presentations: new Map<string, unknown>(),
  plan: undefined as unknown,
}));
vi.mock("./useAccountResetPlan", () => ({ useAccountResetPlan: () => state.plan }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => state.presentations }));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationsWithProvidersAtom: {} },
}));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => Date.parse("2026-12-06T12:00:00Z") }));
vi.mock("../layout/workspace/useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => () => undefined,
}));
vi.mock("react-native", () => ({
  Pressable: ({ children }: Children) => <div role="button">{children}</div>,
  View: ({
    children,
    accessibilityLabel,
    testID,
  }: Children & { accessibilityLabel?: string; testID?: string }) => (
    <div aria-label={accessibilityLabel} data-testid={testID}>
      {children}
    </div>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));

import { SidebarUsage } from "./SidebarUsage";

afterEach(() => {
  document.body.innerHTML = "";
});

const checkedAt = "2026-12-06T11:59:00.000Z";
const window = (
  id: string,
  label: string,
  kind = "weekly",
  resetsAt = "2026-12-09T12:00:00.000Z",
) => ({
  id,
  kind,
  label,
  usedPercent: 25,
  windowDurationMins: kind === "session" ? 300 : 10080,
  resetsAt,
});
const option = (label: string, availableCount: number) => ({
  creditId: label,
  label,
  description: label,
  availableCount,
  expiresAt: "2026-12-10T22:00:00.000Z",
});

function setClaude(resetCredits: unknown, extraWindows: unknown[] = []) {
  state.presentations = new Map([
    [
      "env-1",
      {
        entry: { target: { label: "MaxisPC" } },
        connection: { phase: "connected" },
        serverConfig: {
          providers: [
            {
              instanceId: "claudeAgent",
              driver: "claudeAgent",
              enabled: true,
              installed: true,
              status: "ready",
              auth: { status: "authenticated", email: "me@example.com" },
              checkedAt,
              models: [],
              slashCommands: [],
              skills: [],
              usageLimits: {
                checkedAt,
                windows: [
                  window("seven_day", "Weekly"),
                  window("seven_day_fable", "Weekly · Fable"),
                  ...extraWindows,
                ],
                resetCredits,
              },
            },
          ],
        },
      },
    ],
  ]);
}

async function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  await act(async () => createRoot(container).render(<SidebarUsage />));
  return container;
}

it("prints no account line or reset text and badges the bar each credit refills", async () => {
  setClaude({
    availableCount: 2,
    options: [option("Weekly reset", 1), option("Fable reset", 1)],
  });
  const container = await mount();
  const text = container.textContent ?? "";
  expect(text).toContain("Claude Weekly");
  expect(text).not.toContain("me@example.com");
  expect(text).not.toContain("expires");
  expect(text).not.toContain("Weekly reset");
  expect(text).not.toContain("Fable reset");
  const badges = [...container.querySelectorAll("[aria-label$='reset credit banked']")];
  expect(badges).toHaveLength(2);
});

const twoCredits = {
  availableCount: 2,
  options: [option("Weekly reset", 1), option("Fable reset", 1)],
};

it("marks only the limit the planned credit refills, with the day and time", async () => {
  state.plan = { creditId: "Weekly reset", plannedAt: "2026-12-07T09:00:00.000Z" };
  setClaude(twoCredits);
  const container = await mount();
  const markers = [...container.querySelectorAll("[data-testid='reset-marker']")];
  expect(markers).toHaveLength(1);
  expect(markers[0]?.textContent).toMatch(/^Reset [A-Z][a-z]{2} \d{1,2}:\d{2} [AP]M$/);
  state.plan = { creditId: "Fable reset", plannedAt: "2026-12-07T09:00:00.000Z" };
  const fable = await mount();
  expect(fable.querySelectorAll("[data-testid='reset-marker']")).toHaveLength(1);
  state.plan = undefined;
  const none = await mount();
  expect(none.querySelectorAll("[data-testid='reset-marker']")).toHaveLength(0);
});

it("hides the 5-hour bar unless a 5-hour limit is running", async () => {
  state.plan = undefined;
  setClaude(undefined, [window("five_hour", "5-hour", "session", "2026-12-06T10:00:00.000Z")]);
  expect((await mount()).textContent).not.toContain("5-hour");
  setClaude(undefined, [window("five_hour", "5-hour", "session", "2026-12-06T14:00:00.000Z")]);
  expect((await mount()).textContent).toContain("5-hour");
});

it("shows a limit that has reset since it was read as unknown and drops its expired credit", async () => {
  const session = window("five_hour", "5-hour", "session", "2026-12-06T14:00:00.000Z");
  const passed = {
    ...window("seven_day_opus", "Weekly · Opus", "weekly", "2026-12-06T11:30:00.000Z"),
    usedPercent: 81,
    observedAt: "2026-12-06T11:00:00.000Z",
  };
  setClaude({ availableCount: 1, nextExpiresAt: "2026-12-06T11:50:00.000Z" }, [passed, session]);
  const container = await mount();
  const text = container.textContent ?? "";
  expect(text).not.toContain("19%");
  expect(text).toContain("Unknown stale");
  expect(text).toContain("75%");
  expect(text).not.toContain("75% stale");
  expect(container.querySelector("[aria-label*='reset credit']")).toBeNull();
});

it("shows no badge without banked credits", async () => {
  setClaude(undefined);
  const container = await mount();
  expect(container.querySelector("[aria-label*='reset credit']")).toBeNull();
  expect(container.textContent).toContain("Claude Weekly");
});
