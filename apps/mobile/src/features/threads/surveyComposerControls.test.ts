import { describe, expect, it } from "vite-plus/test";

import { showsComposerExtraControls } from "./surveyComposerControls";

describe("showsComposerExtraControls", () => {
  it("shows the model picker and the other controls in a normal chat box", () => {
    expect(showsComposerExtraControls(null)).toBe(true);
    expect(showsComposerExtraControls(undefined)).toBe(true);
  });

  it("hides them while a survey is open, leaving only the survey actions", () => {
    expect(
      showsComposerExtraControls({
        actionLabel: "Next",
        actionEnabled: true,
        onAction: () => undefined,
        onPrevious: null,
      }),
    ).toBe(false);
  });
});
