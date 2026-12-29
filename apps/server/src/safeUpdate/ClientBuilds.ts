import * as DateTime from "effect/DateTime";
import type { AuthClientBuild, AuthClientSession } from "@t3tools/contracts/auth";
import {
  clientBuildFreshness,
  type ClientBuildFreshness,
} from "@t3tools/shared/clientBuildFreshness";
import type { ReadyApk } from "./SafeUpdateReadyApk.ts";

/** What an agent reads about one authorized client: the build it reported and whether it is behind. */
export interface ClientBuildReport {
  readonly sessionId: string;
  readonly label: string | null;
  readonly os: string | null;
  readonly connected: boolean;
  readonly lastConnectedAt: string | null;
  readonly build: AuthClientBuild | null;
  readonly freshness: ClientBuildFreshness;
}

export interface ClientBuildsReport {
  readonly serverVersion: string;
  /** The Android build this PC offers phones, if any. */
  readonly offer: {
    readonly buildId: string;
    readonly buildLabel: string | null;
    readonly versionName: string;
    readonly builtAt: string;
  } | null;
  readonly clients: ReadonlyArray<ClientBuildReport>;
}

/** The same comparison Settings shows, as plain data for agents (`t3_client_builds`). */
export function clientBuildsReport(input: {
  readonly sessions: ReadonlyArray<AuthClientSession>;
  readonly offer: ReadyApk | null;
  readonly serverVersion: string;
}): ClientBuildsReport {
  const { offer } = input;
  return {
    serverVersion: input.serverVersion,
    offer:
      offer === null
        ? null
        : {
            buildId: offer.buildId,
            buildLabel: offer.buildLabel ?? null,
            versionName: offer.versionName,
            builtAt: offer.builtAt,
          },
    clients: input.sessions.map((session) => ({
      sessionId: session.sessionId,
      label: session.client.label ?? null,
      os: session.client.os ?? null,
      connected: session.connected,
      lastConnectedAt:
        session.lastConnectedAt === null ? null : DateTime.formatIso(session.lastConnectedAt),
      build: session.build ?? null,
      freshness: clientBuildFreshness({
        os: session.client.os,
        build: session.build,
        offer,
        serverVersion: input.serverVersion,
      }),
    })),
  };
}
