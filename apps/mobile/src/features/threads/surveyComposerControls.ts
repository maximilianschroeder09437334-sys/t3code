/**
 * While a survey is open the composer is its answer field, as on web's phone layout: the toolbar
 * holds only the survey's own actions, with no model picker, compaction toggle or voice button.
 */
export function showsComposerExtraControls(survey: unknown): boolean {
  return survey == null;
}
