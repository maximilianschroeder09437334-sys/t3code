import "~/index.css";

import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";

// Set VITE_T3_PROOF_DIR (a folder inside the repo, which Vite may write to) to also save PNGs.
const PROOF_DIR: string | undefined = import.meta.env.VITE_T3_PROOF_DIR;

vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  // The primary server reports a nightly build, so the send button wears the Nightly artwork.
  useAtomValue: () => ({ environment: { serverVersion: "0.0.1-nightly.20261206.1" } }),
}));
vi.mock("~/hooks/useSettings", () => ({
  useEnvironmentIdentificationMode: () => "artwork",
  useClientSettings: () => false,
}));

import { ComposerPrimaryActions } from "./ComposerPrimaryActions";

function props(
  overrides: Partial<ComponentProps<typeof ComposerPrimaryActions>> = {},
): ComponentProps<typeof ComposerPrimaryActions> {
  return {
    compact: false,
    canOperateThread: true,
    pendingAction: null,
    isRunning: false,
    canInterrupt: false,
    canResume: false,
    isSendBusy: false,
    sendDisabledReason: null,
    isEnvironmentUnavailable: false,
    isPreparingWorktree: false,
    hasSendableContent: false,
    onPreviousPendingQuestion: vi.fn(),
    onInterrupt: vi.fn(),
    onResume: vi.fn(),
    onSubmitMessage: vi.fn(),
    ...overrides,
  };
}

it.each([
  ["phone", 390, 844],
  ["desktop", 1440, 900],
])(
  "Home composer send button is visible and wears the Nightly artwork (%s)",
  async (name, w, h) => {
    await page.viewport(w, h);
    const view = (overrides: Partial<ComponentProps<typeof ComposerPrimaryActions>>) => (
      <form
        className="flex w-full items-center justify-end gap-2 bg-background p-3"
        onSubmit={(event) => event.preventDefault()}
      >
        <ComposerPrimaryActions {...props(overrides)} />
      </form>
    );
    await using screen = await render(view({}));
    const button = screen.getByRole("button", { name: "Submit message" });
    await expect.element(button).toBeVisible();
    const idle = button.element() as HTMLButtonElement;
    const rect = idle.getBoundingClientRect();
    // Tappable: the phone button is 36px (h-9 w-9), the desktop one 32px.
    expect(rect.width).toBeGreaterThanOrEqual(w < 640 ? 36 : 32);
    expect(rect.height).toBe(rect.width);
    expect(rect.right).toBeLessThanOrEqual(w);
    // Idle: disabled, dimmed, but still the transparent button with the Nightly sky behind it.
    expect(idle.disabled).toBe(true);
    expect(getComputedStyle(idle).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(idle.querySelector("svg[aria-hidden='true'] circle, span svg")).not.toBeNull();
    expect(Number(getComputedStyle(idle).opacity)).toBeCloseTo(0.64, 2);
    if (PROOF_DIR) await page.screenshot({ path: `${PROOF_DIR}/send-${name}-idle.png` });

    await screen.rerender(view({ hasSendableContent: true }));
    const ready = screen
      .getByRole("button", { name: "Submit message" })
      .element() as HTMLButtonElement;
    expect(ready.disabled).toBe(false);
    // The button fades in over its 150ms transition.
    await expect.poll(() => getComputedStyle(ready).opacity).toBe("1");
    expect(getComputedStyle(ready).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(ready.querySelector("span svg")).not.toBeNull();
    if (PROOF_DIR) await page.screenshot({ path: `${PROOF_DIR}/send-${name}-text.png` });
  },
);
