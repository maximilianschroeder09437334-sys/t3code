import { surveyRootRequestId } from "@t3tools/client-runtime/state/pending-user-input";
import type { PendingUserInput } from "@t3tools/client-runtime/work-log/thread-feed";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useState } from "react";

import { userInputDraftSync } from "../../state/user-input-draft-sync";

/** Allow five seconds online, bounded by one connection attempt plus those five seconds. */
const HELD_TEXT_SEND_DELAY_MS = 5_000;
const HELD_TEXT_MAX_WAIT_MS = 20_000;

/** Only Send waits. The thread composer can also hold text outside the answer store. */
export function useSurveySendWait(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly pendingUserInput: PendingUserInput | null;
  readonly connected: boolean;
  readonly answersKnown: boolean;
  readonly heldText?: boolean;
}) {
  const { environmentId, threadId, pendingUserInput, connected, answersKnown } = input;
  const hasRestoredNote = (heldText = false) =>
    !answersKnown &&
    pendingUserInput !== null &&
    (heldText ||
      pendingUserInput.questions.some(({ id }) =>
        userInputDraftSync.isAwaitingSharedNote({
          environmentId,
          threadId,
          requestId: pendingUserInput.requestId,
          questionId: id,
        }),
      ));

  const survey = pendingUserInput
    ? JSON.stringify([environmentId, threadId, surveyRootRequestId(pendingUserInput.requestId)])
    : null;
  // Start only once text appears. Hiding the composer hides its note, not the survey.
  const awaiting = hasRestoredNote(input.heldText);
  const [started, setStarted] = useState(awaiting ? survey : null);
  const root = awaiting || started === survey ? survey : null;
  if (root !== started) setStarted(root);
  const [expired, setExpired] = useState<string | null>(null);
  // The hard limit belongs to the survey. Neither navigation nor connection changes move it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bounds the wait for a server snapshot
  useEffect(() => {
    if (root === null) return;
    const timer = setTimeout(() => setExpired(root), HELD_TEXT_MAX_WAIT_MS);
    return () => {
      clearTimeout(timer);
      setExpired(null);
    };
  }, [root]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a connected server gets a shorter grace period
  useEffect(() => {
    if (root === null || !connected) return;
    const timer = setTimeout(() => setExpired(root), HELD_TEXT_SEND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [root, connected]);
  return {
    waiting: awaiting && root !== expired,
    // The tap just replaced any held text. Read the other pending edits from the live store.
    waitingAfterEdit: () => root !== expired && hasRestoredNote(),
  };
}
