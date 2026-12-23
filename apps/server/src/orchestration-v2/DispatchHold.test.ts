import { expect, it } from "vite-plus/test";

import { UPDATE_UNCONFIRMED_PHONE_MESSAGE, UpdateUnconfirmedError } from "./DispatchHold.ts";

it("ends the phone's refusal like a lost connection, which installed phone apps send again", () => {
  // A fixed copy of the rule inside phone apps that are already installed.
  expect(UPDATE_UNCONFIRMED_PHONE_MESSAGE).toMatch(/\bis not connected\.$/i);
});

it("promises no time, because the check can take minutes or much longer", () => {
  for (const text of [new UpdateUnconfirmedError({}).message, UPDATE_UNCONFIRMED_PHONE_MESSAGE])
    expect(text).not.toMatch(/second|minute|hour/i);
});
