import { useEffect, useEffectEvent } from "react";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { part, plural, useGT, useMessages } from "gt-react";
import { TicketIcon } from "lucide-react";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  isStaleReading,
  type LimitPoolWindow,
  normalRemainingPercent,
  resetMarkersFor,
  poolWindowResetCredits,
  showsPoolWindow,
} from "@t3tools/shared/usageLimits";
import { formatDuration, formatLimitPercent } from "@t3tools/shared/usageLimitsCopy";
import { environmentPresentations } from "../../state/presentation";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { ResetMarker, useAccountResetPlan } from "../usage/UsageLimits";

const TONES = {
  sidebar: {
    link: "px-1 py-2 hover:bg-sidebar-row-hover",
    label: "text-sidebar-muted-foreground",
    track: "bg-sidebar-row-hover",
    fill: "bg-sidebar-foreground",
  },
  // Home: the same bars on the page background, as a compact card.
  page: {
    link: "rounded-lg border border-border/70 px-3 py-2.5 hover:bg-muted/40",
    label: "text-muted-foreground",
    track: "bg-muted",
    fill: "bg-foreground",
  },
} as const;

function UsageRow({
  driver,
  window,
  stale,
  now,
  classes,
}: {
  readonly driver: string;
  readonly window: LimitPoolWindow;
  readonly stale: boolean;
  readonly now: number;
  readonly classes: (typeof TONES)[keyof typeof TONES];
}) {
  const gt = useGT();
  const m = useMessages();
  const reset = window.resets[0]?.at;
  const credits = poolWindowResetCredits(window, now);
  const single = window.members.length === 1 ? window.members[0]! : null;
  const pace = single ? normalRemainingPercent(single.window, now) : null;
  // The same plan and credits the Usage page reads, so the marker and count match there.
  const plan = useAccountResetPlan(
    single?.account.redeem?.environmentId,
    single?.account.key ?? "",
  );
  const marker = single
    ? resetMarkersFor(single.window, plan, single.account.limits.resetCredits, now)
    : null;
  const driverName = driver === "codex" ? "Codex" : driver === "claudeAgent" ? "Claude" : driver;
  // "Weekly · Fable" reads "Fable Weekly".
  const [base, scope] = window.label.split(" · ", 2);
  const label = `${driverName} ${scope ? `${scope} ${base}` : window.label}`;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", marker?.both ? "pb-11" : marker && "pb-6")}>
      {/* A label too long to share the line keeps its full text; the reset and percent drop below. */}
      <div className="flex flex-wrap justify-between gap-x-2 text-xs">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={classes.label}>{label}</span>
          {credits > 0 ? (
            <span
              role="img"
              aria-label={gt`${plural(
                { count: credits },
                {
                  one: part`${{ count: credits }} reset credit banked`,
                  other: part`${{ count: credits }} reset credits banked`,
                },
              )}`}
              className="inline-flex shrink-0 items-center gap-0.5 font-semibold"
            >
              <TicketIcon className="size-3" aria-hidden />
              {credits}
            </span>
          ) : null}
        </span>
        <span className="ml-auto shrink-0 tabular-nums">
          {reset === undefined ? "" : `${formatDuration(reset - now)} / `}
          {formatLimitPercent(window.remainingPercent, m)}
          {stale ? " stale" : ""}
        </span>
      </div>
      <div className="relative h-1.5">
        <div className={`absolute inset-0 overflow-hidden rounded-full ${classes.track}`}>
          <div
            className={`h-full rounded-full ${classes.fill}`}
            style={{ width: `${window.remainingPercent ?? 0}%` }}
          />
          {pace === null ? null : (
            <div
              className={cn(
                "absolute inset-y-0 w-0.5",
                marker?.announced ? "bg-normal-reset" : "bg-primary",
              )}
              style={{ left: `${Math.max(0, Math.min(99, pace))}%` }}
            />
          )}
        </div>
        {marker ? <ResetMarker marker={marker} below /> : null}
      </div>
    </div>
  );
}

export function SidebarUsage({ tone = "sidebar" }: { readonly tone?: keyof typeof TONES }) {
  const gt = useGT();
  const classes = TONES[tone];
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const now = Date.parse(`${useNowMinute()}Z`);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const autoRefresh = useEffectEvent(() => {
    if (document.visibilityState !== "visible") return;
    for (const [environmentId, presentation] of presentations) {
      if (presentation.connection.phase !== "connected") continue;
      void refreshUsageLimits(
        environmentId,
        () => refreshProviders({ environmentId, input: {} }),
        true,
      ).catch(() => undefined);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes cached provider limits while the sidebar is visible
  useEffect(() => {
    if (now && presentations.size) autoRefresh();
  }, [now, presentations]);
  const accounts = collectLimitAccounts(presentations);
  const rows = collectLimitPools(accounts, now).flatMap((pool) =>
    displayLimitWindows(pool)
      .filter((window) => showsPoolWindow(window, now))
      .map((window) => ({ driver: pool.driver, window })),
  );
  if (rows.length === 0) return null;
  return (
    <div className="shrink-0" data-testid="sidebar-usage-overlay">
      <Link
        to="/usage"
        aria-label={gt`Usage limits: time until reset and percentage remaining. Open usage limits.`}
        className={`pointer-events-auto flex flex-col gap-2 ${classes.link}`}
      >
        {rows.map(({ driver, window }) => {
          const stale = window.members.some(
            ({ account, window: member }) =>
              isStaleReading(account.limits, member, now) ||
              !account.environments.some(
                ({ environmentId }) =>
                  presentations.get(environmentId)?.connection.phase === "connected",
              ),
          );
          return (
            <UsageRow
              key={`${driver}:${window.kind}:${window.id}`}
              driver={driver}
              window={window}
              stale={stale}
              now={now}
              classes={classes}
            />
          );
        })}
      </Link>
    </div>
  );
}
