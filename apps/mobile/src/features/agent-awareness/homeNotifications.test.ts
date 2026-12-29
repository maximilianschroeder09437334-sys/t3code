import { expect, it } from "vite-plus/test";

import { isNewHomeNotificationEntry, scheduleHomeNotification } from "./homeNotificationState";

it("leaves requests covered by push to the server, including during permission lookup", async () => {
  const ask = { kind: "needs", body: "Review", runId: "one", requestId: "item" } as const;
  const sent: string[] = [];
  let ready = false;
  const schedule = (duringLookup: boolean) =>
    scheduleHomeNotification(
      ask,
      () => false,
      async () => {
        ready = duringLookup;
        return { granted: true };
      },
      async () => {
        sent.push(ask.body);
        return "id";
      },
      () => ready,
    );
  await schedule(false);
  await schedule(true);
  await schedule(true);
  expect(sent).toEqual(["Review"]);
});

it("keeps local asks and suppresses muted or in-flight completions without replay", async () => {
  let enabled: boolean | null = null;
  const sent: string[] = [];
  const done = { kind: "done", runId: "first", body: "Done" } as const;
  const needs = { kind: "needs", runId: "first", body: "Review" } as const;
  const schedule = (event: typeof done | typeof needs) =>
    scheduleHomeNotification(
      event,
      () => enabled,
      async () => ({ granted: true }),
      async () => {
        sent.push(event.body);
        return "id";
      },
    );
  await schedule(done);
  enabled = false;
  await schedule(done);
  await schedule(needs);
  enabled = true;
  expect(isNewHomeNotificationEntry(done, done, true)).toBe(false);
  const pending = schedule(done);
  enabled = false;
  await pending;
  expect(sent).toEqual(["Review"]);
  enabled = true;
  await schedule(done);
  expect(sent).toEqual(["Review", "Done"]);
});
