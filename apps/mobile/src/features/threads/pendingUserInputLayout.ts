const PENDING_USER_INPUT_MAX_HEIGHT = 560;
const PENDING_USER_INPUT_MIN_HEIGHT = 160;
const PENDING_USER_INPUT_VERTICAL_GAP = 12;

// The survey banner's header row, and web's cap on the question list (24rem or 40% of the screen).
const SURVEY_HEADER_HEIGHT = 53;
const SURVEY_BODY_MAX_HEIGHT = 384;
const SURVEY_BODY_MIN_HEIGHT = 96;

/** The composer's 12px side gutter plus web's 22px drawer inset, so the drawer sits on the pill like web's. */
export const SURVEY_DRAWER_SIDE_INSET = 34;

export const ESTIMATED_KEYBOARD_HEIGHT = 336;

export function derivePendingUserInputMaxHeight(input: {
  readonly windowHeight: number;
  readonly keyboardHeight: number;
  readonly navigationHeaderHeight: number;
  readonly composerOverlapHeight: number;
}): number {
  "worklet";
  const availableHeight =
    input.windowHeight -
    Math.max(0, input.keyboardHeight) -
    Math.max(0, input.navigationHeaderHeight) -
    Math.max(0, input.composerOverlapHeight) -
    PENDING_USER_INPUT_VERTICAL_GAP;

  return Math.min(
    PENDING_USER_INPUT_MAX_HEIGHT,
    Math.max(PENDING_USER_INPUT_MIN_HEIGHT, availableHeight),
  );
}

/** The question list scrolls inside what the keyboard and the composer leave, like web's banner. */
export function deriveSurveyBodyMaxHeight(input: {
  readonly windowHeight: number;
  readonly availableHeight: number;
}): number {
  "worklet";
  return Math.max(
    SURVEY_BODY_MIN_HEIGHT,
    Math.min(
      SURVEY_BODY_MAX_HEIGHT,
      Math.round(input.windowHeight * 0.4),
      input.availableHeight - SURVEY_HEADER_HEIGHT,
    ),
  );
}
