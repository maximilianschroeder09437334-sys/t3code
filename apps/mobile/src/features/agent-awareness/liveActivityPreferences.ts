import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Semaphore from "effect/Semaphore";
import * as Atom from "effect/reactivity/Atom";
import { appAtomRegistry } from "../../state/atom-registry";

import type { SavedRemoteConnection } from "../../lib/connection";
import type { CloudEnvironmentLinkError } from "../cloud/linkEnvironment";
import {
  currentAgentAwarenessUserId,
  updateAgentAwarenessRegistrationPreferences,
} from "./remoteRegistration";

// Serialize retries with settings writes so a slow reconnect cannot undo a later toggle.
const preferenceWrites = Semaphore.makeUnsafe(1);
const pending = Atom.make<{
  account: string;
  missed: ReadonlySet<EnvironmentId>;
  enabled: boolean;
  canUpdateEnvironment: (id: EnvironmentId) => boolean;
  updateEnvironment: (
    id: EnvironmentId,
    enabled: boolean,
  ) => Effect.Effect<string, CloudEnvironmentLinkError>;
} | null>(null).pipe(Atom.keepAlive);
export const missedLiveActivityUpdates = Atom.make((get) => get(pending)?.missed);

export const retryLiveActivityPreferences = Effect.fn("retryLiveActivityPreferences")(function* (
  connected: readonly EnvironmentId[],
) {
  const saved = appAtomRegistry.get(pending);
  if (!saved) return;
  const missed = new Set(saved.missed);
  for (const id of connected) {
    if (saved.account !== currentAgentAwarenessUserId()) {
      appAtomRegistry.set(pending, null);
      return;
    }
    if (!saved.missed.has(id) || !saved.canUpdateEnvironment(id)) continue;
    const result = yield* saved.updateEnvironment(id, saved.enabled).pipe(Effect.result);
    if (Result.isSuccess(result) && result.success !== "disconnected") missed.delete(id);
  }
  if (missed.size !== saved.missed.size)
    appAtomRegistry.set(pending, missed.size ? { ...saved, missed } : null);
}, preferenceWrites.withPermit);

export class LiveActivityEnvironmentUpdateError extends Schema.TaggedError<LiveActivityEnvironmentUpdateError>()(
  "LiveActivityEnvironmentUpdateError",
  {
    updatedEnvironments: Schema.Array(Schema.String),
    cause: Schema.Defect(),
  },
) {}

export const setLiveActivityUpdatesEnabled = Effect.fn("setLiveActivityUpdatesEnabled")(function* <
  SaveError,
>(input: {
  readonly enabled: boolean;
  readonly previousEnabled: boolean;
  readonly clerkToken: string | null;
  readonly connections: ReadonlyArray<SavedRemoteConnection>;
  readonly updateEnvironment: (
    environmentId: EnvironmentId,
    enabled: boolean,
  ) => Effect.Effect<
    "updated" | "unlinked" | "unsupported" | "disconnected",
    CloudEnvironmentLinkError
  >;
  readonly linkEnvironment: (
    environmentId: EnvironmentId,
    input: { readonly clerkToken: string; readonly liveActivitiesEnabled: boolean },
  ) => Effect.Effect<void, CloudEnvironmentLinkError>;
  readonly canUpdateEnvironment: (environmentId: EnvironmentId) => boolean;
  readonly canConfigureEnvironment: (environmentId: EnvironmentId) => boolean;
  readonly saveLocalPreference: (enabled: boolean) => Effect.Effect<unknown, SaveError>;
}) {
  const account = currentAgentAwarenessUserId();
  const missed = new Set<EnvironmentId>();
  const updateEnvironmentPreference = Effect.fn("updateEnvironmentPreference")(function* (
    connection: SavedRemoteConnection,
    enabled: boolean,
    clerkToken: string | null,
  ) {
    const writable = input.canUpdateEnvironment(connection.environmentId);
    const result = writable
      ? yield* input.updateEnvironment(connection.environmentId, enabled)
      : "unlinked";
    if (
      result === "disconnected" ||
      (!writable && !input.canConfigureEnvironment(connection.environmentId))
    ) {
      missed.add(connection.environmentId);
    }
    if (result === "updated" || result === "disconnected") return result;
    if (!enabled || !clerkToken || !input.canConfigureEnvironment(connection.environmentId)) {
      return result;
    }

    yield* input.linkEnvironment(connection.environmentId, {
      clerkToken,
      liveActivitiesEnabled: enabled,
    });
    return "updated" as const;
  });

  const updateRelayPreference = Effect.fn("updateRelayPreference")(function* (enabled: boolean) {
    yield* updateAgentAwarenessRegistrationPreferences({
      liveActivitiesEnabled: enabled,
    });

    const clerkToken = input.clerkToken;
    if (!clerkToken) return false;

    const results = yield* Effect.forEach(
      input.connections,
      (connection) =>
        updateEnvironmentPreference(connection, enabled, clerkToken).pipe(
          Effect.result,
          Effect.map((result) => ({ connection, result })),
        ),
      { concurrency: "unbounded" },
    );
    const failure = results.find(({ result }) => Result.isFailure(result));
    if (failure && Result.isFailure(failure.result)) {
      const updatedEnvironments = results.flatMap(({ connection, result }) => {
        const changed = Result.isSuccess(result)
          ? result.success === "updated"
          : result.failure.relayLinkCommitted === true;
        return changed ? [connection.environmentLabel] : [];
      });
      if (updatedEnvironments.length === 0) return yield* failure.result.failure;
      return yield* new LiveActivityEnvironmentUpdateError({
        updatedEnvironments,
        cause: failure.result.failure,
      });
    }
    return results.some(
      ({ result }) => Result.isSuccess(result) && result.success === "unsupported",
    );
  });

  const unsupported = yield* updateRelayPreference(input.enabled).pipe(
    // Saved here so a device that cannot keep the setting restores its registration too.
    Effect.tap(() => input.saveLocalPreference(input.enabled)),
    Effect.onError(() =>
      updateAgentAwarenessRegistrationPreferences({
        liveActivitiesEnabled: input.previousEnabled,
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not restore Live Activity device preference.", cause),
        ),
      ),
    ),
  );
  const { enabled, canUpdateEnvironment, updateEnvironment } = input;
  appAtomRegistry.set(
    pending,
    account && missed.size && account === currentAgentAwarenessUserId()
      ? { account, missed, enabled, canUpdateEnvironment, updateEnvironment }
      : null,
  );
  return unsupported;
}, preferenceWrites.withPermit);
