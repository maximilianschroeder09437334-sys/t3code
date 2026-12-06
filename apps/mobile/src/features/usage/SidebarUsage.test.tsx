import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };

const state = vi.hoisted(() => ({ presentations: new Map<string, unknown>() }));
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
  View: ({ children, accessibilityLabel }: Children & { accessibilityLabel?: string }) => (
    <div aria-label={accessibilityLabel}>{children}</div>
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
const window = (id: string, label: string) => ({
  id,
  kind: "weekly",
  label,
  usedPercent: 25,
  windowDurationMins: 10080,
  resetsAt: "2026-12-09T12:00:00.000Z",
});
const option = (label: string, availableCount: number) => ({
  creditId: label,
  label,
  description: label,
  availableCount,
  expiresAt: "2026-12-10T22:00:00.000Z",
});

function setClaude(resetCredits: unknown) {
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

it("shows no badge without banked credits", async () => {
  setClaude(undefined);
  const container = await mount();
  expect(container.querySelector("[aria-label*='reset credit']")).toBeNull();
  expect(container.textContent).toContain("Claude Weekly");
});
