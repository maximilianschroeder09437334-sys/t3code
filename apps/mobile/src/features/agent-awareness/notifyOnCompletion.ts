import { resolveThreadAlertKinds } from "@t3tools/client-runtime/state/thread-alert-kinds";
import { AsyncResult, Atom } from "effect/reactivity";
import { mobilePreferencesAtom } from "../../state/preferences";

// Avoid announcing or registering for completions before saved preferences have loaded.
export const notifyOnCompletionAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferences)) return null;
  return resolveThreadAlertKinds(preferences.value.notificationsOnlyWhenNeeded === true)
    .notifyOnCompletion;
});
