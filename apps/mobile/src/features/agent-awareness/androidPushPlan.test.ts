import { describe, expect, it } from "vite-plus/test";

import { directPushReady, planAndroidPush } from "./androidPushPlan";

it("keeps local alerts with servers that only send the old recipient field", () => {
  expect(directPushReady({ pushConfigured: true })).toBe(false);
  expect(directPushReady({ pushConfigured: false, sendsUserHash: true })).toBe(false);
  expect(directPushReady({ pushConfigured: true, sendsUserHash: true })).toBe(true);
});

const base = {
  connected: ["a", "b"],
  registered: new Map<string, string>(),
  retired: new Set<string>(),
  signature: "sig",
  force: false,
  relayUserId: null,
};

describe("planAndroidPush", () => {
  it("registers every connected server that has not seen this identity", () => {
    expect(planAndroidPush({ ...base, registered: new Map([["a", "sig"]]) })).toEqual({
      register: ["b"],
      unregister: [],
    });
    expect(planAndroidPush({ ...base, registered: new Map([["a", "sig"]]), force: true })).toEqual({
      register: ["a", "b"],
      unregister: [],
    });
  });

  it("never registers directly while T3 Connect pushes to this phone, and retires old registrations", () => {
    expect(planAndroidPush({ ...base, relayUserId: "user-1" })).toEqual({
      register: [],
      unregister: ["a", "b"],
    });
    expect(
      planAndroidPush({
        ...base,
        relayUserId: "user-1",
        force: true,
        retired: new Set(["a"]),
        registered: new Map([["b", "sig"]]),
      }),
    ).toEqual({ register: [], unregister: ["b"] });
  });
});
