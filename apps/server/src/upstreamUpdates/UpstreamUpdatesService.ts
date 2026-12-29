import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DEFAULT_UPSTREAM_UPDATE_AUTO_CHECK_HOURS } from "@t3tools/contracts/settings";
import { ServerSettingsService } from "../serverSettings.ts";
import { makeUpstreamStatusCache, type UpstreamStatusCache } from "./UpstreamStatusCache.ts";
import { makeLiveUpstreamUpdates, type UpstreamUpdates } from "./UpstreamUpdates.ts";

/** One per server: the status cache and the automatic check must outlive any single client connection. */
export class UpstreamUpdatesService extends Context.Service<
  UpstreamUpdatesService,
  {
    readonly check: UpstreamStatusCache["check"];
    readonly cached: UpstreamStatusCache["cached"];
    readonly rollbackPoints: UpstreamUpdates["rollbackPoints"];
  }
>()("t3/upstreamUpdates/UpstreamUpdatesService") {}

export const layer = Layer.effect(
  UpstreamUpdatesService,
  Effect.gen(function* () {
    const updates = yield* makeLiveUpstreamUpdates();
    const serverSettings = yield* ServerSettingsService;
    const cache = yield* makeUpstreamStatusCache({
      check: updates.check,
      autoCheckHours: serverSettings.getSettings.pipe(
        Effect.map((settings) => settings.upstreamUpdateAutoCheckHours),
        Effect.orElseSucceed(() => DEFAULT_UPSTREAM_UPDATE_AUTO_CHECK_HOURS),
      ),
    });
    yield* cache.start();
    return {
      check: cache.check,
      cached: cache.cached,
      rollbackPoints: updates.rollbackPoints,
    };
  }),
);
