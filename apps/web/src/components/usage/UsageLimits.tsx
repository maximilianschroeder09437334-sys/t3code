import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ProviderConsumeResetCreditOutcome,
  ProviderConsumeResetCreditInput,
  ServerProvider,
  ServerProviderResetCredits,
  ServerProviderUsageWindow,
  type ServerSettings,
  UsageProviderKind,
  type UsageResetPlan,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { resetCreditFailureText } from "@t3tools/client-runtime/state/usage";
import {
  collectLimitAccounts,
  formatResetMarkerLabel,
  hasActiveSessionLimit,
  showsLimitWindow,
  type LimitPace,
  paceOf,
  paceRemainingPercent,
  plannedPaceRemainingPercent,
  plannedResetAt,
  remainingPercent,
  usageLimitDisplayPercent,
  type ResetCreditChoice,
  resetCreditCountForWindow,
  resetPlanPatch,
} from "@t3tools/shared/usageLimits";
import { GaugeIcon, TicketIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import { Atom } from "effect/reactivity";
import { msg, T, useGT, useMessages, plural, part } from "gt-react";
import { Fragment, useLayoutEffect, useRef, useState } from "react";

<<<<<<< HEAD
import { useNowMinute } from "../../hooks/useNowMinute";
import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
=======
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
>>>>>>> 9399eccfe4076de1f74151ce0f837a3a05ff8f28
import { observeResize } from "../../lib/observeResize";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope, readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { ResetPlanner } from "./ResetPlanner";
import { UsageLimitsPooled } from "./UsageLimitsPooled";
import { formatResetsIn, resetCreditChoices } from "@t3tools/shared/usageLimitsCopy";
import { PROVIDER_PRESENTATION } from "./usageProviders";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const PACE: Record<LimitPace, { readonly label: string; readonly icon: typeof GaugeIcon }> = {
  ahead: {
    label: msg("Ahead of pace: spending faster than the window elapses"),
    icon: TrendingUpIcon,
  },
  on: { label: msg("On pace with the window"), icon: GaugeIcon },
  under: {
    label: msg("Under pace: headroom left for the rest of the window"),
    icon: TrendingDownIcon,
  },
};

export function barColor(driver: ServerProvider["driver"]): string {
  const presentation = Object.values(PROVIDER_PRESENTATION).find(
    (entry) => entry.driverKind === driver,
  );
  return presentation?.color ?? "var(--foreground)";
}

export function PaceIcon({ pace }: { readonly pace: LimitPace }) {
  const Icon = PACE[pace].icon;
  const m = useMessages();
  return (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={m(PACE[pace].label)}
          className="inline-flex text-muted-foreground"
        />
      }
      label={m(PACE[pace].label)}
    >
      <Icon className="size-3.5" aria-hidden />
    </SharedTooltipTrigger>
  );
}

/** Where a scheduled reset marks this window, or null when the plan does not reset this limit. */
export function resetMarkerFor(
  window: ServerProviderUsageWindow,
  plan: UsageResetPlan | undefined,
  credits: ServerProviderResetCredits | undefined,
  now: number,
): { readonly at: number; readonly percent: number; readonly label: string } | null {
  const at = plannedResetAt(window, plan, now, credits);
  if (at === null) return null;
  const percent = plannedPaceRemainingPercent(window, at, now);
  return percent === null ? null : { at, percent, label: formatResetMarkerLabel(at) };
}

/**
 * The red scheduled-reset marker: a line across the bar and a label. `below` puts the label under the
 * bar for compact rows. The parent must be `relative`.
 */
export function ResetMarker({
  percent,
  label,
  below = false,
}: {
  readonly percent: number;
  readonly label: string;
  readonly below?: boolean;
}) {
  const at = Math.max(0, Math.min(100, percent));
  const edge = at < 14 ? "start" : at > 86 ? "end" : "middle";
  return (
    <span
      aria-hidden
      data-testid="reset-marker"
      className="pointer-events-none absolute inset-y-0 z-10 w-0"
      style={{ left: `${at}%` }}
    >
      <span className="absolute -inset-y-1 -left-0.5 w-1 rounded-sm bg-error shadow-md ring-1 ring-background" />
      <span
        className={cn(
          "absolute rounded-md bg-error px-1.5 py-0.75 text-2xs leading-none font-semibold whitespace-nowrap text-white tabular-nums",
          below ? "top-[calc(100%+7px)]" : "bottom-[calc(100%+7px)]",
          edge === "start"
            ? "left-[-12px]"
            : edge === "end"
              ? "right-[-12px]"
              : "left-0 -translate-x-1/2",
        )}
      >
        {label}
      </span>
    </span>
  );
}

/** Whether any connected account has a 5-hour limit running; the Usage page shows 5-hour views only then. */
export function useFiveHourLimitActive(): boolean {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const now = Date.parse(`${useNowMinute()}Z`);
  return hasActiveSessionLimit(collectLimitAccounts(presentations), now);
}

const noSettingsAtom = Atom.make<ServerSettings | null>(null);

/** The shared reset plan for an account, read the same way by the Usage page, sidebar and composer. */
export function useAccountResetPlan(
  environmentId: EnvironmentId | null | undefined,
  accountKey: string,
): UsageResetPlan | undefined {
  const settings = useAtomValue(
    environmentId ? serverEnvironment.settingsValueAtom(environmentId) : noSettingsAtom,
  );
  return settings?.usageResetPlans?.[accountKey] as UsageResetPlan | undefined;
}

// The tick sits in a transparent gap cut from the bar, clamped so it stays inside at 0% and 100%.
// The gap is a clip-path slot rather than a mask: a mask composites its layer and re-antialiases
// the bar's rounded ends, and the polygon reaches 1px past the box so only the slot edges clip.
function paceMarkStyles(timeLeft: number | null) {
  if (timeLeft === null) return null;
  const at = `clamp(3px, ${timeLeft}%, calc(100% - 3px))`;
  const [left, right] = [`calc(${at} - 3px)`, `calc(${at} + 3px)`];
  const [near, far] = ["-1px", "calc(100% + 1px)"];
  return {
    tick: { left: at },
    gap: {
      clipPath: `polygon(${near} ${near}, ${left} ${near}, ${left} ${far}, ${right} ${far}, ${right} ${near}, ${far} ${near}, ${far} ${far}, ${near} ${far})`,
    },
    // For a track painted on an element that also draws focus rings, which a clip would cut.
    gappedTrack: {
      backgroundColor: "transparent",
      backgroundImage: `linear-gradient(to right, var(--color-muted) ${left}, transparent ${left}, transparent ${right}, var(--color-muted) ${right})`,
    },
  };
}

/**
 * Pace mark styles for the bar given the returned ref. Below 6px there is no room for the gap
 * and tick, so the bar draws neither, as the mobile bars do.
 */
export function usePaceMark(timeLeft: number | null) {
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const [roomy, setRoomy] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the bar DOM width before paint and remeasures through a ResizeObserver
  useLayoutEffect(() => {
    if (!bar) return;
    const measure = () => setRoomy(bar.getBoundingClientRect().width >= 6);
    measure();
    return observeResize(bar, measure);
  }, [bar]);
  return [setBar, roomy ? paceMarkStyles(timeLeft) : null] as const;
}

function WindowBar({
  color,
  window,
  now,
  marker,
}: {
  readonly color: string;
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
  readonly marker: ReturnType<typeof resetMarkerFor>;
}) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const timeLeft = paceRemainingPercent(window, now);
  const [barRef, paceMark] = usePaceMark(
    timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed),
  );
  const resetsIn = formatResetsIn(window, now, m);
  const resetsAt = window.resetsAt
    ? formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)
    : null;
  const label = window.label;
  const summary = showUsed
    ? timeLeft === null
      ? resetsIn
        ? gt`${{ label }}: ${{ used: displayed }}% used, ${{ resetsIn }}`
        : gt`${{ label }}: ${{ used: displayed }}% used`
      : resetsIn
        ? gt`${{ label }}: ${{ used: displayed }}% used, ${{ timeLeft }}% of the window left, ${{ resetsIn }}`
        : gt`${{ label }}: ${{ used: displayed }}% used, ${{ timeLeft }}% of the window left`
    : timeLeft === null
      ? resetsIn
        ? gt`${{ label }}: ${{ remaining }}% left, ${{ resetsIn }}`
        : gt`${{ label }}: ${{ remaining }}% left`
      : resetsIn
        ? gt`${{ label }}: ${{ remaining }}% left, ${{ timeLeft }}% of the window left, ${{ resetsIn }}`
        : gt`${{ label }}: ${{ remaining }}% left, ${{ timeLeft }}% of the window left`;

  return (
    <SharedTooltipTrigger
      render={
        <div
          ref={barRef}
          role="img"
          aria-label={summary}
          tabIndex={0}
          className="relative h-6 cursor-default rounded-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        />
      }
      label={
        <>
          <div className="flex flex-col gap-0.5">
            <span className="text-foreground">
              {showUsed
                ? timeLeft !== null
                  ? gt`${{ used: displayed }}% used · ${{ timeLeft }}% of the window left`
                  : gt`${{ used: displayed }}% used`
                : timeLeft !== null
                  ? gt`${{ remaining }}% left · ${{ timeLeft }}% of the window left`
                  : gt`${{ remaining }}% left`}
            </span>
            {timeLeft !== null ? (
              <span className="text-muted-foreground">
                <T>The line is where even spending would be.</T>
              </span>
            ) : null}
            {resetsAt ? (
              <span className="text-muted-foreground">
                {resetsIn
                  ? gt`Resets ${{ resetsAt }} · ${{ resetsIn }}`
                  : gt`Resets ${{ resetsAt }}`}
              </span>
            ) : null}
          </div>
        </>
      }
    >
      {/* Clip both layers so the gap exposes even a translucent composer surface. */}
      <div className="absolute inset-0" style={paceMark?.gap}>
        <div className="absolute inset-x-0 inset-y-1.5 rounded-full bg-muted" />
        {displayed > 0 ? (
          <div
            className="absolute inset-y-1.5 left-0 rounded-full"
            style={{ width: `${displayed}%`, backgroundColor: color }}
          />
        ) : null}
      </div>
      {paceMark ? (
        <span
          aria-hidden
          className="absolute inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
          style={paceMark.tick}
        />
      ) : null}
      {marker ? <ResetMarker percent={marker.percent} label={marker.label} /> : null}
    </SharedTooltipTrigger>
  );
}

export function LimitWindows({
  driver,
  accentColor,
  windows,
  now,
  compact = false,
  credits,
  plan,
}: {
  readonly driver: ServerProvider["driver"];
  readonly accentColor?: string | undefined;
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  readonly now: number;
  readonly compact?: boolean;
  /** Banked reset credits and the shared reset plan: the same count and marker as the Usage page. */
  readonly credits?: ServerProviderResetCredits | undefined;
  readonly plan?: UsageResetPlan | undefined;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const color = normalizeProviderAccentColor(accentColor) ?? barColor(driver);
  const gt = useGT();
  const m = useMessages();
  return (
    <div
      className={
        compact
          ? "grid grid-cols-[minmax(0,9rem)_minmax(3rem,1fr)_auto] gap-x-3 gap-y-0.5"
          : "grid grid-cols-[11rem_minmax(0,1fr)_7rem] gap-x-4 gap-y-1"
      }
    >
<<<<<<< HEAD
      {windows
        .filter((window) => showsLimitWindow(window, now))
        .map((window) => {
          const pace = paceOf(window, now);
          const resetsIn = formatResetsIn(window, now, m);
          const marker = resetMarkerFor(window, plan, credits, now);
          const bankedCredits = resetCreditCountForWindow(credits, window);
          return (
            <Fragment key={window.id}>
              <span
                className={cn("flex min-w-0 items-center gap-2 text-xs", marker && "self-end pb-1")}
              >
                <span className="truncate text-muted-foreground">{window.label}</span>
                {bankedCredits > 0 ? (
                  <span
                    role="img"
                    aria-label={gt`${plural(
                      { count: bankedCredits },
                      {
                        one: part`${{ count: bankedCredits }} reset credit banked`,
                        other: part`${{ count: bankedCredits }} reset credits banked`,
                      },
                    )}`}
                    className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-foreground"
                  >
                    <TicketIcon className="size-3" aria-hidden />
                    {bankedCredits}
                  </span>
                ) : null}
                <span className="ms-auto shrink-0 font-medium text-foreground tabular-nums">
                  {gt`${{ remaining: remainingPercent(window) }}% left`}
                </span>
=======
      {windows.map((window) => {
        const pace = paceOf(window, now);
        const resetsIn = formatResetsIn(window, now, m);
        return (
          <Fragment key={window.id}>
            <span className="flex min-w-0 items-center gap-2 text-xs">
              <span className="truncate text-muted-foreground">{window.label}</span>
              <span className="ms-auto shrink-0 font-medium text-foreground tabular-nums">
                {showUsed
                  ? gt`${{ used: usageLimitDisplayPercent(remainingPercent(window), true) }}% used`
                  : gt`${{ remaining: remainingPercent(window) }}% left`}
>>>>>>> 9399eccfe4076de1f74151ce0f837a3a05ff8f28
              </span>
              <div className={cn("min-w-0", marker && "pt-6")}>
                <WindowBar color={color} window={window} now={now} marker={marker} />
              </div>
              <span
                className={cn(
                  "flex items-center gap-2 text-xs whitespace-nowrap text-muted-foreground tabular-nums",
                  marker && "self-end pb-1",
                )}
              >
                {pace ? <PaceIcon pace={pace} /> : null}
                <span className="ms-auto shrink-0">{resetsIn ?? ""}</span>
              </span>
            </Fragment>
          );
        })}
    </div>
  );
}

const OUTCOME_TEXT: Record<ProviderConsumeResetCreditOutcome, string> = {
  reset: msg("Reset applied. Your windows have cleared."),
  nothingToReset: msg("Nothing to reset right now."),
  noCredit: msg("No reset credit left."),
  alreadyRedeemed: msg("That credit was already redeemed."),
};

export function useResetCredit(environmentId: EnvironmentId) {
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const consume = useAtomCommand(serverEnvironment.consumeResetCredit, { reportFailure: false });
  const m = useMessages();
  // Kept after close so the dialog's text survives its exit animation.
  const [choice, setChoice] = useState<ResetCreditChoice | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  // State updates land after the next render, so two quick clicks would both see busy=false.
  const inFlight = useRef(false);

  const redeem = async () => {
    setConfirming(false);
    if (inFlight.current) return;
    if (!choice || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    inFlight.current = true;
    setBusy(true);
    setStatus(null);
    const result = await consume({ environmentId, input: choice.input });
    inFlight.current = false;
    setBusy(false);
    if (result._tag === "Success") {
      setStatus(result.value.warning ?? m(OUTCOME_TEXT[result.value.outcome]));
      return;
    }
    setStatus(resetCreditFailureText(result, m));
  };

  const confirm = (next: ResetCreditChoice) => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setChoice(next);
    setConfirming(true);
  };

  return { canManageProviders, choice, confirming, setConfirming, confirm, busy, status, redeem };
}

/** The shared plan for where this account's reset credit will be used; the server keeps it for every device. */
export function useResetPlan(environmentId: EnvironmentId, accountKey: string) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const plans = settings?.usageResetPlans ?? {};

  const save = async (plan: UsageResetPlan | null): Promise<boolean> => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return false;
    setBusy(true);
    setFailed(false);
    const result = await update({
      environmentId,
      input: { patch: { usageResetPlans: resetPlanPatch(plans, accountKey, plan, Date.now()) } },
    });
    setBusy(false);
    setFailed(result._tag !== "Success");
    return result._tag === "Success";
  };

  return {
    plan: plans[accountKey] as UsageResetPlan | undefined,
    supported: config?.environment.capabilities.usageResetPlans === true,
    canWrite,
    busy,
    failed,
    save,
  };
}

/** Require confirmation because redemption spends credits. Mount outside popovers, which stack above
 * dialogs and unmount on close. */
export function ResetCreditDialog({
  open,
  onOpenChange,
  choice,
  onConfirm,
  disabled = false,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly choice: ResetCreditChoice | null;
  readonly onConfirm: () => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Use a reset credit?</T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {choice?.confirmDescription}{" "}
            {choice
              ? gt`Credits remaining after use: ${{ count: Math.max(0, choice.availableCount - 1) }}.`
              : ""}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button disabled={disabled} onClick={onConfirm}>
            <T>Use credit</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

const STALE_RESET_CREDITS_NOTE = "Last known. Could not refresh just now; retrying.";

export function ResetCredits({
  environmentId,
  input,
  credits,
  now,
}: {
  readonly environmentId: EnvironmentId;
  readonly input: ProviderConsumeResetCreditInput;
  readonly credits: ServerProviderResetCredits;
  readonly now: number;
}) {
  const { canManageProviders, choice, confirming, setConfirming, confirm, busy, status, redeem } =
    useResetCredit(environmentId);
  const gt = useGT();
  const m = useMessages();
  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground">
      {resetCreditChoices(credits, input, now, false, m).map((choice) => (
        <div key={choice.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="tabular-nums">{choice.summary}</span>
          {choice.availableCount > 0 ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy || !canManageProviders}
              onClick={() => confirm(choice)}
            >
              {busy ? gt`Using…` : choice.actionLabel}
            </Button>
          ) : null}
        </div>
      ))}
      {credits.stale ? <span>{STALE_RESET_CREDITS_NOTE}</span> : null}
      {status ? <span className="text-foreground">{status}</span> : null}
      <ResetCreditDialog
        open={confirming}
        onOpenChange={setConfirming}
        choice={choice}
        onConfirm={() => void redeem()}
        disabled={busy || !canManageProviders}
      />
    </div>
  );
}

/** Advance now only on explicit refresh to avoid page repaints from ticking. */
export function UsageLimitsSection({
  selectedEnvironmentIds,
  hiddenProviders,
  now,
}: {
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly now: number;
}) {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const hiddenDrivers = new Set<ServerProvider["driver"]>(
    [...hiddenProviders].map((provider) => PROVIDER_PRESENTATION[provider].driverKind),
  );
  const isVisible = (driver: ServerProvider["driver"]) => !hiddenDrivers.has(driver);
  const selected = new Map(
    [...presentations].flatMap(([id, presentation]) => {
      if (selectedEnvironmentIds !== null && !selectedEnvironmentIds.has(id)) return [];
      const config = presentation.serverConfig;
      if (hiddenDrivers.size === 0 || config === null) return [[id, presentation] as const];
      return [
        [
          id,
          {
            ...presentation,
            serverConfig: {
              ...config,
              providers: config.providers.filter((provider) => isVisible(provider.driver)),
              usageLimitSources: config.usageLimitSources?.flatMap((source) => {
                const accounts = source.accounts.filter((account) => isVisible(account.driver));
                return accounts.length === 0 && source.accounts.length > 0
                  ? []
                  : [{ ...source, accounts }];
              }),
            },
          },
        ] as const,
      ];
    }),
  );
  const creditAccounts = collectLimitAccounts(selected).filter(
    (account) => account.limits.resetCredits,
  );
  return (
    <div className="flex flex-col gap-4">
      <UsageLimitsPooled presentations={selected} now={now} />
      {creditAccounts.map((account) => (
        <ResetPlanner key={account.key} account={account} now={now} />
      ))}
    </div>
  );
}
