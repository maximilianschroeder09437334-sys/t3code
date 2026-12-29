import { resolveThreadAlertKinds } from "@t3tools/client-runtime/state/thread-alert-kinds";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { mobilePreferencesAtom } from "../../state/preferences";

// Avoid announcing or registering for completions before saved preferences have loaded.
export const notifyOnCompletionAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferences)) return null;
  return resolveThreadAlertKinds(preferences.value.notificationsOnlyWhenNeeded === true)
    .notifyOnCompletion;
});
