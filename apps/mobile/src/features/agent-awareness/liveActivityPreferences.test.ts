import { beforeEach, vi } from "vite-plus/test";
import { describe, expect, it } from "@effect/vitest";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ManagedRelay } from "@t3tools/client-runtime/relay";

import type { SavedRemoteConnection } from "../../lib/connection";
import {
  MobilePreferencesSaveError,
  MobilePreferencesStore,
} from "../../persistence/mobile-preferences";
import { MobileStorage } from "../../persistence/mobile-storage";
import { CloudEnvironmentLinkError } from "../cloud/linkEnvironment";
import {
  retryLiveActivityPreferences,
  setLiveActivityUpdatesEnabled,
} from "./liveActivityPreferences";
import {
  currentAgentAwarenessUserId,
  updateAgentAwarenessRegistrationPreferences,
} from "./remoteRegistration";

vi.mock("expo-secure-store", () => ({
  deleteItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
}));

vi.mock("expo-constants", () => ({
  default: { expoConfig: {} },
}));

vi.mock("expo-device", () => ({}));

vi.mock("./remoteRegistration", () => ({
  currentAgentAwarenessUserId: vi.fn(() => "account"),
  updateAgentAwarenessRegistrationPreferences: vi.fn(() => Effect.void),
}));

const updateEnvironment = vi.fn<
  (
    id: EnvironmentId,
    enabled: boolean,
  ) => Effect.Effect<
    "updated" | "unlinked" | "unsupported" | "disconnected",
    CloudEnvironmentLinkError
  >
>(() => Effect.succeed("updated"));

const linkEnvironment = vi.fn<
  (
    id: EnvironmentId,
    input: { readonly clerkToken: string; readonly liveActivitiesEnabled: boolean },
  ) => Effect.Effect<void, CloudEnvironmentLinkError>
>(() => Effect.void);

const saveLocalPreference = vi.fn<
  (enabled: boolean) => Effect.Effect<void, MobilePreferencesSaveError>
>(() => Effect.void);

const connection: SavedRemoteConnection = {
  environmentId: "env-1" as EnvironmentId,
  environmentLabel: "Desktop",
  pairingUrl: "https://desktop.example.test/",
  displayUrl: "https://desktop.example.test/",
  httpBaseUrl: "https://desktop.example.test/",
  wsBaseUrl: "wss://desktop.example.test/ws",
  bearerToken: "local-bearer",
};

const withRelayClient = Effect.provide(
  Layer.mergeAll(
    Layer.succeed(ManagedRelay.ManagedRelayClient, null as never),
    Layer.succeed(MobileStorage, null as never),
    Layer.succeed(MobilePreferencesStore, null as never),
  ),
);

describe("liveActivityPreferences", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.effect("drops an offline iOS update on account change before write access returns", () =>
    Effect.gen(function* () {
      let writable = false;
      yield* setLiveActivityUpdatesEnabled({
        updateEnvironment,
        linkEnvironment,
        saveLocalPreference,
        enabled: true,
        previousEnabled: false,
        clerkToken: "fixture",
        connections: [connection],
        canConfigureEnvironment: () => false,
        canUpdateEnvironment: () => writable,
      });
      writable = true;
      vi.mocked(currentAgentAwarenessUserId).mockReturnValueOnce("different");
      yield* retryLiveActivityPreferences([connection.environmentId]);
      yield* retryLiveActivityPreferences([connection.environmentId]);
      expect(updateEnvironment).not.toHaveBeenCalled();
    }).pipe(withRelayClient),
  );

  it.effect("sends the latest saved card setting once to a returning server", () =>
    Effect.gen(function* () {
      const other = { ...connection, environmentId: "env-2" as EnvironmentId };
      let online = false;
      const toggle = (enabled: boolean) =>
        setLiveActivityUpdatesEnabled({
          updateEnvironment,
          linkEnvironment,
          saveLocalPreference,
          enabled,
          previousEnabled: !enabled,
          clerkToken: "fixture",
          connections: [connection, other],
          canConfigureEnvironment: () => false,
          canUpdateEnvironment: (id) => id === other.environmentId || online,
        });
      yield* toggle(false);
      yield* toggle(true);
      yield* retryLiveActivityPreferences([connection.environmentId]);
      expect(updateEnvironment).toHaveBeenCalledTimes(2);
      online = true;
      const connected = [connection.environmentId, other.environmentId];
      yield* retryLiveActivityPreferences(connected);
      yield* retryLiveActivityPreferences(connected);
      expect(updateEnvironment.mock.calls).toEqual([
        [other.environmentId, false],
        [other.environmentId, true],
        [connection.environmentId, true],
      ]);
      expect(linkEnvironment).not.toHaveBeenCalled();
    }).pipe(withRelayClient),
  );

  it.effect("retries a disconnected link only while writable and until it succeeds", () =>
    Effect.gen(function* () {
      let writable = true;
      updateEnvironment.mockReturnValueOnce(Effect.succeed("disconnected"));
      yield* setLiveActivityUpdatesEnabled({
        updateEnvironment,
        linkEnvironment,
        saveLocalPreference,
        enabled: true,
        previousEnabled: false,
        clerkToken: "fixture",
        connections: [connection],
        canConfigureEnvironment: () => true,
        canUpdateEnvironment: () => writable,
      });
      writable = false;
      yield* retryLiveActivityPreferences([connection.environmentId]);
      expect(updateEnvironment).toHaveBeenCalledTimes(1);
      writable = true;
      updateEnvironment.mockReturnValueOnce(Effect.succeed("disconnected"));
      yield* retryLiveActivityPreferences([connection.environmentId]);
      yield* retryLiveActivityPreferences([connection.environmentId]);
      yield* retryLiveActivityPreferences([connection.environmentId]);
      expect(updateEnvironment).toHaveBeenCalledTimes(3);
      expect(updateEnvironment).toHaveBeenLastCalledWith(connection.environmentId, true);
      expect(linkEnvironment).not.toHaveBeenCalled();
    }).pipe(withRelayClient),
  );

  it.effect("restores only the device preference when an environment update fails", () => {
    const otherConnection = { ...connection, environmentId: "env-2" as EnvironmentId };
    updateEnvironment.mockImplementationOnce(() =>
      Effect.fail(new CloudEnvironmentLinkError({ message: "environment update failed" })),
    );

    return Effect.gen(function* () {
      const exit = yield* Effect.exit(
        setLiveActivityUpdatesEnabled({
          updateEnvironment,
          linkEnvironment,
          saveLocalPreference,
          enabled: false,
          previousEnabled: true,
          clerkToken: "clerk-token",
          connections: [connection, otherConnection],
          canConfigureEnvironment: () => false,
          canUpdateEnvironment: () => true,
        }),
      );

      expect(Exit.findErrorOption(exit)).toEqual(
        Option.some(
          expect.objectContaining({ updatedEnvironments: [otherConnection.environmentLabel] }),
        ),
      );
      expect(updateAgentAwarenessRegistrationPreferences).toHaveBeenNthCalledWith(1, {
        liveActivitiesEnabled: false,
      });
      expect(updateAgentAwarenessRegistrationPreferences).toHaveBeenNthCalledWith(2, {
        liveActivitiesEnabled: true,
      });
      expect(updateEnvironment).toHaveBeenCalledTimes(2);
      expect(updateEnvironment).toHaveBeenCalledWith(connection.environmentId, false);
      expect(updateEnvironment).toHaveBeenCalledWith(otherConnection.environmentId, false);
      expect(linkEnvironment).not.toHaveBeenCalled();
    }).pipe(withRelayClient);
  });

  it.effect("only creates missing links when the session can configure Connect", () => {
    updateEnvironment.mockReturnValueOnce(Effect.succeed("unlinked" as const));
    const readOnlyConnection: SavedRemoteConnection = {
      ...connection,
      environmentId: "read-only" as EnvironmentId,
    };
    // Current mobile pairings authenticate with DPoP and carry no bearer token.
    const dpopConnection: SavedRemoteConnection = {
      ...connection,
      bearerToken: null,
      authenticationMethod: "dpop",
    };

    return Effect.gen(function* () {
      yield* setLiveActivityUpdatesEnabled({
        updateEnvironment,
        linkEnvironment,
        saveLocalPreference,
        enabled: true,
        previousEnabled: false,
        clerkToken: "clerk-token",
        connections: [readOnlyConnection, dpopConnection],
        canUpdateEnvironment: (environmentId) => environmentId === connection.environmentId,
        canConfigureEnvironment: (environmentId) => environmentId === connection.environmentId,
      });

      expect(updateAgentAwarenessRegistrationPreferences).toHaveBeenCalledWith({
        liveActivitiesEnabled: true,
      });
      expect(linkEnvironment).toHaveBeenCalledExactlyOnceWith(connection.environmentId, {
        clerkToken: "clerk-token",
        liveActivitiesEnabled: true,
      });
    }).pipe(withRelayClient);
  });
});
