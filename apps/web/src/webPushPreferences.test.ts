import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import { createWebPushPreferenceSync } from "./webPushPreferenceSync";

it("orders Home Screen alert changes and skips unchanged or removed subscriptions", async () => {
  const writes: boolean[] = [];
  const first = Promise.withResolvers<boolean>();
  const sync = createWebPushPreferenceSync(async (_, input) => {
    writes.push(input.notifyOnCompletion);
    return writes.length === 1 ? first.promise : true;
  });
  const env = EnvironmentId.make("server");
  const quiet = { id: "phone", notifyOnCompletion: false };
  const full = { ...quiet, notifyOnCompletion: true };
  const pending = sync(env, quiet);
  await sync(env, full);
  expect(writes).toEqual([false]);
  first.resolve(true);
  await pending;
  await sync(env, full);
  await sync(env, null);
  expect(writes).toEqual([false, true]);
  await sync(env, full);
  expect(writes).toEqual([false, true, true]);
});
