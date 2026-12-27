import { expect, it } from "vite-plus/test";

import { directAndroidRegistration, planAndroidPush } from "./androidPushPlan";

it("waits for preferences and refreshes direct Android push when quiet mode changes", () => {
  const registration = (notify: boolean | null) =>
    directAndroidRegistration("phone", "self-hosted", "test-token", notify);
  expect(registration(null)).toBeNull();
  const previous = registration(true)!;
  const quiet = registration(false)!;
  expect(quiet.input.notifyOnCompletion).toBe(false);
  const plan = planAndroidPush({
    connected: ["server"],
    registered: new Map([["server", previous.signature]]),
    retired: new Set(),
    signature: quiet.signature,
    force: false,
    relayUserId: null,
  });
  expect(plan.register).toEqual(["server"]);
});
