/** An open survey: the composer's text is the open question's note and its action moves the survey on. */
export interface ThreadComposerSurvey {
  readonly allowsNote: boolean;
  /** "Next" or "Submit", translated. */
  readonly actionLabel: string;
  readonly actionEnabled: boolean;
  readonly onAction: () => void;
  readonly onPrevious: (() => void) | null;
}

/** Previous, Next or Submit was tapped: takes the editor's last input over first, then moves the survey on. */
export async function runSurveyAction(input: {
  readonly survey: ThreadComposerSurvey;
  readonly previous?: boolean;
  /** False when the editor still holds input this app has not received. */
  readonly flush: () => Promise<boolean>;
  /** True when the tap must not count any more, such as while a paste is being added. */
  readonly isBlocked: () => boolean;
}): Promise<void> {
  if (!(await input.flush()) || input.isBlocked()) return;
  if (input.previous) input.survey.onPrevious?.();
  else input.survey.onAction();
}
