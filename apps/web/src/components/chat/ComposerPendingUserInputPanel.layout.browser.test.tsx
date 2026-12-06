import "~/index.css";

import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { PendingUserInput } from "../../session-logic";
import { ComposerBanner } from "./ComposerBanner";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import { ComposerSurface } from "./ComposerSurface";

// Set VITE_T3_PROOF_DIR (a folder inside the repo, which Vite may write to) to also save PNGs there.
const PROOF_DIR: string | undefined = import.meta.env.VITE_T3_PROOF_DIR;

const prompt: PendingUserInput = {
  requestId: RuntimeRequestId.make("survey-layout"),
  createdAt: "2026-12-06T00:00:00.000Z",
  dismissible: true,
  responseCapability: "live",
  questions: [
    {
      id: "folder",
      header: "Export folder",
      question: "Where should the export dialog open the first time?",
      multiSelect: false,
      options: [
        {
          label: "Last used folder",
          description: "Remember the folder picked in the previous export.",
        },
        { label: "Project root", description: "Always start in the repo root." },
        { label: "Ask every time", description: "No default, show the folder picker." },
      ],
    },
    {
      id: "format",
      header: "Format",
      question: "Which format?",
      multiSelect: false,
      options: [{ label: "MP4", description: "H.264" }],
    },
  ],
};

function darkTheme(): Disposable {
  document.documentElement.classList.add("dark");
  return { [Symbol.dispose]: () => document.documentElement.classList.remove("dark") };
}

function Scene(props: { readonly hidden: boolean }) {
  return (
    <div className="bg-background p-4 text-foreground">
      <ComposerSurface.Shell>
        <ComposerBanner.Dock>
          <ComposerBanner.Column>
            <ComposerBanner.Attachment>
              <ComposerBanner.Root data-chat-composer-top-drawer="true" variant="info">
                <ComposerPendingUserInputPanel
                  pendingUserInputs={[prompt]}
                  cwd={undefined}
                  threadRef={{
                    environmentId: EnvironmentId.make("env"),
                    threadId: ThreadId.make("thread"),
                  }}
                  respondingRequestIds={[]}
                  answers={{}}
                  questionIndex={0}
                  onToggleOption={vi.fn()}
                  onAdvance={vi.fn()}
                  onDismiss={vi.fn()}
                  hidden={props.hidden}
                  onHiddenChange={vi.fn()}
                />
              </ComposerBanner.Root>
            </ComposerBanner.Attachment>
          </ComposerBanner.Column>
        </ComposerBanner.Dock>
        <ComposerSurface.Main>
          <div className="px-4 pt-3 pb-3 text-base text-muted-foreground">
            {props.hidden
              ? "Ask anything, or queue another message"
              : "Type your own answer, or leave this blank to use the selected option"}
            <div className="pt-2 text-xs">Opus 5.5</div>
          </div>
        </ComposerSurface.Main>
      </ComposerSurface.Shell>
    </div>
  );
}

it.each([
  { name: "phone", width: 390, showsQuestion: false },
  { name: "desktop", width: 1000, showsQuestion: true },
])(
  "hidden survey bar at $name width shows the question text: $showsQuestion",
  async ({ name, width, showsQuestion }) => {
    await page.viewport(width, 600);
    using _dark = darkTheme();
    await using screen = await render(<Scene hidden />);
    const bar = screen.getByRole("button", { name: /Survey waiting/ });
    await expect.element(bar).toBeVisible();

    const question = screen.getByText("Where should the export dialog open the first time?");
    const open = screen.getByText("Open");
    const waiting = screen.getByText("Survey waiting");
    await expect.element(waiting).toBeVisible();
    await expect.element(open).toBeVisible();
    // The "Open" label reads like the rest of the row: same size and weight, foreground colour.
    const waitingStyle = getComputedStyle(waiting.element());
    const openStyle = getComputedStyle(open.element());
    expect(openStyle.fontSize).toBe(waitingStyle.fontSize);
    expect(openStyle.fontWeight).toBe(waitingStyle.fontWeight);
    // The hidden bar has no dismiss control.
    expect(bar.element().querySelector("[data-pending-user-input-dismiss]")).toBeNull();
    if (showsQuestion) await expect.element(question).toBeVisible();
    else expect(getComputedStyle(question.element()).display).toBe("none");
    if (PROOF_DIR) await page.screenshot({ path: `${PROOF_DIR}/web-hidden-${name}.png` });
  },
);

it("open survey at phone width has the header row and no dismiss on the hidden bar", async () => {
  await page.viewport(390, 600);
  using _dark = darkTheme();
  await using screen = await render(<Scene hidden={false} />);
  await expect.element(screen.getByText("Export folder")).toBeVisible();
  await expect.element(screen.getByLabelText("Close survey without answering")).toBeVisible();
  if (PROOF_DIR) await page.screenshot({ path: `${PROOF_DIR}/web-open-phone.png` });
});
