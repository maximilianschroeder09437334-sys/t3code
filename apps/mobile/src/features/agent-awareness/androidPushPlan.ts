// Older servers can have FCM configured but send only user_id, which Android drops.
export function directPushReady(registration: {
  readonly pushConfigured?: boolean | undefined;
  readonly sendsUserHash?: boolean | undefined;
}): boolean {
  return registration.pushConfigured === true && registration.sendsUserHash === true;
}

export function directAndroidRegistration(
  deviceId: string,
  userId: string,
  token: string,
  notifyOnCompletion: boolean | null,
) {
  if (notifyOnCompletion === null) return null;
  return {
    input: { deviceId, userId, token, notifyOnCompletion },
    signature: [deviceId, userId, token, notifyOnCompletion].join("\u0001"),
  };
}

export interface AndroidPushPlan {
  readonly register: ReadonlyArray<string>;
  readonly unregister: ReadonlyArray<string>;
}

/**
 * While a T3 Connect user is signed in the relay already pushes to this phone, so a direct server
 * push would arrive twice. Those servers are told to drop this device (once per process, since a
 * server may still hold a registration from an earlier run); otherwise it registers when the
 * device, token or identity changed for that server, or on a forced refresh.
 */
export function planAndroidPush(input: {
  readonly connected: ReadonlyArray<string>;
  readonly registered: ReadonlyMap<string, string>;
  readonly retired: ReadonlySet<string>;
  readonly signature: string;
  readonly force: boolean;
  readonly relayUserId: string | null;
}): AndroidPushPlan {
  if (input.relayUserId !== null)
    return {
      register: [],
      unregister: input.connected.filter((environmentId) => !input.retired.has(environmentId)),
    };
  return {
    register: input.connected.filter(
      (environmentId) => input.force || input.registered.get(environmentId) !== input.signature,
    ),
    unregister: [],
  };
}
