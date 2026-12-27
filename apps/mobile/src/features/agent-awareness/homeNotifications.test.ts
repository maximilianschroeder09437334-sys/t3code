import { expect, it } from "vite-plus/test";

import { isNewHomeNotificationEntry, scheduleHomeNotification } from "./homeNotificationState";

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
