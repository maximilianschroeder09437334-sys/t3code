import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import { BearerConnectionProfile, type ConnectionCatalogEntry } from "./catalog.ts";
import * as Connectivity from "./connectivity.ts";
import * as ConnectionDriver from "./driver.ts";
import {
  BearerConnectionTarget,
  ConnectionTransientError,
  type NetworkStatus,
  RelayConnectionTarget,
} from "./model.ts";
import { presentConnectionState } from "./presentation.ts";
import { connectionRouteId } from "./routes.ts";
import * as EnvironmentSupervisor from "./supervisor.ts";
import * as ConnectionWakeups from "./wakeups.ts";

const environmentId = EnvironmentId.make("environment-1");
const RELAY = new RelayConnectionTarget({ environmentId, label: "Host" });
const LEARNED = new BearerConnectionTarget({
  environmentId,
  label: "Host",
  connectionId: "learned:environment-1:https://old.example.test",
});
const RELAY_ENTRY: ConnectionCatalogEntry = {
  target: RELAY,
  profile: Option.none(),
  enabled: true,
};
const LEARNED_THEN_RELAY_ENTRY: ConnectionCatalogEntry = {
  target: LEARNED,
  profile: Option.some(
    new BearerConnectionProfile({
      connectionId: LEARNED.connectionId,
      environmentId,
      label: "Host",
      httpBaseUrl: "https://old.example.test/",
      wsBaseUrl: "wss://old.example.test/",
      learned: true,
      authorization: "t3-connect",
    }),
  ),
  alternateRoutes: [{ target: RELAY, profile: Option.none() }],
  enabled: true,
};

it.effect("a resume does not adopt a route withdrawn while its replacement connected", () =>
  Effect.gen(function* () {
    const wakeups = yield* Queue.unbounded<ConnectionWakeups.ConnectionWakeup>();
    const probed = yield* Deferred.make<void>();
    const replacementDialing = yield* Deferred.make<void>();
    const finishReplacement = yield* Deferred.make<void>();
    let dials = 0;

    const dependencies = Layer.mergeAll(
      Layer.succeed(
        Connectivity.Connectivity,
        Connectivity.Connectivity.of({ status: Effect.succeed("online"), changes: Stream.never }),
      ),
      Layer.succeed(
        ConnectionWakeups.ConnectionWakeups,
        ConnectionWakeups.ConnectionWakeups.of({ changes: Stream.fromQueue(wakeups) }),
      ),
      Layer.succeed(
        ConnectionDriver.ConnectionDriver,
        ConnectionDriver.ConnectionDriver.of({
          connect: () =>
            Effect.gen(function* () {
              dials += 1;
              const dial = dials;
              // The relay stops answering, so the resume's replacement falls back to the other route.
              const target = dial === 2 ? LEARNED : RELAY;
              if (dial === 2) {
                yield* Deferred.succeed(replacementDialing, undefined);
                yield* Deferred.await(finishReplacement);
              }
              return {
                prepared: {
                  environmentId,
                  label: "Host",
                  httpBaseUrl: "https://host.example.test",
                  socketUrl: "wss://host.example.test/ws",
                  httpAuthorization: null,
                  target,
                },
                session: {
                  client: {} as WsRpcProtocolClient,
                  initialConfig: Effect.never,
                  subscribeServerConfig: () => Stream.never,
                  ready: Effect.void,
                  probe: Deferred.succeed(probed, undefined).pipe(Effect.andThen(Effect.never)),
                  inboundFrames: Effect.succeed(0),
                  awaitingReply: Effect.succeed(false),
                  closed: Effect.never,
                },
                refusedRouteIds: [],
              };
            }),
          preflight: () => Effect.succeed("silent"),
          checkHost: () => Effect.succeed("unchecked"),
        }),
      ),
    );

    const supervisor = yield* EnvironmentSupervisor.make(LEARNED_THEN_RELAY_ENTRY, {
      initiallyDesired: true,
      initialPreferredRouteId: Option.some(connectionRouteId(RELAY)),
    }).pipe(Effect.provide(dependencies));
    const connected = (generation: number) =>
      SubscriptionRef.changes(supervisor.state).pipe(
        Stream.filter((state) => state.phase === "connected" && state.generation === generation),
        Stream.runHead,
      );

    yield* connected(1);
    yield* Queue.offer(wakeups, "application-active-probe");
    yield* Deferred.await(probed);
    yield* TestClock.adjust("150 millis");
    yield* Deferred.await(replacementDialing);

    yield* supervisor.updateEntry!(RELAY_ENTRY);
    yield* Deferred.succeed(finishReplacement, undefined);
    yield* connected(2);

    const active = Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared));
    expect(connectionRouteId(active.target)).toBe(connectionRouteId(RELAY));
  }),
);

// A phone client, or a web client without `app`, whose host can refuse connects.
const makeOfflineClient = Effect.fnUntraced(function* (options: {
  readonly app: "active" | "background" | undefined;
  readonly network: NetworkStatus;
  readonly refusedDials?: number;
  /** The answer of a server that refuses. Without it nothing answers. */
  readonly httpStatus?: number | undefined;
  /** How long the given dial takes. At once when absent. */
  readonly dialMillis?: (dial: number) => number;
}) {
  const wakeups = yield* Queue.unbounded<ConnectionWakeups.ConnectionWakeup>();
  const networks = yield* Queue.unbounded<NetworkStatus>();
  const lost = yield* Deferred.make<never, ConnectionTransientError>();
  const listeners = new Set<(state: string) => void>();
  let app: string | undefined = options.app;
  const client = {
    dials: 0,
    wake: (reason: ConnectionWakeups.ConnectionWakeup) => Queue.offer(wakeups, reason),
    reportNetwork: (network: NetworkStatus) => Queue.offer(networks, network),
    /** Ends the first session, as the system does to a closed app's socket. */
    loseSession: Deferred.fail(
      lost,
      new ConnectionTransientError({ reason: "transport", detail: "The socket closed." }),
    ),
    setApp: (next: "active" | "background") =>
      Effect.sync(() => {
        app = next;
        for (const listener of listeners) listener(next);
      }),
  };
  const dependencies = Layer.mergeAll(
    Layer.succeed(
      Connectivity.Connectivity,
      Connectivity.Connectivity.of({
        status: Effect.succeed(options.network),
        changes: Stream.fromQueue(networks),
      }),
    ),
    Layer.succeed(
      ConnectionWakeups.ConnectionWakeups,
      ConnectionWakeups.ConnectionWakeups.of({
        changes: Stream.fromQueue(wakeups),
        ...(options.app === undefined
          ? {}
          : {
              appState: {
                current: () => app,
                onChange: (listener: (state: string) => void) => {
                  listeners.add(listener);
                  return () => void listeners.delete(listener);
                },
              },
            }),
      }),
    ),
    Layer.succeed(
      ConnectionDriver.ConnectionDriver,
      ConnectionDriver.ConnectionDriver.of({
        connect: (_entry, reportProgress) =>
          Effect.gen(function* () {
            client.dials += 1;
            yield* reportProgress({ stage: "preparing" });
            const dial = client.dials;
            const millis = options.dialMillis?.(dial) ?? 0;
            if (millis > 0) yield* Effect.sleep(millis);
            if (dial <= (options.refusedDials ?? 0)) {
              return yield* new ConnectionTransientError({
                reason: "network",
                detail: "The network is unreachable.",
                ...(options.httpStatus === undefined ? {} : { httpStatus: options.httpStatus }),
              });
            }
            return {
              prepared: {
                environmentId,
                label: "Host",
                httpBaseUrl: "https://host.example.test",
                socketUrl: "wss://host.example.test/ws",
                httpAuthorization: null,
                target: RELAY,
              },
              session: {
                client: {} as WsRpcProtocolClient,
                initialConfig: Effect.never,
                subscribeServerConfig: () => Stream.never,
                ready: Effect.void,
                probe: Effect.void,
                inboundFrames: Effect.succeed(0),
                awaitingReply: Effect.succeed(false),
                closed: dial === 1 ? Deferred.await(lost) : Effect.never,
              },
              refusedRouteIds: [],
            };
          }),
        preflight: () => Effect.succeed("silent"),
        checkHost: () => Effect.succeed("unchecked"),
      }),
    ),
  );
  const supervisor = yield* EnvironmentSupervisor.make(RELAY_ENTRY, {
    initiallyDesired: true,
  }).pipe(Effect.provide(dependencies));
  const phase = SubscriptionRef.get(supervisor.state).pipe(Effect.map((state) => state.phase));
  yield* TestClock.adjust("1 millis");
  const shown = SubscriptionRef.get(supervisor.state).pipe(
    Effect.map((state) => presentConnectionState(state).phase),
  );
  return Object.assign(client, { phase, shown, retryNow: supervisor.retryNow });
});

it.effect.each([
  { client: "a phone", app: "active", limit: 5_000 },
  { client: "a desktop", app: undefined, limit: 15_000 },
] as const)("after a long pause $client gives a hanging try $limit ms", ({ app, limit }) =>
  Effect.gen(function* () {
    const host = yield* makeOfflineClient({
      app,
      network: "online",
      refusedDials: 4,
      dialMillis: (dial) => (dial === 5 ? 60_000 : 0),
    });
    // Three refused tries follow, which use up the short ones only on a desktop.
    yield* host.wake("application-active-long");
    for (let waited = 0; host.dials < 5 && waited < 10_000; waited += 10) {
      yield* TestClock.adjust("10 millis");
    }
    expect(host.dials).toBe(5);
    let hung = 0;
    while ((yield* host.phase) === "connecting" && hung < 60_000) {
      yield* TestClock.adjust("10 millis");
      hung += 10;
    }
    expect(hung).toBeGreaterThan(limit - 20);
    expect(hung).toBeLessThanOrEqual(limit);
  }),
);

it.effect("under an offline report only a try the user asked for shows", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({
      app: "active",
      network: "offline",
      refusedDials: Number.POSITIVE_INFINITY,
      dialMillis: () => 400,
    });
    yield* TestClock.adjust("1500 millis");
    for (let waited = 0; (yield* client.phase) !== "connecting" && waited < 5_000; waited += 10) {
      yield* TestClock.adjust("10 millis");
    }
    expect(yield* client.phase).toBe("connecting");
    expect(yield* client.shown).toBe("offline");
    yield* TestClock.adjust("400 millis");
    expect(yield* client.phase).toBe("backoff");
    yield* client.retryNow;
    yield* TestClock.adjust("1 millis");
    expect(yield* client.shown).toBe("connecting");
  }),
);

it.effect("a closed phone app waits out an offline report without a timer", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({ app: "background", network: "offline" });
    yield* TestClock.adjust("10 minutes");
    expect(client.dials).toBe(0);
    expect(yield* client.phase).toBe("offline");
  }),
);

it.effect("opening the phone app connects at once although it still reports offline", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({ app: "background", network: "offline" });
    yield* client.setApp("active");
    yield* client.wake("application-active-long");
    yield* TestClock.adjust("1 millis");
    expect(yield* client.phase).toBe("connected");
  }),
);

it.effect("opening the phone app ends an offline wait even if its wakeup gets lost", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({ app: "background", network: "offline" });
    yield* client.setApp("active");
    yield* TestClock.adjust("250 millis");
    expect(yield* client.phase).toBe("connected");
  }),
);

it.effect("opening the phone app starts a single attempt", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({
      app: "background",
      network: "offline",
      dialMillis: () => 600,
    });
    yield* client.setApp("active");
    yield* TestClock.adjust("20 millis");
    yield* client.wake("application-active-long");
    yield* TestClock.adjust("100 millis");
    yield* client.reportNetwork("online");
    yield* TestClock.adjust("501 millis");
    expect(client.dials).toBe(1);
    expect(yield* client.phase).toBe("connected");
  }),
);

it.effect("an offline report during an attempt leaves it running in an open phone app", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({
      app: "active",
      network: "online",
      dialMillis: () => 800,
    });
    yield* TestClock.adjust("200 millis");
    yield* client.reportNetwork("offline");
    yield* TestClock.adjust("600 millis");
    expect(client.dials).toBe(1);
    expect(yield* client.phase).toBe("connected");
  }),
);

it.effect("the returning network restarts an attempt that hangs since the offline time", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({
      app: "active",
      network: "offline",
      dialMillis: (dial) => (dial === 1 ? 60_000 : 0),
    });
    yield* TestClock.adjust("4 seconds");
    expect(client.dials).toBe(1);
    yield* client.reportNetwork("online");
    yield* TestClock.adjust("1 millis");
    expect(client.dials).toBe(2);
    expect(yield* client.phase).toBe("connected");
  }),
);

it.effect("an open phone app in airplane mode tries rarely after the first minute", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({
      app: "active",
      network: "offline",
      refusedDials: Number.POSITIVE_INFINITY,
    });
    yield* TestClock.adjust("1 minute");
    const dials = client.dials;
    yield* TestClock.adjust("1 hour");
    expect(client.dials - dials).toBeGreaterThan(100);
    expect(client.dials - dials).toBeLessThanOrEqual(241);
  }),
);

it.effect("an open phone app keeps trying while the offline report stays", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({
      app: "background",
      network: "offline",
      refusedDials: 3,
    });
    yield* client.setApp("active");
    yield* client.wake("application-active-long");
    yield* TestClock.adjust("1 millis");
    expect(client.dials).toBe(1);
    // The quick delays of an opened app: at most 0.5, 1, and 1 seconds.
    yield* TestClock.adjust("2500 millis");
    expect(client.dials).toBe(4);
    expect(yield* client.phase).toBe("connected");
  }),
);

/** Waits for the next try and returns how long that took, at most a minute. */
const nextPause = Effect.fnUntraced(function* (client: { readonly dials: number }) {
  const dials = client.dials;
  let waited = 0;
  for (; client.dials === dials && waited < 60_000; waited += 10)
    yield* TestClock.adjust("10 millis");
  return waited;
});

it.effect.each([
  { client: "an open phone app", app: "active", httpStatus: undefined, quickTries: 15 },
  {
    client: "an open phone app a server turns away",
    app: "active",
    httpStatus: 503,
    quickTries: 2,
  },
  { client: "a desktop", app: undefined, httpStatus: undefined, quickTries: 2 },
] as const)("$client waits at most a second for $quickTries tries", (options) =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({
      app: options.app,
      network: "online",
      refusedDials: Number.POSITIVE_INFINITY,
      httpStatus: options.httpStatus,
    });
    // The second opening shows that the quick tries start again.
    for (let opening = 0; opening < 2; opening += 1) {
      yield* client.wake("application-active-long");
      yield* TestClock.adjust("1 millis");
      for (let pause = 1; pause <= options.quickTries; pause += 1) {
        expect(yield* nextPause(client)).toBeLessThanOrEqual(1_010);
      }
      for (let pause = 0; pause < 20; pause += 1) {
        const waited = yield* nextPause(client);
        // The third pause of the old pace is one to two seconds, every later one two to four.
        const isThird = options.quickTries === 2 && pause === 0;
        expect(waited).toBeGreaterThanOrEqual(isThird ? 990 : 1_990);
        expect(waited).toBeLessThanOrEqual(isThird ? 2_010 : 4_010);
      }
    }
  }),
);

it.effect("a freshly started phone app without a wakeup never waits for minutes", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({
      app: "active",
      network: "online",
      refusedDials: Number.POSITIVE_INFINITY,
    });
    expect(client.dials).toBe(1);
    for (let pause = 1; pause <= 35; pause += 1) {
      expect(yield* nextPause(client)).toBeLessThanOrEqual(pause <= 15 ? 1_010 : 4_010);
    }
  }),
);

it.effect("an open phone app under an offline report spares a server that turns it away", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({
      app: "active",
      network: "offline",
      refusedDials: Number.POSITIVE_INFINITY,
      httpStatus: 503,
    });
    if (client.dials === 0) yield* nextPause(client);
    expect(client.dials).toBe(1);
    // Eight tries at the usual quick pace: half to all of 0.5, 1, 2, and then 4 seconds.
    for (const ceiling of [500, 1_000, 2_000, 4_000, 4_000, 4_000, 4_000, 4_000]) {
      const waited = yield* nextPause(client);
      expect(waited).toBeGreaterThanOrEqual(ceiling / 2 - 10);
      expect(waited).toBeLessThanOrEqual(ceiling + 10);
    }
    const ninth = yield* nextPause(client);
    expect(ninth).toBeGreaterThanOrEqual(29_990);
    expect(ninth).toBeLessThanOrEqual(30_010);
  }),
);

it.effect("an offline report while the phone app is open delays the next try by a second", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({ app: "active", network: "offline" });
    yield* TestClock.adjust("900 millis");
    expect(client.dials).toBe(0);
    yield* TestClock.adjust("200 millis");
    expect(yield* client.phase).toBe("connected");
  }),
);

it.effect("closing the phone app ends its tries against an offline report", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({
      app: "active",
      network: "offline",
      refusedDials: Number.POSITIVE_INFINITY,
    });
    yield* TestClock.adjust("10 seconds");
    yield* client.setApp("background");
    yield* TestClock.adjust("20 seconds");
    const dials = client.dials;
    expect(dials).toBeGreaterThan(1);
    yield* TestClock.adjust("10 minutes");
    expect(client.dials).toBe(dials);
    expect(yield* client.phase).toBe("offline");
  }),
);

it.effect("web and desktop still wait for the network to come back", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({ app: undefined, network: "offline" });
    yield* client.wake("application-active");
    yield* TestClock.adjust("10 minutes");
    expect(client.dials).toBe(0);
    yield* client.reportNetwork("online");
    yield* TestClock.adjust("1 millis");
    expect(yield* client.phase).toBe("connected");
  }),
);

it.effect("opening a phone app that rested connects even if its wakeup gets lost", () =>
  Effect.gen(function* () {
    const client = yield* makeOfflineClient({ app: "active", network: "online" });
    expect(yield* client.phase).toBe("connected");
    yield* client.setApp("background");
    yield* TestClock.adjust("31 seconds");
    yield* client.loseSession;
    yield* TestClock.adjust("5 minutes");
    expect(client.dials).toBe(1);
    yield* client.setApp("active");
    yield* TestClock.adjust("250 millis");
    expect(client.dials).toBe(2);
    expect(yield* client.phase).toBe("connected");
  }),
);
