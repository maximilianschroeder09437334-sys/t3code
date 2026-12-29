import * as DateTime from "effect/DateTime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  UsageLimitsReport,
  ProviderConsumeResetCreditInput,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
  UsageLimitSourceAccount,
  UsageLimitSourceSnapshot,
  UsageLimitSourceSnapshots,
  ServerProviderResetCredits,
} from "@t3tools/contracts/providerUsageLimits";
import {
  type ServerProviderSlashCommand,
  type ServerProvider,
  isProviderAvailable,
} from "@t3tools/contracts/server";
import {
  type ServerSettings,
  resolveProjectProviderInstanceEnabled,
  type UsageResetPlan,
} from "@t3tools/contracts/settings";
import { isLocalLoopbackHost, isWildcardHost } from "./hostClassification.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Seat-based Codex plans spend credits only after their plan windows. An empty
// credit balance is a hard limit only on plans without those windows.
export function planUsageWindows(
  driver: string | undefined,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
) {
  return driver === "codex" && windows.some(({ id }) => id === "primary" || id === "secondary")
    ? windows.filter(({ id }) => id !== "individual")
    : windows;
}

/** When this window was read; a window a sparse update kept is older than its snapshot. */
export function windowReadAt(
  limits: Pick<ServerProviderUsageLimits, "checkedAt">,
  window: Pick<ServerProviderUsageWindow, "observedAt">,
): string {
  return window.observedAt ?? limits.checkedAt;
}

/** When the oldest of these numbers was read, in milliseconds; NaN if a time cannot be read. */
export function oldestReadAt(limits: ServerProviderUsageLimits): number {
  if (limits.windows.length === 0) return Date.parse(limits.checkedAt);
  return Math.min(...limits.windows.map((window) => Date.parse(windowReadAt(limits, window))));
}

/** Whether a check failed after this window was read, so its number is only the last known one. */
export function isLastKnownWindow(
  limits: Pick<ServerProviderUsageLimits, "checkedAt" | "failedAt">,
  window: Pick<ServerProviderUsageWindow, "observedAt">,
): boolean {
  return (
    limits.failedAt !== undefined &&
    Date.parse(windowReadAt(limits, window)) <= Date.parse(limits.failedAt)
  );
}

const STALE_READING_AFTER = 10 * MINUTE;

/** Whether the compact views mark this window as old; each window counts by its own read time. */
export function isStaleReading(
  limits: Pick<ServerProviderUsageLimits, "checkedAt" | "failedAt">,
  window: Pick<ServerProviderUsageWindow, "observedAt">,
  now: number,
): boolean {
  const readAt = Date.parse(windowReadAt(limits, window));
  return (
    !Number.isFinite(readAt) ||
    now - readAt > STALE_READING_AFTER ||
    isLastKnownWindow(limits, window)
  );
}

const SCOPED_WINDOW_PREFIX = "seven_day_";
const scopeToken = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "_");

export function claudeScopedWindowId(displayName: string): string {
  return `${SCOPED_WINDOW_PREFIX}${scopeToken(displayName)}`;
}

/** A model-scoped weekly allowance blocks only its own model; an unknown model is not blocked. */
export function windowLimitsModel(
  window: Pick<ServerProviderUsageWindow, "id">,
  model: string | null,
): boolean {
  if (!window.id.startsWith(SCOPED_WINDOW_PREFIX)) return true;
  return model !== null && scopeToken(model).includes(window.id.slice(SCOPED_WINDOW_PREFIX.length));
}

export function exhaustedUsageWindow(
  provider: ServerProvider | undefined,
  now: number,
  model?: string | null,
) {
  const windows = planUsageWindows(provider?.driver, provider?.usageLimits?.windows ?? []);
  // Claude's monthly spend cap covers extra usage when the account has plan windows.
  const hasClaudePlanWindows =
    provider?.driver === "claudeAgent" &&
    windows.some((window) => window.id === "five_hour" || window.id === "seven_day");
  const exhausted = windows.filter(
    (window) =>
      !(hasClaudePlanWindows && window.id === "monthly_spend") &&
      window.overageAllowed !== true &&
      (window.usedPercent ?? 0) >= 100 &&
      (model == null || window.modelIds === undefined || window.modelIds.includes(model)) &&
      (model == null ||
        window.providerIds === undefined ||
        window.providerIds.includes(model.split("/")[0] ?? "")) &&
      (!window.resetsAt ||
        !Number.isFinite(Date.parse(window.resetsAt)) ||
        Date.parse(window.resetsAt) > now),
  );
  if (model === undefined) return exhausted[0];
  // A null model asks when the first usable pool reopens for the account.
  // Within a pool, every exhausted window must reset before it is usable.
  if (model === null) {
    const limits = exhausted
      .filter((window) => !window.modelIds && !window.providerIds)
      .sort((a, b) => (Date.parse(b.resetsAt ?? "") || 0) - (Date.parse(a.resetsAt ?? "") || 0));
    switch (provider?.driver) {
      case "claudeAgent": {
        // Extra spend is a fallback when the subscription includes rolling allowances.
        const rolling = windows.some(({ id }) => id === "five_hour" || id === "seven_day");
        return limits.find(
          ({ id }) => !id.startsWith("seven_day_") && !(rolling && id === "monthly_spend"),
        );
      }
      case "cursor":
        if (
          !windows.some(({ id }) => id === "apiPercentUsed") ||
          !windows.some(({ id }) => id === "autoPercentUsed")
        )
          return limits.find(({ id }) => id === "totalPercentUsed");
        return limits.filter(({ id }) => id === "apiPercentUsed" || id === "autoPercentUsed")[1];
      case "antigravity": {
        const requiredPools =
          windows.some(({ id }) => id.startsWith("gemini-")) &&
          windows.some(({ id }) => id.startsWith("3p-"))
            ? 2
            : 1;
        const pools = new Set<string>();
        return limits.find(({ id }) => {
          const pool = /^(gemini|3p)-/.exec(id)?.[1];
          if (!pool) return true;
          pools.add(pool);
          return pools.size === requiredPools;
        });
      }
      default:
        return limits[0];
    }
  }
  switch (provider?.driver) {
    case "claudeAgent":
      return exhausted.find((window) => windowLimitsModel(window, model));
    case "cursor": {
      const api = exhausted.find((window) => window.id === "apiPercentUsed");
      const auto = exhausted.find((window) => window.id === "autoPercentUsed");
      const total =
        !windows.some(({ id }) => id === "apiPercentUsed") ||
        !windows.some(({ id }) => id === "autoPercentUsed")
          ? exhausted.find((window) => window.id === "totalPercentUsed")
          : undefined;
      return total ?? (/^(auto|default|grok|composer)/.test(model) ? auto && api : api);
    }
    case "antigravity": {
      // `agy usage` meters Gemini and Claude/GPT ("3p-") models in separate buckets.
      // A saved default is an alias of the model the instance advertises as its default.
      const slug = provider.models.find((entry) => entry.aliases?.includes(model))?.slug ?? model;
      const family = slug.match(/^(gemini|claude|gpt)-/)?.[1];
      return exhausted.find((window) => {
        const pool = window.id.match(/^(gemini|3p)-/)?.[1];
        return (
          pool === undefined ||
          family === undefined ||
          (pool === "gemini") === (family === "gemini")
        );
      });
    }
    case "opencode":
      return exhausted.find(
        (window) => !window.id.startsWith("go_") || model.startsWith("opencode-go/"),
      );
    default:
      return exhausted[0];
  }
}

export function resolveNewThreadModelSelection(input: {
  readonly defaultSelection: ModelSelection | null;
  readonly explicitSelection?: ModelSelection | null;
  readonly fallbackSelection: ModelSelection | null;
  readonly providers: readonly ServerProvider[];
  readonly now: number;
  readonly settings?: ServerSettings;
  readonly projectId?: ProjectId | null;
}) {
  const selection = input.explicitSelection ?? input.defaultSelection;
  const unchanged = { selection, fallback: null };
  if (input.explicitSelection || !selection || !input.fallbackSelection) return unchanged;
  const provider = input.providers.find((entry) => entry.instanceId === selection.instanceId);
  const window = exhaustedUsageWindow(provider, input.now, selection.model);
  const fallback = input.providers.find(
    (entry) => entry.instanceId === input.fallbackSelection?.instanceId,
  );
  if (
    !provider ||
    !window ||
    !fallback?.enabled ||
    !fallback.installed ||
    fallback.auth.status === "unauthenticated" ||
    !isProviderAvailable(fallback) ||
    exhaustedUsageWindow(fallback, input.now, input.fallbackSelection.model) ||
    (input.settings &&
      !resolveProjectProviderInstanceEnabled(
        input.settings,
        input.projectId ?? null,
        fallback.instanceId,
      ))
  )
    return unchanged;
  return {
    selection: input.fallbackSelection,
    fallback: { provider, resetsAt: window.resetsAt ?? null },
  };
}

export const CHATGPT_USAGE_URL = "https://chatgpt.com/#settings/Usage";
export const CHATGPT_USAGE_LIMIT_CODE = "subscription_sharing_usage_limit_exceeded";
/** A ChatGPT Business admin caps plan use in other apps; only the admin can raise it. */
export const CHATGPT_WORKSPACE_USAGE_LIMIT_CODE =
  "subscription_sharing_workplace_individual_usage_limit_exceeded";
/** OpenAI's partner guidelines fix this wording; the user sends it to their admin themselves. */
export const CHATGPT_WORKSPACE_ADMIN_REQUEST =
  "I've reached the limit for using my ChatGPT plan in T3 Code. Could you increase our workspace's usage limits so I can continue?\n\nGo to admin.openai.com → Workspace → Usage limits. Thank you!";

export function usesChatGptSharing(provider: ServerProvider | null | undefined): boolean {
  return provider?.auth.status === "authenticated" && provider.auth.subscriptionSharing === true;
}

export const CURSOR_USAGE_WINDOWS = [
  {
    id: "totalPercentUsed",
    label: "Overall",
    description: "All usage on your plan this billing cycle.",
  },
  {
    id: "autoPercentUsed",
    label: "Cursor Models",
    description: "Grok, Composer, and Auto use this allowance.",
  },
  {
    id: "apiPercentUsed",
    label: "Other Models",
    description: "Usage allowance for third-party models such as Claude, GPT, and Gemini.",
  },
] as const;

export function cursorUsageWindowDetails(id: string, pool: LimitPool) {
  const details = CURSOR_USAGE_WINDOWS.find((window) => window.id === id);
  return details &&
    ((pool.windows.length === 1 && id === "totalPercentUsed") || hasDuplicateCursorTotal(pool))
    ? { ...details, label: null, description: undefined }
    : details;
}

function cursorUsageWindowRank(id: string): number {
  const rank = CURSOR_USAGE_WINDOWS.findIndex((window) => window.id === id);
  return rank < 0 ? CURSOR_USAGE_WINDOWS.length : rank;
}

function providersWithLimits(providers: readonly ServerProvider[]): readonly ServerProvider[] {
  return providers.filter(
    (provider) =>
      provider.enabled &&
      provider.installed &&
      isProviderAvailable(provider) &&
      provider.usageLimits !== undefined,
  );
}

export type LimitPresentations = ReadonlyMap<
  EnvironmentId,
  {
    readonly entry: { readonly target: { readonly label: string } };
    readonly serverConfig: {
      readonly providers: readonly ServerProvider[];
      readonly usageLimitSources?: UsageLimitSourceSnapshots | undefined;
      readonly settings?: Pick<ServerSettings, "usageResetPlans"> | undefined;
    } | null;
  }
>;

export function collectExternalUsageLinks(
  presentations: LimitPresentations,
  accountLabel = (provider: string, environment: string) => `${provider} on ${environment}`,
) {
  const links = new Map<
    string,
    {
      readonly label: string;
      readonly url: string;
      readonly driver: ServerProvider["driver"];
      readonly message: string | undefined;
      readonly accounts: readonly string[];
    }
  >();
  for (const presentation of presentations.values()) {
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      const external = provider.usageLimits?.externalUsage;
      if (external && provider.auth.status !== "unauthenticated") {
        const account = accountLabel(
          provider.displayName ?? provider.instanceId,
          presentation.entry.target.label,
        );
        const key = `${provider.driver}\0${external.url}`;
        const existing = links.get(key);
        links.set(key, {
          ...external,
          driver: provider.driver,
          message: existing?.message ?? provider.usageLimits?.unavailable?.message,
          accounts: [...new Set([...(existing?.accounts ?? []), account])],
        });
      }
    }
  }
  return [...links.values()];
}

function accountKey(
  driver: ServerProvider["driver"],
  email: string | undefined,
  limits?: ServerProviderUsageLimits,
): string | null {
  const normalizedEmail = email?.trim().toLowerCase();
  if (normalizedEmail) return `${driver}:${normalizedEmail}`;
  return limits?.credentialFingerprint
    ? `${driver}:credential:${limits.credentialFingerprint}`
    : null;
}

interface AccountReport {
  readonly driver: ServerProvider["driver"];
  readonly email?: string | undefined;
  readonly workspaceId?: string | undefined;
  readonly usageLimits?: ServerProviderUsageLimits | undefined;
}

const nativeReport = (provider: ServerProvider): AccountReport => ({
  driver: provider.driver,
  email: provider.auth.email,
  workspaceId: provider.auth.workspaceId,
  usageLimits: provider.usageLimits,
});

// Include every enabled login, even unreadable workspaces.
function accountKeyResolver(reports: Iterable<AccountReport>) {
  const workspaces = new Map<string, Set<string>>();
  for (const report of reports) {
    const key = accountKey(report.driver, report.email, report.usageLimits);
    if (key && report.workspaceId) {
      workspaces.set(key, (workspaces.get(key) ?? new Set()).add(report.workspaceId));
    }
  }
  return (report: AccountReport): string | null => {
    const key = accountKey(report.driver, report.email, report.usageLimits);
    if (!key) return null;
    if (report.workspaceId) return `${key}:${report.workspaceId}`;
    const known = workspaces.get(key);
    if (!known) return key;
    return known.size === 1 ? `${key}:${[...known][0]}` : null;
  };
}

const hubAccountName = (account: { readonly id: string }) => account.id.replace(/\.json$/i, "");

function limitAccountKeyResolver(presentations: LimitPresentations) {
  return accountKeyResolver(
    [...presentations.values()].flatMap((presentation) => [
      ...(presentation.serverConfig?.providers ?? [])
        .filter((provider) => provider.enabled)
        .map(nativeReport),
      ...(presentation.serverConfig?.usageLimitSources ?? []).flatMap((source) => source.accounts),
    ]),
  );
}

const nativeRowKey = (
  resolveKey: ReturnType<typeof accountKeyResolver>,
  environmentId: EnvironmentId,
  provider: ServerProvider,
) => resolveKey(nativeReport(provider)) ?? `${environmentId}:${provider.instanceId}`;

const hubRowKey = (
  resolveKey: ReturnType<typeof accountKeyResolver>,
  environmentId: EnvironmentId,
  source: UsageLimitSourceSnapshot,
  account: UsageLimitSourceAccount,
) =>
  resolveKey(account) ??
  `${hubIdentity(environmentId, source)}:${account.id}${account.workspaceId ? `:${account.workspaceId}` : ""}`;

// Source ids are environment-local, so only a remote endpoint names the same hub across environments.
function hubIdentity(environmentId: EnvironmentId, source: UsageLimitSourceSnapshot): string {
  // The server supplies canonical endpoints; native URL polyfills can misparse IPv6 hosts.
  const endpoint = source.endpoint;
  const host = endpoint?.match(/^https?:\/\/(\[[\da-f:.]+\]|[^:/?#@]+)(?::\d+)?(?:\/|$)/)?.[1];
  const local =
    !host ||
    isLocalLoopbackHost(host) ||
    isWildcardHost(host) ||
    // Each machine resolves these to itself too; shared host classification leaves them out.
    /\.localhost\.*$|^\[::ffff:(?:127\.|7f[\da-f]{2}:)/i.test(host);
  return endpoint && !local ? endpoint : `${environmentId}:${source.id}`;
}

export interface LimitAccount {
  readonly key: string;
  readonly driver: ServerProvider["driver"];
  readonly displayName: string | null;
  /** The instance `displayName` came from; merged reports can span several. Absent for hub names. */
  readonly namedBy?:
    | { readonly environmentId: EnvironmentId; readonly instanceId: ProviderInstanceId }
    | undefined;
  readonly email: string | undefined;
  readonly plan: string | undefined;
  readonly accentColor: string | undefined;
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly sourceLabel: string | null;
  readonly redeem: {
    readonly environmentId: EnvironmentId;
    readonly input: ProviderConsumeResetCreditInput;
  } | null;
  readonly limits: ServerProviderUsageLimits;
}

export function collectHttpQuotaSources(presentations: Parameters<typeof collectLimitAccounts>[0]) {
  const sources = new Map<
    string,
    { source: UsageLimitSourceSnapshot; environmentLabels: Set<string> }
  >();
  for (const [environmentId, presentation] of presentations) {
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      if (source.kind !== "http" || !source.quotaAccounts?.length) continue;
      const key = hubIdentity(environmentId, source);
      const seen = sources.get(key);
      const environmentLabels = seen?.environmentLabels ?? new Set<string>();
      environmentLabels.add(presentation.entry.target.label);
      const freshest =
        seen && Date.parse(seen.source.checkedAt) >= Date.parse(source.checkedAt)
          ? seen.source
          : source;
      sources.set(key, { source: freshest, environmentLabels });
    }
  }
  return [...sources].map(([key, { source, environmentLabels }]) => ({
    ...source,
    key,
    label:
      presentations.size > 1 && environmentLabels.size === 1
        ? `${[...environmentLabels][0]} · ${source.label}`
        : source.label,
  }));
}

export function collectLimitAccounts(presentations: LimitPresentations): readonly LimitAccount[] {
  const accounts = new Map<string, LimitAccount>();
  const creditSources = new Map<string, LimitAccount>();
  const hubRedeems = new Map<string, LimitAccount>();
  const planSources = new Map<string, LimitAccount>();
  const merge = (key: string, next: LimitAccount) => {
    // Prefer hub redemption to clear its routing cooldown too; displayed balance still follows the freshest read.
    const previousHub = hubRedeems.get(key);
    if (
      next.redeem &&
      "sourceId" in next.redeem.input &&
      (!previousHub || Date.parse(next.limits.checkedAt) > Date.parse(previousHub.limits.checkedAt))
    ) {
      hubRedeems.set(key, next);
    }
    const previousCredit = creditSources.get(key);
    if (
      next.limits.resetCredits &&
      (!previousCredit ||
        Date.parse(next.limits.checkedAt) > Date.parse(previousCredit.limits.checkedAt))
    ) {
      creditSources.set(key, next);
    }
    const previousPlan = planSources.get(key);
    if (
      next.plan &&
      (!previousPlan ||
        Date.parse(next.limits.checkedAt) > Date.parse(previousPlan.limits.checkedAt))
    ) {
      planSources.set(key, next);
    }
    const previous = accounts.get(key);
    if (!previous) {
      accounts.set(key, next);
      return;
    }
    const fresher = Date.parse(next.limits.checkedAt) > Date.parse(previous.limits.checkedAt);
    const environments = [
      ...previous.environments,
      ...next.environments.filter(
        (candidate) =>
          !previous.environments.some((seen) => seen.environmentId === candidate.environmentId),
      ),
    ];
    const winner = fresher ? next : previous;
    const creditSource = creditSources.get(key);
    // A hub e-mail names the account better than the driver's default instance name.
    const hubEmail = [previous, next].some(
      (account) => account.environments.length === 0 && account.email,
    );
    const isDriverName = (name: string | null) =>
      name?.toLowerCase() === PROVIDER_DISPLAY_NAMES[previous.driver]?.toLowerCase();
    const { displayName, namedBy } =
      [previous, next].find(
        (account) => account.displayName && !isDriverName(account.displayName),
      ) ?? (previous.displayName === null ? next : previous);
    accounts.set(key, {
      ...previous,
      displayName: hubEmail && isDriverName(displayName) ? null : displayName,
      namedBy,
      plan: planSources.get(key)?.plan ?? previous.plan ?? next.plan,
      accentColor: previous.accentColor ?? next.accentColor,
      environments,
      sourceLabel: environments.length > 0 ? null : (previous.sourceLabel ?? next.sourceLabel),
      redeem:
        hubRedeems.get(key)?.redeem ??
        (creditSource ? creditSource.redeem : (winner.redeem ?? previous.redeem ?? next.redeem)),
      limits: {
        ...winner.limits,
        ...(creditSource?.limits.resetCredits
          ? { resetCredits: creditSource.limits.resetCredits }
          : { resetCredits: undefined }),
      },
    });
  };
  const resolveKey = limitAccountKeyResolver(presentations);
  for (const [environmentId, presentation] of presentations) {
    const label = presentation.entry.target.label;
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      if (!provider.usageLimits || limitsNotice(provider.usageLimits) !== null) continue;
      merge(nativeRowKey(resolveKey, environmentId, provider), {
        key: `${environmentId}:${provider.instanceId}`,
        driver: provider.driver,
        displayName: provider.displayName?.trim() || null,
        namedBy: { environmentId, instanceId: provider.instanceId },
        email: provider.auth.email,
        plan: provider.auth.label,
        accentColor: provider.accentColor,
        environments: [{ environmentId, label }],
        sourceLabel: null,
        redeem: { environmentId, input: { instanceId: provider.instanceId } },
        limits: provider.usageLimits,
      });
    }
  }
  const labelEnvironment = presentations.size > 1;
  for (const [environmentId, presentation] of presentations) {
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      const sourceLabel = labelEnvironment
        ? `${presentation.entry.target.label} · ${source.label}`
        : source.label;
      for (const account of source.accounts) {
        if (limitsNotice(account.usageLimits) !== null) continue;
        const resolved = resolveKey(account);
        // A resolved account already has an identity; its public key must stay distinct from others'.
        const hub = resolved ? `${environmentId}:${source.id}` : hubIdentity(environmentId, source);
        const key = `${hub}:${account.id}${account.workspaceId ? `:${account.workspaceId}` : ""}`;
        merge(hubRowKey(resolveKey, environmentId, source, account), {
          key,
          driver: account.driver,
          displayName: account.email ? null : hubAccountName(account),
          email: account.email,
          plan: account.plan,
          accentColor: undefined,
          environments: [],
          sourceLabel,
          redeem: account.usageLimits.resetCredits?.nextCreditId
            ? {
                environmentId,
                input: {
                  sourceId: source.id,
                  accountId: account.id,
                  creditId: account.usageLimits.resetCredits.nextCreditId,
                },
              }
            : null,
          limits: account.usageLimits,
        });
      }
    }
  }
  return [...accounts.values()].map((account) => {
    if (account.driver !== "codex" || !account.redeem) return account;
    const plan = presentations.get(account.redeem.environmentId)?.serverConfig?.settings
      ?.usageResetPlans?.[account.key];
    if (!plan) return account;
    const limits = account.limits;
    return {
      ...account,
      limits: {
        ...limits,
        windows: limits.windows.map((window) =>
          withCodexPlan(account.driver, window, plan, limits.resetCredits),
        ),
      },
    };
  });
}

/** Hub accounts whose read failed and that no other report shows as a row, with their names. */
export function unshownFailedHubAccounts(
  presentations: LimitPresentations,
): ReadonlyMap<UsageLimitSourceAccount, string> {
  const resolveKey = limitAccountKeyResolver(presentations);
  const shownRows = new Set<string>();
  for (const [environmentId, presentation] of presentations) {
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      if (provider.usageLimits && limitsNotice(provider.usageLimits) === null) {
        shownRows.add(nativeRowKey(resolveKey, environmentId, provider));
      }
    }
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      for (const account of source.accounts) {
        if (limitsNotice(account.usageLimits) === null) {
          shownRows.add(hubRowKey(resolveKey, environmentId, source, account));
        }
      }
    }
  }
  const failed = new Map<UsageLimitSourceAccount, string>();
  for (const [environmentId, presentation] of presentations) {
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      for (const account of source.accounts) {
        if (account.usageLimits.unavailable?.reason !== "probeFailed") continue;
        const row = hubRowKey(resolveKey, environmentId, source, account);
        if (shownRows.has(row)) continue;
        shownRows.add(row);
        failed.set(account, account.email ?? hubAccountName(account));
      }
    }
  }
  return failed;
}

export interface LimitPoolMember {
  readonly account: LimitAccount;
  readonly window: ServerProviderUsageWindow;
  readonly refillPercent: number;
}

export interface LimitPoolWindow {
  readonly id: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  readonly members: readonly LimitPoolMember[];
  readonly columns: ReadonlyArray<
    LimitPoolMember | { readonly account: LimitAccount; readonly window: null }
  >;
  /** Null while any member is unknown, because its limit has reset since it was read. */
  readonly remainingPercent: number | null;
  readonly usedPercent: number | null;
  readonly pace: LimitPace | null;
  readonly paceRemainingPercent: number | null;
  readonly resets: ReadonlyArray<{
    readonly member: LimitPoolMember;
    readonly at: number;
    readonly restoresPercent: number;
  }>;
}

export interface LimitPool {
  readonly driver: ServerProvider["driver"];
  readonly accounts: readonly LimitAccount[];
  readonly windows: readonly LimitPoolWindow[];
}

function hasDuplicateCursorTotal(pool: LimitPool): boolean {
  if (pool.windows.length !== 2) return false;
  const total = pool.windows.find((window) => window.id === "totalPercentUsed");
  const auto = pool.windows.find((window) => window.id === "autoPercentUsed");
  return (
    total !== undefined &&
    auto !== undefined &&
    total.members.length === auto.members.length &&
    total.members.every(({ account, window }) =>
      account.limits.windows.some(
        (candidate) =>
          candidate.id === auto.id &&
          candidate.kind === auto.kind &&
          candidate.usedPercent === window.usedPercent &&
          candidate.resetsAt === window.resetsAt,
      ),
    )
  );
}

export function displayLimitWindows(pool: LimitPool) {
  if (pool.driver !== "cursor") return pool.windows;
  const hasAuto = pool.windows.some((window) => window.id === "autoPercentUsed");
  const hasApi = pool.windows.some((window) => window.id === "apiPercentUsed");
  const hideTotal = (hasAuto && hasApi) || hasDuplicateCursorTotal(pool);
  return pool.windows
    .filter((window) => !hideTotal || window.id !== "totalPercentUsed")
    .sort((left, right) => cursorUsageWindowRank(left.id) - cursorUsageWindowRank(right.id));
}

const WINDOW_KIND_ORDER: Record<ServerProviderUsageWindow["kind"], number> = {
  session: 0,
  weekly: 1,
  monthly: 2,
  other: 3,
};

function antigravityWindowGroup(window: Pick<ServerProviderUsageWindow, "id" | "label">): {
  readonly rank: number;
  readonly key: string;
} {
  // Older servers separate the family with a dot. The primary family now omits its name.
  const label = window.label.trim().toLowerCase();
  const labelGroup = label.match(/^(.+?)(?: · .+| session| weekly)$/)?.[1]?.trim();
  const idPrefix = window.id.match(/^(.+)-[^-]+$/)?.[1]?.toLowerCase();
  const key =
    idPrefix ?? (labelGroup !== "antigravity" ? labelGroup : null) ?? window.id.toLowerCase();
  if (
    idPrefix === "gemini" ||
    idPrefix?.startsWith("gemini-") ||
    label === "session" ||
    label === "weekly" ||
    label.startsWith("gemini ") ||
    labelGroup?.startsWith("gemini")
  ) {
    return { rank: 0, key: idPrefix ?? "gemini" };
  }
  if (
    idPrefix === "3p" ||
    idPrefix?.startsWith("3p-") ||
    label.startsWith("claude and gpt ") ||
    labelGroup?.includes("claude") ||
    labelGroup?.includes("gpt")
  ) {
    return { rank: 1, key: idPrefix ?? "3p" };
  }
  return { rank: 2, key };
}

function compareUsageWindows(
  driver: ServerProvider["driver"] | undefined,
  left: Pick<ServerProviderUsageWindow, "id" | "kind" | "label">,
  right: Pick<ServerProviderUsageWindow, "id" | "kind" | "label">,
): number {
  if (driver === "antigravity") {
    const leftGroup = antigravityWindowGroup(left);
    const rightGroup = antigravityWindowGroup(right);
    return (
      leftGroup.rank - rightGroup.rank ||
      leftGroup.key.localeCompare(rightGroup.key) ||
      WINDOW_KIND_ORDER[left.kind] - WINDOW_KIND_ORDER[right.kind] ||
      left.id.localeCompare(right.id)
    );
  }
  return WINDOW_KIND_ORDER[left.kind] - WINDOW_KIND_ORDER[right.kind];
}

export function sortUsageWindows<
  T extends Pick<ServerProviderUsageWindow, "id" | "kind" | "label">,
>(driver: ServerProvider["driver"] | undefined, windows: readonly T[]): readonly T[] {
  if (driver !== "antigravity" || windows.length < 2) return windows;
  return [...windows].sort((left, right) => compareUsageWindows(driver, left, right));
}

function withOrderedWindows(
  driver: ServerProvider["driver"],
  limits: ServerProviderUsageLimits,
): ServerProviderUsageLimits {
  const windows = sortUsageWindows(driver, limits.windows);
  return windows === limits.windows ? limits : { ...limits, windows };
}

export function collectLimitPools(
  accounts: readonly LimitAccount[],
  now: number,
): readonly LimitPool[] {
  const byDriver = new Map<ServerProvider["driver"], LimitAccount[]>();
  for (const account of accounts) {
    const list = byDriver.get(account.driver);
    if (list) list.push(account);
    else byDriver.set(account.driver, [account]);
  }
  return [...byDriver].map(([driver, members]) => {
    const orderWindow = members
      .flatMap((account) => account.limits.windows)
      .sort((left, right) => compareUsageWindows(driver, left, right))[0];
    const orderReset = (account: LimitAccount) => {
      const window = account.limits.windows.find(
        (window) => orderWindow && poolKey(driver, window) === poolKey(driver, orderWindow),
      );
      return (
        (window ? resetMillis(poolMember(account, window, now).window) : null) ??
        Number.POSITIVE_INFINITY
      );
    };
    const sorted = [...members].sort(
      (left, right) =>
        orderReset(left) - orderReset(right) ||
        accountSortName(left).localeCompare(accountSortName(right)) ||
        left.key.localeCompare(right.key),
    );
    return { driver, accounts: sorted, windows: poolWindows(sorted, now) };
  });
}

function accountSortName(account: LimitAccount): string {
  return (account.displayName ?? account.email ?? account.key).toLowerCase();
}

const CODEX_PLAN_CAPACITY: Record<string, number> = {
  "ChatGPT Plus Subscription": 1,
  "ChatGPT Pro 100 Subscription": 5,
  "ChatGPT Pro 200 Subscription": 20,
};
// Claude's published plan multipliers describe the session allowance only.
const CLAUDE_SESSION_CAPACITY: Record<string, number> = { Pro: 1, Max: 5, Ultra: 20 };

function planCapacity(account: LimitAccount, kind: ServerProviderUsageWindow["kind"]) {
  if (!account.plan) return undefined;
  if (account.driver === "codex" && (kind === "session" || kind === "weekly")) {
    return CODEX_PLAN_CAPACITY[account.plan];
  }
  if (account.driver === "claudeAgent" && kind === "session") {
    return CLAUDE_SESSION_CAPACITY[account.plan];
  }
  return undefined;
}

// Codex primary/secondary ids name slots; its individual credit cap is a separate allowance.
function poolKey(driver: ServerProvider["driver"], window: ServerProviderUsageWindow): string {
  return driver === "codex" && window.id !== "individual"
    ? window.kind
    : `${window.kind}:${window.id}`;
}

function poolMember(account: LimitAccount, reported: ServerProviderUsageWindow, now: number) {
  const spentWeekly =
    reported.kind === "session"
      ? account.limits.windows.find(
          (window) =>
            window.usedPercent >= 100 &&
            !hasReset(window, now) &&
            (account.driver === "claudeAgent"
              ? window.id === "seven_day"
              : account.driver === "codex" && window.kind === "weekly"),
        )
      : undefined;
  if (!spentWeekly) return { account, window: reported, refillPercent: reported.usedPercent };

  const weeklyReset = resetMillis(spentWeekly);
  const sessionReset = resetMillis(reported);
  const cutoff = Math.max(now, Date.parse(account.limits.checkedAt));
  let resetsAt: string | undefined;
  let refillPercent = 0;
  // A stale or missing clock cannot tell us when blocked quota becomes usable.
  if (
    weeklyReset !== null &&
    sessionReset !== null &&
    weeklyReset > cutoff &&
    sessionReset > cutoff
  ) {
    if (sessionReset <= weeklyReset) {
      resetsAt = spentWeekly.resetsAt;
      refillPercent = 100;
    } else if (reported.usedPercent >= 100) {
      resetsAt = reported.resetsAt;
      refillPercent = 100;
    } else {
      resetsAt = spentWeekly.resetsAt;
      refillPercent = 100 - Math.max(0, Math.min(100, reported.usedPercent));
    }
  }
  return {
    account,
    // Suppression is not session spending, so it has no session pace clock.
    window: { ...reported, usedPercent: 100, resetsAt, windowDurationMins: undefined },
    refillPercent,
  };
}

/** Neumaier compensated summation. */
function compensatedSum(values: readonly number[]): number {
  let sum = 0;
  let correction = 0;
  for (const value of values) {
    const next = sum + value;
    correction += Math.abs(sum) >= Math.abs(value) ? sum - next + value : value - next + sum;
    sum = next;
  }
  return sum + correction;
}

function poolWindows(accounts: readonly LimitAccount[], now: number): readonly LimitPoolWindow[] {
  const byKey = new Map<string, LimitPoolMember[]>();
  for (const account of accounts) {
    for (const reported of account.limits.windows) {
      const member = poolMember(account, reported, now);
      const { window } = member;
      const pooled = poolKey(account.driver, window);
      const key = byKey.get(pooled)?.some((member) => member.account === account)
        ? `${window.kind}:${window.id}`
        : pooled;
      const list = byKey.get(key);
      if (list) list.push(member);
      else byKey.set(key, [member]);
    }
  }
  const pools = [...byKey].map(([key, members]): LimitPoolWindow => {
    const memberByAccount = new Map(members.map((member) => [member.account.key, member]));
    const first = members[0]!.window;
    const id = members[0]!.account.driver === "codex" ? key : first.id;
    // One unknown plan makes the pool incomparable by plan, so every member then counts once.
    const capacities = members.map((m) => planCapacity(m.account, first.kind));
    const weights = capacities.every((capacity) => capacity !== undefined)
      ? capacities
      : members.map(() => 1);
    const weightOf = new Map(members.map((m, index) => [m, weights[index]!]));
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    // Sum in value order so reset order cannot change the rounded result.
    const usedPercent =
      compensatedSum(
        members.map((m) => m.window.usedPercent * weightOf.get(m)!).sort((a, b) => a - b),
      ) / totalWeight;
    // Judge pace only for windows with reset clocks; others add spend without elapsed time.
    const timed = members.flatMap((m) => {
      const share = elapsedShare(m.window, now);
      return share === null
        ? []
        : [{ used: m.window.usedPercent, elapsed: share, weight: weightOf.get(m)! }];
    });
    const timedWeight = timed.reduce((sum, t) => sum + t.weight, 0);
    const timedUsed = timed.reduce((sum, t) => sum + t.used * t.weight, 0) / timedWeight;
    const meanElapsed =
      timed.length > 0
        ? timed.reduce((sum, t) => sum + t.elapsed * t.weight, 0) / timedWeight
        : null;
    const resets = members
      .flatMap((member) => {
        const at = resetMillis(member.window);
        return at === null || at <= now
          ? []
          : [
              {
                member,
                at,
                restoresPercent: Math.round(
                  (member.refillPercent * weightOf.get(member)!) / totalWeight,
                ),
              },
            ];
      })
      .sort((left, right) => left.at - right.at);
    const clampedUsed = Math.max(0, Math.min(100, usedPercent));
    const known = members.every((member) => !hasReset(member.window, now));
    return {
      id,
      kind: first.kind,
      label: first.label,
      members,
      columns: accounts.map(
        (account) => memberByAccount.get(account.key) ?? { account, window: null },
      ),
      usedPercent: known ? Math.round(clampedUsed) : null,
      remainingPercent: known ? Math.round(100 - clampedUsed) : null,
      pace: known && meanElapsed !== null ? paceOfShares(timedUsed, meanElapsed) : null,
      paceRemainingPercent:
        known && meanElapsed !== null ? Math.round((1 - meanElapsed) * 100) : null,
      resets,
    };
  });
  const driver = accounts[0]?.driver;
  return pools.sort((left, right) => compareUsageWindows(driver, left, right));
}

export function lastKnownReadAt(accounts: readonly ServerProviderUsageLimits[]) {
  const [oldest] = accounts
    .flatMap((limits) =>
      limits.windows
        .filter((window) => isLastKnownWindow(limits, window))
        .map((window) => windowReadAt(limits, window)),
    )
    .sort((left, right) => Date.parse(left) - Date.parse(right));
  return oldest;
}

const DEFAULT_LIMIT_NOTICE_COPY = {
  lastKnown: (at: string) => `Could not refresh limits. Showing the last known values from ${at}.`,
  needsUsageAccess: () => "Allow usage access to show this agent's limits.",
  unsupported: () => "This account has no subscription limits.",
  probeFailed: () => "Could not read limits.",
  noLimitsReported: () => "No limits reported.",
  unreadProviders: (source: string, providers: string) =>
    `${source}: No Codex, Claude, or Grok accounts. Skipped ${providers}.`,
  noAccountsReported: (source: string) => `${source}: No accounts reported.`,
};

type LimitNoticeCopy = typeof DEFAULT_LIMIT_NOTICE_COPY;

export function limitsNotice(
  limits: ServerProviderUsageLimits,
  copy: LimitNoticeCopy = DEFAULT_LIMIT_NOTICE_COPY,
): string | null {
  if (limits.needsUsageAccess) {
    return copy.needsUsageAccess();
  }
  if (limits.unavailable?.reason === "unsupported") {
    return limits.unavailable.message ?? copy.unsupported();
  }
  if (limits.unavailable?.reason === "probeFailed") {
    return limits.unavailable.message ?? copy.probeFailed();
  }
  return limits.windows.length === 0 ? copy.noLimitsReported() : null;
}

export function collectLimitNotices(
  presentations: LimitPresentations,
  copy: LimitNoticeCopy = DEFAULT_LIMIT_NOTICE_COPY,
): readonly string[] {
  const label = (environmentLabel: string, subject: string) =>
    presentations.size > 1 ? `${environmentLabel} · ${subject}` : subject;
  const notices = new Set<string>();
  // A failed hub read needs no notice when another report already shows the account's row.
  const failedAccounts = unshownFailedHubAccounts(presentations);
  for (const presentation of presentations.values()) {
    const environmentLabel = presentation.entry.target.label;
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      const limits = provider.usageLimits;
      // A bare unsupported means the account has no limits; an external usage link shows its message.
      if (
        limits?.unavailable?.reason === "unsupported" &&
        (!limits.unavailable.message ||
          (limits.externalUsage && provider.auth.status !== "unauthenticated"))
      ) {
        continue;
      }
      const notice = limits ? limitsNotice(limits, copy) : null;
      const name = provider.displayName?.trim() || String(provider.driver);
      if (notice) notices.add(`${label(environmentLabel, name)}: ${notice}`);
    }
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      if (source.error) {
        notices.add(`${label(environmentLabel, source.label)}: ${source.error}`);
      } else if (source.accounts.length === 0 && source.unreadProviders?.length) {
        notices.add(
          copy.unreadProviders(
            label(environmentLabel, source.label),
            source.unreadProviders.join(", "),
          ),
        );
      } else if (
        (source.kind === "http" ? (source.quotaAccounts?.length ?? 0) : source.accounts.length) ===
        0
      ) {
        notices.add(copy.noAccountsReported(label(environmentLabel, source.label)));
      }
      for (const account of source.accounts) {
        const name = failedAccounts.get(account);
        if (name === undefined) continue;
        const notice = limitsNotice(account.usageLimits, copy);
        notices.add(`${label(environmentLabel, source.label)} · ${name}: ${notice}`);
      }
    }
  }
  // The merged rows, so an account another machine has read since then does not warn.
  for (const account of collectLimitAccounts(presentations)) {
    const oldest = lastKnownReadAt([account.limits]);
    if (oldest === undefined) continue;
    const notice = copy.lastKnown(oldest);
    const name = account.displayName ?? PROVIDER_DISPLAY_NAMES[account.driver] ?? account.driver;
    notices.add(
      account.sourceLabel === null
        ? `${label(account.environments.map((environment) => environment.label).join(", "), name)}: ${notice}`
        : `${account.sourceLabel} · ${account.displayName ?? account.email ?? name}: ${notice}`,
    );
  }
  return [...notices];
}

/** What a reading said was left. Live limits use `windowLeft`, which knows when a reading is over. */
export function remainingPercent(window: Pick<ServerProviderUsageWindow, "usedPercent">): number {
  return Math.round(100 - Math.max(0, Math.min(100, window.usedPercent)));
}

function resetMillis(window: Pick<ServerProviderUsageWindow, "resetsAt">): number | null {
  if (window.resetsAt === undefined) return null;
  const at = Date.parse(window.resetsAt);
  return Number.isFinite(at) ? at : null;
}

/** Whether the limit has reset since it was read, so its number says nothing about it now. */
function hasReset(window: Pick<ServerProviderUsageWindow, "resetsAt">, now: number): boolean {
  const resetsAt = resetMillis(window);
  return resetsAt !== null && resetsAt <= now;
}

/** What is left of a limit now, or null for unknown: it has reset since it was read. */
export function windowLeft(
  window: Pick<ServerProviderUsageWindow, "usedPercent" | "resetsAt">,
  now: number,
): number | null {
  return hasReset(window, now) ? null : remainingPercent(window);
}

function normalElapsedShare(window: ServerProviderUsageWindow, now: number): number | null {
  const resetsAt = resetMillis(window);
  if (resetsAt === null || resetsAt <= now || window.windowDurationMins === undefined) return null;
  const length = window.windowDurationMins * MINUTE;
  if (length <= 0) return null;
  return Math.max(0, Math.min(1, (length - (resetsAt - now)) / length));
}

// The blue tick always shows the measured window, even while the pace verdict targets an earlier reset.
export function normalRemainingPercent(window: ServerProviderUsageWindow, now: number) {
  const elapsed = normalElapsedShare(window, now);
  return elapsed === null ? null : Math.round((1 - elapsed) * 100);
}

type PaceWindow = ServerProviderUsageWindow & { readonly pacePlannedAt?: number };

export function withCodexPlan(
  driver: string,
  window: ServerProviderUsageWindow,
  plan: UsageResetPlan | undefined,
  credits: ServerProviderResetCredits | undefined,
): PaceWindow {
  if (driver !== "codex" || !plan) return window;
  const at = plannedResetAt(window, plan, Number.NEGATIVE_INFINITY, credits);
  return at === null ? window : { ...window, pacePlannedAt: at };
}

export function announcedResetAt(window: ServerProviderUsageWindow, now: number) {
  const announcement = window.announcedReset;
  if (!announcement || window.kind !== "weekly" || !(now < Date.parse(announcement.validUntil)))
    return null;
  const deadline = Date.parse(announcement.deadline);
  const end = resetMillis(window);
  return end !== null && now < deadline && deadline <= end ? deadline : null;
}

export function earlyResetAt(
  window: PaceWindow,
  now: number,
  planned: number | null = window.pacePlannedAt ?? null,
) {
  const announced = announcedResetAt(window, now);
  if (planned === null || planned <= now) return announced;
  return announced === null ? planned : Math.min(planned, announced);
}

export function elapsedShare(window: PaceWindow, now: number): number | null {
  const early = earlyResetAt(window, now);
  return early === null ? normalElapsedShare(window, now) : plannedElapsedShare(window, early, now);
}

export function resetMarkersFor(
  window: ServerProviderUsageWindow,
  plan: UsageResetPlan | undefined,
  credits: ServerProviderResetCredits | undefined,
  now: number,
) {
  const normalPercent = normalRemainingPercent(window, now);
  if (normalPercent === null) return null;
  const marker = (at: number | null) => {
    if (at === null) return null;
    const percent = plannedPaceRemainingPercent(window, at, now);
    return percent === null ? null : { at, percent };
  };
  const planned = marker(plannedResetAt(window, plan, now, credits));
  const announced = marker(announcedResetAt(window, now));
  return planned || announced
    ? { planned, announced, normalPercent, both: !!planned && !!announced }
    : null;
}

export type ResetMarkers = NonNullable<ReturnType<typeof resetMarkersFor>>;

/** Separate coincident ticks, leaving the measured reset in place. */
export function resetTickOffset(markers: ResetMarkers, kind: "planned" | "announced") {
  const { planned, announced, normalPercent } = markers;
  const point = markers[kind];
  if (!point) return 0;
  const direction = normalPercent < 10 ? 1 : -1;
  const nearNormal = normalPercent - point.percent < 3;
  if (planned && announced && Math.abs(planned.percent - announced.percent) < 3) {
    const bothNear = normalPercent - Math.max(planned.percent, announced.percent) < 3;
    const earlier = announced.percent <= planned.percent ? "announced" : "planned";
    if (bothNear) {
      const farther = direction < 0 ? kind === earlier : kind !== earlier;
      return direction * (farther ? 14 : 7);
    }
    const nearStart = Math.min(planned.percent, announced.percent) < 5;
    if (nearStart) return kind === earlier ? 0 : 7;
    return kind === earlier ? -7 : 0;
  }
  return nearNormal ? direction * 7 : 0;
}

export function paceRemainingPercent(
  window: ServerProviderUsageWindow,
  now: number,
): number | null {
  const elapsed = elapsedShare(window, now);
  return elapsed === null ? null : Math.round((1 - elapsed) * 100);
}

export type LimitPace = "ahead" | "on" | "under";

export function paceOf(window: ServerProviderUsageWindow, now: number): LimitPace | null {
  const elapsed = elapsedShare(window, now);
  return elapsed === null ? null : paceOfShares(window.usedPercent, elapsed);
}

function paceOfShares(usedPercent: number, elapsed: number): LimitPace {
  const gap = usedPercent - elapsed * 100;
  if (gap > 5) return "ahead";
  if (gap < -5) return "under";
  return "on";
}

/** Presets for planning a reset credit, in hours from now. */
export const RESET_PLAN_PRESET_HOURS: readonly number[] = [1, 3, 7, 12, 24];

/**
 * Planned reset time inside this window, or null when the plan does not apply: only weekly
 * windows are planned, and a plan that has passed or falls after the real reset is ignored.
 */
export function plannedResetAt(
  window: ServerProviderUsageWindow,
  plan: UsageResetPlan | undefined,
  now: number,
  credits?: ServerProviderResetCredits,
): number | null {
  if (!plan || window.kind !== "weekly") return null;
  // A reset marks only the limit its credit refills: a Weekly credit not Weekly · Fable, and the reverse.
  // A plan whose credit is gone (used or expired) marks nothing instead of falling back to Weekly.
  const creditLabel = resetPlanCreditLabel(credits, plan.creditId);
  if (creditLabel === null || !resetCreditRefillsWindow(creditLabel, window)) return null;
  const resetsAt = resetMillis(window);
  const planned = Date.parse(plan.plannedAt);
  if (resetsAt === null || !Number.isFinite(planned) || planned <= now || planned > resetsAt) {
    return null;
  }
  if (plan.windowResetsAt !== undefined) {
    // A different reset time means the window rolled over or a credit was already used.
    const planWindow = Date.parse(plan.windowResetsAt);
    if (!Number.isFinite(planWindow) || Math.abs(planWindow - resetsAt) > RESET_PLAN_WINDOW_SLACK) {
      return null;
    }
  }
  return planned;
}

// Providers report a window's reset with some drift between readings.
const RESET_PLAN_WINDOW_SLACK = HOUR;
// Another device may have just replaced a passed plan; only clear plans that passed long ago.
const RESET_PLAN_CLEAR_AFTER = DAY;

/**
 * Whether a reset can be planned at this time: after now, no later than the window's reset and,
 * when known, no later than the credit's expiry.
 */
export function canPlanResetAt(
  window: ServerProviderUsageWindow,
  atMs: number,
  now: number,
  expiresAtMs: number | null = null,
): boolean {
  const resetsAt = resetMillis(window);
  return (
    resetsAt !== null &&
    Number.isFinite(atMs) &&
    atMs > now &&
    atMs <= resetsAt &&
    (expiresAtMs === null || atMs <= expiresAtMs)
  );
}

/** The plan to store for a reset at `atMs`, tied to this window so a later window ignores it. */
export function resetPlanAt(
  window: ServerProviderUsageWindow,
  atMs: number,
  creditId: string | undefined,
): UsageResetPlan {
  return {
    ...(creditId === undefined ? {} : { creditId }),
    plannedAt: DateTime.formatIso(DateTime.makeUnsafe(atMs)),
    ...(window.resetsAt === undefined ? {} : { windowResetsAt: window.resetsAt }),
  };
}

// The window effectively ends at the planned reset, so the quota left is spread up to it.
function plannedElapsedShare(
  window: ServerProviderUsageWindow,
  plannedAt: number,
  now: number,
): number | null {
  const resetsAt = resetMillis(window);
  if (resetsAt === null || window.windowDurationMins === undefined) return null;
  if (window.windowDurationMins <= 0 || plannedAt <= now || plannedAt > resetsAt) return null;
  const start = resetsAt - window.windowDurationMins * MINUTE;
  if (plannedAt <= start) return null;
  return Math.max(0, Math.min(1, (now - start) / (plannedAt - start)));
}

export function plannedPaceRemainingPercent(
  window: ServerProviderUsageWindow,
  plannedAt: number,
  now: number,
): number | null {
  const elapsed = plannedElapsedShare(window, plannedAt, now);
  return elapsed === null ? null : Math.round((1 - elapsed) * 100);
}

export function plannedPaceOf(
  window: ServerProviderUsageWindow,
  plannedAt: number,
  now: number,
): LimitPace | null {
  const elapsed = plannedElapsedShare(window, plannedAt, now);
  return elapsed === null ? null : paceOfShares(window.usedPercent, elapsed);
}

/** Whether any account has a 5-hour limit running now; the 5-hour views show only then. */
export function hasActiveSessionLimit(accounts: readonly LimitAccount[], now: number): boolean {
  return accounts.some((account) =>
    account.limits.windows.some(
      (window) => window.kind === "session" && showsLimitWindow(window, now),
    ),
  );
}

/** Whether a bar shows: every limit except a 5-hour one that is not running now. */
export function showsLimitWindow(window: ServerProviderUsageWindow, now: number): boolean {
  if (window.kind !== "session") return true;
  // Some providers (Antigravity) report an unused 5-hour window that always resets 5 h from now.
  if (window.usedPercent <= 0) return false;
  const resetsAt = resetMillis(window);
  return resetsAt !== null && resetsAt > now;
}

/** A pooled bar shows unless it is a 5-hour bar none of whose accounts has it running. */
export function showsPoolWindow(window: LimitPoolWindow, now: number): boolean {
  return window.kind !== "session" || window.members.some((m) => showsLimitWindow(m.window, now));
}

/** How far the measured burn rate may differ from the pace the reset allows and still count as on pace. */
export const RESET_PACE_TOLERANCE = 0.15;
// A burn rate over the first minutes of a window says little; leave the verdict out until an hour has passed.
const RESET_PACE_MIN_ELAPSED_HOURS = 1;

/** "ahead" spends faster than the pace to the reset allows; "behind" spends slower. */
export type ResetPaceStatus = "ahead" | "on" | "behind";

export const RESET_PACE_LABEL: Readonly<Record<ResetPaceStatus, string>> = {
  ahead: "Ahead",
  on: "On pace",
  behind: "Behind",
};

export const RESET_PACE_MEANING: Readonly<Record<ResetPaceStatus, string>> = {
  ahead: "Ahead: spending faster than the pace to the reset.",
  on: "On pace: spending about as fast as the pace to the reset.",
  behind: "Behind: spending slower than the pace to the reset.",
};

/** The % of the limit that may be spent per hour to last until the reset. */
export function pacePerHour(remainingPercent: number, hoursToReset: number): number | null {
  if (!Number.isFinite(remainingPercent) || !Number.isFinite(hoursToReset) || hoursToReset <= 0) {
    return null;
  }
  return Math.max(0, remainingPercent) / hoursToReset;
}

export function resetPaceStatus(burnPerHour: number, allowedPerHour: number): ResetPaceStatus {
  if (allowedPerHour <= 0) return burnPerHour > 0 ? "ahead" : "on";
  const ratio = burnPerHour / allowedPerHour;
  if (ratio > 1 + RESET_PACE_TOLERANCE) return "ahead";
  if (ratio < 1 - RESET_PACE_TOLERANCE) return "behind";
  return "on";
}

export function formatPacePerHour(ratePerHour: number): string {
  return `${ratePerHour.toFixed(2)} %/h`;
}

export interface PlannedResetPace {
  readonly hoursToReset: number;
  /** % per hour the remaining quota allows until the planned reset. */
  readonly ratePerHour: number;
  /** % per hour spent since the window began, or null before there is enough history. */
  readonly burnPerHour: number | null;
  readonly status: ResetPaceStatus | null;
}

/** Pace to a planned reset: remaining % / hours until it, compared with how fast the window has been spent. */
export function plannedResetPace(
  window: ServerProviderUsageWindow,
  plannedAt: number,
  now: number,
): PlannedResetPace | null {
  if (!Number.isFinite(plannedAt) || plannedAt <= now) return null;
  const hoursToReset = (plannedAt - now) / HOUR;
  const used = Math.max(0, Math.min(100, window.usedPercent));
  const ratePerHour = pacePerHour(100 - used, hoursToReset);
  if (ratePerHour === null) return null;
  const resetsAt = resetMillis(window);
  const duration = window.windowDurationMins;
  let burnPerHour: number | null = null;
  if (resetsAt !== null && duration !== undefined && duration > 0) {
    const elapsedHours = (now - (resetsAt - duration * MINUTE)) / HOUR;
    if (elapsedHours >= RESET_PACE_MIN_ELAPSED_HOURS) burnPerHour = used / elapsedHours;
  }
  return {
    hoursToReset,
    ratePerHour,
    burnPerHour,
    status: burnPerHour === null ? null : resetPaceStatus(burnPerHour, ratePerHour),
  };
}

/** "Tue 8 Dec" (English); `timeZone` defaults to the device's. */
export function formatResetDay(atMs: number, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(DateTime.toDateUtc(DateTime.makeUnsafe(atMs)));
  const value = (type: "weekday" | "day" | "month") =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("weekday")} ${value("day")} ${value("month")}`;
}

/** "9:00 AM" */
export function formatResetTime(atMs: number, timeZone?: string): string {
  return resetMarkerTime(atMs, timeZone).split(" ").slice(1).join(" ");
}

/** "Tue 8 Dec 9:00 AM" */
export function formatResetStamp(atMs: number, timeZone?: string): string {
  return `${formatResetDay(atMs, timeZone)} ${formatResetTime(atMs, timeZone)}`;
}

/** "Tue 9:00 AM" */
export function resetMarkerTime(atMs: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    ...(timeZone ? { timeZone } : {}),
  })
    .format(DateTime.toDateUtc(DateTime.makeUnsafe(atMs)))
    .replace(",", "")
    .replaceAll("\u202f", " ");
}

export function formatResetMarkerLabel(atMs: number, timeZone?: string): string {
  return `Reset ${resetMarkerTime(atMs, timeZone)}`;
}

type CreditWindow = Pick<ServerProviderUsageWindow, "id" | "kind" | "label">;

/** A weekly limit of one model. Older servers have no stable id for it and label it "Weekly · Fable". */
export function isModelWeeklyWindow(window: CreditWindow): boolean {
  return (
    window.kind === "weekly" &&
    (window.id.startsWith(SCOPED_WINDOW_PREFIX) || window.label.includes("·"))
  );
}

/**
 * Whether a banked reset credit with this label refills this usage window: a Weekly credit the weekly
 * bar, a Fable credit the Fable bar, a 5-hour credit the session bar and a Full credit both of those.
 */
function resetCreditRefillsWindow(creditLabel: string, window: CreditWindow): boolean {
  const weeklyBar = window.kind === "weekly" && !isModelWeeklyWindow(window);
  const label = creditLabel.toLowerCase();
  if (label.includes("fable")) {
    return isModelWeeklyWindow(window) && /fable/i.test(`${window.id} ${window.label}`);
  }
  if (label.includes("5-hour")) return window.kind === "session";
  if (label.includes("full")) return window.kind === "session" || weeklyBar;
  return weeklyBar;
}

/**
 * The label of the credit a plan uses: "" for a plan without a credit (the Weekly bar), null when
 * the plan names a credit that is no longer offered.
 */
function resetPlanCreditLabel(
  credits: ServerProviderResetCredits | undefined,
  creditId: string | undefined,
): string | null {
  // Without a known credit list the plan belongs to the plain Weekly bar.
  const options = credits?.options;
  if (creditId === undefined || options === undefined) return "";
  return options.find((option) => option.creditId === creditId)?.label ?? null;
}

/** The weekly window a planned reset with this credit would reset, or null when none applies. */
export function resetPlanTargetWindow<Window extends ServerProviderUsageWindow>(
  credits: ServerProviderResetCredits | undefined,
  creditId: string | undefined,
  windows: ReadonlyArray<Window>,
): (Window & { readonly resetsAt: string }) | null {
  const label = resetPlanCreditLabel(credits, creditId);
  if (label === null) return null;
  const target = windows.find(
    (window): window is Window & { readonly resetsAt: string } =>
      window.kind === "weekly" &&
      window.resetsAt !== undefined &&
      resetCreditRefillsWindow(label, window),
  );
  return target ?? null;
}

/** When the credit this plan uses stops being redeemable, in ms, or null when unknown. */
export function resetCreditExpiryMs(
  credits: ServerProviderResetCredits | undefined,
  creditId: string | undefined,
): number | null {
  if (!credits) return null;
  const expiries = (
    credits.options
      ? credits.options
          .filter((o) => (creditId === undefined ? o.availableCount > 0 : o.creditId === creditId))
          .map((o) => o.expiresAt)
      : [credits.nextExpiresAt]
  )
    .map((at) => (at === undefined ? Number.NaN : Date.parse(at)))
    .filter((at) => Number.isFinite(at));
  return expiries.length === 0 ? null : Math.min(...expiries);
}

/**
 * The default time for a planned reset: the middle of the billing period, never after the credit's
 * expiry or the window's own reset. Once that middle has passed it is the middle of what is left.
 */
export function midwayResetAt(
  window: ServerProviderUsageWindow,
  expiresAtMs: number | null,
  now: number,
): number | null {
  const resetsAt = resetMillis(window);
  if (resetsAt === null || resetsAt <= now) return null;
  const duration = window.windowDurationMins;
  const middle =
    duration !== undefined && duration > 0 ? resetsAt - (duration * MINUTE) / 2 : Number.NaN;
  const base = middle > now ? middle : now + (resetsAt - now) / 2;
  const limit = Math.min(resetsAt, expiresAtMs ?? Number.POSITIVE_INFINITY);
  if (limit <= now) return null;
  const at = Math.min(Math.ceil(base / MINUTE) * MINUTE, limit);
  return at > now ? at : null;
}

export interface SuggestedResetCredit {
  readonly creditId: string | undefined;
  readonly expiresAt: string;
}

/** Drops credits whose expiry has passed, so a remembered value never offers a dead credit. */
export function withoutExpiredResetCredits(
  credits: ServerProviderResetCredits,
  nowMs: number,
): ServerProviderResetCredits | undefined {
  const live = (expiresAt: string | undefined) =>
    expiresAt === undefined || Date.parse(expiresAt) > nowMs;
  if (!credits.options) return live(credits.nextExpiresAt) ? credits : undefined;
  const options = credits.options.filter((option) => live(option.expiresAt));
  const next = options.find((option) => option.creditId === credits.nextCreditId) ?? options[0];
  if (!next) return undefined;
  if (options.length === credits.options.length) return credits;
  return {
    availableCount: options.reduce((sum, option) => sum + option.availableCount, 0),
    ...(next.expiresAt ? { nextExpiresAt: next.expiresAt } : {}),
    nextCreditId: next.creditId,
    options,
    ...(credits.stale ? { stale: true } : {}),
  };
}

/** The credits to count and plan with: none the provider could not confirm, none that expired. */
export function usableResetCredits(
  credits: ServerProviderResetCredits | undefined,
  now: number,
): ServerProviderResetCredits | undefined {
  return !credits || credits.stale ? undefined : withoutExpiredResetCredits(credits, now);
}

/** Credits that expire before about halfway through the next window are worth using in this one. */
export function suggestedResetCredits(
  reported: ServerProviderResetCredits | undefined,
  window: ServerProviderUsageWindow,
  now: number,
): ReadonlyArray<SuggestedResetCredit> {
  const credits = usableResetCredits(reported, now);
  const resetsAt = resetMillis(window);
  if (!credits || window.kind !== "weekly" || resetsAt === null) return [];
  if (window.windowDurationMins === undefined || window.windowDurationMins <= 0) return [];
  const cutoff = resetsAt + (window.windowDurationMins * MINUTE) / 2;
  const candidates: SuggestedResetCredit[] = credits.options
    ? credits.options.flatMap((option) =>
        option.availableCount > 0 && option.expiresAt
          ? [{ creditId: option.creditId, expiresAt: option.expiresAt }]
          : [],
      )
    : credits.availableCount > 0 && credits.nextExpiresAt
      ? [{ creditId: credits.nextCreditId, expiresAt: credits.nextExpiresAt }]
      : [];
  return candidates.filter((credit) => {
    const expires = Date.parse(credit.expiresAt);
    return Number.isFinite(expires) && expires > now && expires < cutoff;
  });
}

/** Where a confirmed suggestion lands: halfway through what is left of the window, never past the credit's expiry. */
export function suggestedPlannedAt(
  suggestion: SuggestedResetCredit,
  window: ServerProviderUsageWindow,
  now: number,
): string | null {
  const resetsAt = resetMillis(window);
  const expires = Date.parse(suggestion.expiresAt);
  if (resetsAt === null || resetsAt <= now || !Number.isFinite(expires) || expires <= now) {
    return null;
  }
  const halfway = Math.ceil((now + (resetsAt - now) / 2) / MINUTE) * MINUTE;
  return DateTime.formatIso(DateTime.makeUnsafe(Math.min(halfway, expires, resetsAt)));
}

/** One plan write that also clears this account's plan or any plan whose time has passed. */
export function resetPlanPatch(
  plans: Readonly<Record<string, UsageResetPlan>>,
  accountKey: string,
  plan: UsageResetPlan | null,
  now: number,
): Record<string, UsageResetPlan | null> {
  const patch: Record<string, UsageResetPlan | null> = {};
  for (const [key, existing] of Object.entries(plans)) {
    if (!(Date.parse(existing.plannedAt) + RESET_PLAN_CLEAR_AFTER > now)) patch[key] = null;
  }
  patch[accountKey] = plan;
  return patch;
}
/** One redeemable reset as clients offer it; `input` already names the chosen credit. */
export interface ResetCreditChoice {
  readonly key: string;
  readonly summary: string;
  readonly actionLabel: string;
  readonly confirmDescription: string;
  readonly availableCount: number;
  readonly input: ProviderConsumeResetCreditInput;
}

export type ResetCountdown =
  | { readonly kind: "now" }
  | { readonly kind: "momentarily" }
  | { readonly kind: "in"; readonly ms: number };

/** Null without a reset time, and from a minute after it: the next one is not known until a new read. */
export function resetCountdown(
  window: ServerProviderUsageWindow,
  now: number,
): ResetCountdown | null {
  const resetsAt = resetMillis(window);
  if (resetsAt === null) return null;
  if (resetsAt <= now) return now - resetsAt < MINUTE ? { kind: "now" } : null;
  if (resetsAt - now < MINUTE) return { kind: "momentarily" };
  return { kind: "in", ms: resetsAt - now };
}

export const USAGE_LIMITS_COMMAND = {
  name: "usage-limits",
  description: "Show this provider's usage limits",
} satisfies ServerProviderSlashCommand;

export function isUsageLimitsCommand(prompt: string): boolean {
  return prompt.trim().toLowerCase() === "/usage-limits";
}

// A hub that could not be read may route any driver. An HTTP quota source never lists accounts
// here, so its failure says nothing about which providers have limits.
const unreadableHub = (source: UsageLimitSourceSnapshots[number]) =>
  source.kind === "cliproxy" && source.error !== undefined && source.accounts.length === 0;

export function hasProviderUsageLimits(
  driver: ServerProvider["driver"],
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
): boolean {
  return (
    providersWithLimits(providers).some((provider) => provider.driver === driver) ||
    sources.some(
      (source) =>
        source.accounts.some((account) => account.driver === driver) || unreadableHub(source),
    )
  );
}

export function sameUsageLimitCommandCoverage(
  previous: UsageLimitSourceSnapshots,
  next: UsageLimitSourceSnapshots,
): boolean {
  const coverage = (sources: UsageLimitSourceSnapshots) =>
    new Set(
      sources.flatMap((source) =>
        unreadableHub(source) ? ["*"] : source.accounts.map((account) => String(account.driver)),
      ),
    );
  const before = coverage(previous);
  const after = coverage(next);
  return before.size === after.size && [...before].every((driver) => after.has(driver));
}

/** Advertise on workspace catalogs too, which replace the global command list. */
export function withUsageLimitsCommands(
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
): ServerProvider[] {
  const supportedDrivers = new Set([
    ...providersWithLimits(providers).map((provider) => provider.driver),
    ...sources.flatMap((source) => source.accounts.map((account) => account.driver)),
  ]);
  const unreadableSource = sources.some(unreadableHub);
  return providers.map((provider) => {
    if (!unreadableSource && !supportedDrivers.has(provider.driver)) return provider;
    const commands = (items: readonly ServerProviderSlashCommand[]) => [
      ...items.filter((command) => command.name !== USAGE_LIMITS_COMMAND.name),
      USAGE_LIMITS_COMMAND,
    ];
    return {
      ...provider,
      slashCommands: commands(provider.slashCommands),
      ...(provider.workspaceSnapshots
        ? {
            workspaceSnapshots: provider.workspaceSnapshots.map((snapshot) => ({
              ...snapshot,
              slashCommands: commands(snapshot.slashCommands),
            })),
          }
        : {}),
    };
  });
}

/** The hubs an instance sends its requests through: those whose address is its endpoint. */
export function instanceHubs(
  provider: ServerProvider,
  sources: UsageLimitSourceSnapshots,
): UsageLimitSourceSnapshots {
  const endpoint = provider.auth.endpoint;
  return endpoint === undefined ? [] : sources.filter((source) => source.origin === endpoint);
}

/** The hub accounts that serve a model: those that list it, else every account of the driver. */
export function hubRoutes(
  sources: UsageLimitSourceSnapshots,
  driver: ServerProvider["driver"],
  model: string | null,
): (account: UsageLimitSourceAccount) => boolean {
  // Claude Code's 1M-context suffix is not part of the model id a hub routes.
  const full = model?.replace(/\[1m\]$/i, "");
  // The hub routes a thinking suffix such as "gpt-5.2(high)" by its base model when one lists it.
  const base = full?.replace(/\([^)]*\)$/, "");
  const lists = (id: string | undefined) =>
    sources.some((source) => source.accounts.some((account) => account.models?.includes(id ?? "")));
  const slug = lists(base) ? base : full;
  const listed = (account: UsageLimitSourceAccount) =>
    slug !== undefined && account.models?.includes(slug) === true;
  const serving = new Set(
    sources.flatMap((source) => source.accounts.filter(listed).map((account) => account.driver)),
  );
  // Model ids such as "opus" are aliases no hub lists, so no listing falls back to the driver.
  if (serving.size === 0)
    return (account) => account.driver === driver && account.models?.length !== 0;
  // An account whose model list was unreadable may serve the model too.
  return (account) =>
    account.models ? listed(account) : serving.has(account.driver) || account.driver === driver;
}

export function collectProviderUsageLimits(
  instanceId: ProviderInstanceId,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
  model: string | null = null,
): UsageLimitsReport | null {
  const selected = providers.find((provider) => provider.instanceId === instanceId);
  if (!selected) return null;
  // Only an instance sent to a hub is known to reach the accounts that hub routes its model to.
  const hubs = instanceHubs(selected, sources);
  const routes =
    hubs.length > 0
      ? hubRoutes(hubs, selected.driver, model)
      : (account: UsageLimitSourceAccount) => account.driver === selected.driver;
  const shownHubs = hubs.length > 0 ? hubs : sources;
  const drivers = new Set(
    shownHubs.flatMap((source) => source.accounts.filter(routes).map((account) => account.driver)),
  );
  if (drivers.size === 0) drivers.add(selected.driver);
  if (![...drivers].some((driver) => hasProviderUsageLimits(driver, providers, sources))) {
    return null;
  }
  const resolveKey = accountKeyResolver([
    ...providers.filter((provider) => provider.enabled).map(nativeReport),
    ...sources.flatMap((source) => source.accounts),
  ]);
  // Behind a hub, a local login counts only when it is one of the accounts the hub routes to.
  const routedKeys =
    hubs.length > 0
      ? new Set(hubs.flatMap((source) => source.accounts.filter(routes).map(resolveKey)))
      : null;
  type NativeSnapshot = { provider: ServerProvider; limits: ServerProviderUsageLimits };
  const nativeByAccount = new Map<
    string,
    { usage: NativeSnapshot; credits: NativeSnapshot | null }
  >();
  for (const provider of providersWithLimits(providers)) {
    if (!drivers.has(provider.driver) || !provider.usageLimits) continue;
    const accountKey = resolveKey(nativeReport(provider));
    if (routedKeys && (accountKey === null || !routedKeys.has(accountKey))) continue;
    const snapshot = { provider, limits: provider.usageLimits };
    const key = accountKey ?? `instance:${provider.instanceId}`;
    const previous = nativeByAccount.get(key);
    const previousUsable = previous ? limitsNotice(previous.usage.limits) === null : false;
    const usable = limitsNotice(snapshot.limits) === null;
    const providerWins =
      !previous ||
      (usable && !previousUsable) ||
      (usable === previousUsable &&
        Date.parse(snapshot.limits.checkedAt) > Date.parse(previous.usage.limits.checkedAt));
    const previousCredit = previous?.credits;
    const credits =
      snapshot.limits.resetCredits &&
      (!previousCredit ||
        Date.parse(snapshot.limits.checkedAt) > Date.parse(previousCredit.limits.checkedAt))
        ? snapshot
        : (previousCredit ?? null);
    nativeByAccount.set(key, {
      usage: providerWins ? snapshot : previous.usage,
      credits,
    });
  }
  const native = [...nativeByAccount.values()];
  const nativeAccountKeys = new Set(
    native.flatMap(({ usage: { provider, limits } }) => {
      const key = resolveKey(nativeReport(provider));
      return key && limits.windows.length && !limits.unavailable ? [key] : [];
    }),
  );
  const accounts: Array<UsageLimitsReport["accounts"][number]> = [];
  const notices: string[] = [];
  for (const {
    usage: { provider, limits },
    credits,
  } of native) {
    const key = resolveKey(nativeReport(provider));
    // Only a hub this instance reaches may redeem a credit for its thread.
    const hubCredits = shownHubs
      .flatMap((source) => source.accounts.map((account) => ({ source, account })))
      .filter(
        ({ account }) =>
          key !== null &&
          resolveKey(account) === key &&
          account.usageLimits.resetCredits &&
          !limitsNotice(account.usageLimits),
      )
      .sort(
        (a, b) =>
          Date.parse(b.account.usageLimits.checkedAt) - Date.parse(a.account.usageLimits.checkedAt),
      )[0];
    const hubCreditId = hubCredits?.account.usageLimits.resetCredits?.nextCreditId;
    const showHubCredits =
      hubCredits &&
      (!credits ||
        Date.parse(hubCredits.account.usageLimits.checkedAt) >
          Date.parse(credits.limits.checkedAt));
    const shownCredits = showHubCredits
      ? hubCredits.account.usageLimits.resetCredits
      : credits?.limits.resetCredits;
    const orderedLimits = withOrderedWindows(provider.driver, limits);
    accounts.push({
      id: provider.instanceId,
      driver: provider.driver,
      label: `${provider.displayName?.trim() || String(provider.driver)} [${provider.instanceId}]`,
      ...(provider.auth.label ? { plan: provider.auth.label } : {}),
      instanceId: provider.instanceId,
      resetCreditInput:
        hubCreditId && hubCredits
          ? {
              sourceId: hubCredits.source.id,
              accountId: hubCredits.account.id,
              creditId: hubCreditId,
            }
          : { instanceId: credits?.provider.instanceId ?? provider.instanceId },
      ...(provider.displayName ? { displayName: provider.displayName } : {}),
      ...(provider.accentColor ? { accentColor: provider.accentColor } : {}),
      ...(provider.auth.email ? { email: provider.auth.email } : {}),
      limits: shownCredits ? { ...orderedLimits, resetCredits: shownCredits } : orderedLimits,
    });
  }
  for (const source of shownHubs) {
    const matching = source.accounts.filter(routes);
    for (const account of matching) {
      const key = resolveKey(account);
      if (key && nativeAccountKeys.has(key)) continue;
      accounts.push({
        id: `${source.id}:${account.id}`,
        driver: account.driver,
        label: `${source.label} · ${hubAccountName(account)}`,
        sourceLabel: "CLI Proxy",
        ...(account.usageLimits.resetCredits?.nextCreditId
          ? {
              resetCreditInput: {
                sourceId: source.id,
                accountId: account.id,
                creditId: account.usageLimits.resetCredits.nextCreditId,
              },
            }
          : {}),
        ...(account.plan ? { plan: account.plan } : {}),
        ...(account.email ? { email: account.email } : {}),
        limits: withOrderedWindows(account.driver, account.usageLimits),
      });
    }
    if (source.error && (matching.length > 0 || source.accounts.length === 0)) {
      notices.push(`${source.label}: ${source.error}`);
    }
  }
  return { createdAt: DateTime.formatIso(DateTime.makeUnsafe(now)), accounts, notices };
}

/** Include routing context so equal balances on separate accounts are distinguishable. */
export function resetCreditAccountLabel(account: LimitAccount): string {
  return [
    ...new Set(
      [
        account.displayName ?? String(account.driver),
        account.email,
        account.redeem
          ? `${"instanceId" in account.redeem.input ? account.redeem.input.instanceId : account.redeem.input.accountId} @ ${account.redeem.environmentId}`
          : account.key,
        account.sourceLabel,
        ...account.environments.map((environment) => environment.label),
      ].filter((part): part is string => Boolean(part)),
    ),
  ].join(" · ");
}

export function resetCreditSummaryLines(
  credits: ServerProviderResetCredits,
  now: number,
): readonly string[] {
  const expiry = (at: string | undefined) => {
    const timestamp = at === undefined ? NaN : Date.parse(at);
    if (!Number.isFinite(timestamp)) return "expiry unknown";
    return timestamp <= now
      ? "expired; refresh usage"
      : `expires ${DateTime.formatIso(DateTime.makeUnsafe(timestamp))}`;
  };
  if (credits.options?.length)
    return credits.options.map(
      (option) => `${option.label}: ${option.availableCount} left · ${expiry(option.expiresAt)}`,
    );
  return [`${credits.availableCount} reset credits · ${expiry(credits.nextExpiresAt)}`];
}

/**
 * The banked reset credits that would refill one usage bar, for the count badge on it: a Weekly
 * credit on the weekly bar, a Fable credit on the Fable bar, a 5-hour credit on the session bar and
 * a Full credit on both. Credits without a breakdown count on the weekly bar.
 */
export function resetCreditCountForWindow(
  reported: ServerProviderResetCredits | undefined,
  window: CreditWindow,
  now: number,
): number {
  const credits = usableResetCredits(reported, now);
  if (!credits) return 0;
  if (!credits.options) {
    return window.kind === "weekly" && !isModelWeeklyWindow(window) ? credits.availableCount : 0;
  }
  return credits.options.reduce(
    (total, option) =>
      resetCreditRefillsWindow(option.label, window) ? total + option.availableCount : total,
    0,
  );
}

/** `resetCreditCountForWindow` summed over the accounts pooled into one bar. */
export function poolWindowResetCredits(window: LimitPoolWindow, now: number): number {
  return window.members.reduce(
    (total, { account, window: member }) =>
      total + resetCreditCountForWindow(account.limits.resetCredits, member, now),
    0,
  );
}
