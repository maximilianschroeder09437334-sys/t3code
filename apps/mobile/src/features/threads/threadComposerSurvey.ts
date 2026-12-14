/** An open survey: the composer's text is the open question's note and its action moves the survey on. */
export interface ThreadComposerSurvey {
  /** "Next" or "Submit", translated. */
  readonly actionLabel: string;
  readonly actionEnabled: boolean;
  readonly onAction: () => void;
  readonly onPrevious: (() => void) | null;
}
