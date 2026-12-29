import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageBudgetStatus } from "@t3tools/contracts/usageBudget";
import {
  holdsChainBudget,
  pickUsageBudgetStatus,
  usageBudgetLimit,
  usageBudgetPatch,
  usageBudgetStatusInput,
  usageBudgetSummary,
} from "@t3tools/client-runtime/state/usage-budget";
import {
  parsePercentLimit,
  percentLimitInputText,
  USAGE_BUDGET_PRESETS,
  type UsageBudgetScope,
  usageBudgetKey,
} from "@t3tools/shared/usageBudget";
import { useState } from "react";
import { View } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { T, useGT, useMessages } from "gt-react-native";

/** The server keeps budgets for every device; they only warn and never block a turn. */
function useUsageBudget(environmentId: EnvironmentId, scope: UsageBudgetScope, id: string) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const budgets = settings?.usageBudgets ?? {};

  return {
    ownLimit: budgets[usageBudgetKey(scope, id)]?.limitPercent ?? null,
    budgets,
    supported: config?.environment.capabilities.usageBudgets === true,
    canWrite,
    busy,
    failed,
    /** A chain's budget lives under its root thread, which only the server status names. */
    save: async (patch: ReturnType<typeof usageBudgetPatch>) => {
      if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return false;
      setBusy(true);
      setFailed(false);
      const result = await update({
        environmentId,
        input: { patch: { usageBudgets: patch } },
      });
      setBusy(false);
      setFailed(result._tag !== "Success");
      return result._tag === "Success";
    },
  };
}

/** The budget bar and its actions, or just "Set budget" when none is set. Renders nothing on a server without budgets. */
export function UsageBudget(props: {
  readonly environmentId: EnvironmentId;
  readonly scope: UsageBudgetScope;
  readonly id: string;
  /** Show "Set budget" while none is set; a list row offers it only where it already has a bar. */
  readonly offerSet?: boolean;
}) {
  const budget = useUsageBudget(props.environmentId, props.scope, props.id);
  if (!budget.supported) return null;
  // A list shows a chain's meter once, on its live head, wherever the budget was saved.
  if (props.offerSet === false && props.scope === "thread") {
    if (!Object.keys(budget.budgets).some((key) => key.startsWith("thread:"))) return null;
    return <ChainHeadBudget environmentId={props.environmentId} id={props.id} budget={budget} />;
  }
  if (budget.ownLimit === null && !(budget.canWrite && (props.offerSet ?? true))) return null;
  return (
    <UsageBudgetBody
      environmentId={props.environmentId}
      scope={props.scope}
      id={props.id}
      budget={budget}
    />
  );
}

function ChainHeadBudget(props: {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly budget: ReturnType<typeof useUsageBudget>;
}) {
  const result = useAtomValue(
    serverEnvironment.usageBudgetStatus({ environmentId: props.environmentId, input: {} }),
  );
  if (
    !holdsChainBudget(
      AsyncResult.getOrElse(result, () => null),
      props.id,
    )
  )
    return null;
  return (
    <UsageBudgetBody
      environmentId={props.environmentId}
      scope="thread"
      id={props.id}
      budget={props.budget}
    />
  );
}

function UsageBudgetBody(props: {
  readonly environmentId: EnvironmentId;
  readonly scope: UsageBudgetScope;
  readonly id: string;
  readonly budget: ReturnType<typeof useUsageBudget>;
}) {
  const gt = useGT();
  const { budgets, canWrite, busy, failed, save } = props.budget;
  const result = useAtomValue(
    serverEnvironment.usageBudgetStatus({
      environmentId: props.environmentId,
      input: usageBudgetStatusInput(props.scope, props.id),
    }),
  );
  const status = pickUsageBudgetStatus(
    AsyncResult.getOrElse(result, () => null),
    props.scope,
  );
  // A chain stores its budget under its root thread; the status names it.
  const key = status?.key ?? usageBudgetKey(props.scope, props.id);
  const limit = usageBudgetLimit(budgets, key, status);
  // Until the status names the chain root, a save would land under the wrong key.
  const ready = props.scope === "project" || status !== null;
  const [editing, setEditing] = useState(false);
  const noun = props.scope === "thread" ? "budget" : "weekly budget";

  return (
    <View className="gap-1.5">
      <BudgetMeter scope={props.scope} status={status} limit={limit} />
      {editing ? (
        <BudgetEditor
          initial={limit}
          busy={busy}
          onCancel={() => setEditing(false)}
          onSave={async (next) => {
            if (await save(usageBudgetPatch(key, next, status))) setEditing(false);
          }}
        />
      ) : canWrite ? (
        // -ml-3.5 offsets the compact text button so its label starts at the row title (measured on Android).
        <View className="-ml-3.5 flex-row items-center gap-2">
          <Button
            tone="text"
            size="compact"
            label={limit === null ? gt`Set ${{ noun }}` : gt`Change`}
            disabled={busy || !ready}
            onPress={() => setEditing(true)}
          />
          {limit === null ? null : (
            <Button
              tone="text"
              size="compact"
              label={gt`Clear`}
              disabled={busy || !ready}
              onPress={() => void save(usageBudgetPatch(key, null, status))}
            />
          )}
        </View>
      ) : null}
      {failed ? (
        <Text className="text-sm text-danger-foreground">
          <T>Could not save the budget.</T>
        </Text>
      ) : null}
    </View>
  );
}

function BudgetMeter(props: {
  readonly scope: UsageBudgetScope;
  readonly status: UsageBudgetStatus | null;
  readonly limit: number | null;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const summary = usageBudgetSummary(props.scope, props.status, props.limit, resolveMessage);
  const fill = summary.leftRatio === null ? 0 : Math.round(summary.leftRatio * 100);
  const label =
    props.limit === null ? gt`Usage` : props.scope === "thread" ? gt`Budget` : gt`Weekly budget`;
  // Non-breaking spaces keep "· this week" together, so a narrow row wraps before it, not inside it.
  const detail = summary.detail ? summary.detail.replace(/ /g, " ") : summary.detail;
  const text = [summary.text, detail].filter(Boolean).join(" · ");
  return (
    <View className="gap-1">
      {/* Wraps the summary onto its own left-aligned line when a narrow row cannot fit both. */}
      <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
        <Text className="text-sm text-foreground-muted">{label}</Text>
        <Text
          className={cn(
            "max-w-full text-sm tabular-nums",
            summary.level === "over"
              ? "font-t3-medium text-danger-foreground"
              : summary.level === "near"
                ? "font-t3-medium text-warning-foreground"
                : "text-foreground",
          )}
        >
          {text}
          {summary.level === "over" ? gt` · over` : summary.level === "near" ? gt` · near` : ""}
        </Text>
      </View>
      {summary.leftRatio === null ? null : (
        <View className="h-1.5 flex-row overflow-hidden rounded-full bg-subtle">
          <View
            className={
              summary.level === "over"
                ? "h-full rounded-full bg-red-500"
                : summary.level === "near"
                  ? "h-full rounded-full bg-amber-500"
                  : "h-full rounded-full bg-foreground"
            }
            style={{ flex: fill }}
          />
          <View style={{ flex: 100 - fill }} />
        </View>
      )}
    </View>
  );
}

function BudgetEditor(props: {
  readonly initial: number | null;
  readonly busy: boolean;
  readonly onSave: (limitPercent: number) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [text, setText] = useState(
    props.initial === null ? "" : percentLimitInputText(props.initial),
  );
  const parsed = parsePercentLimit(text);
  return (
    <View className="gap-2">
      <AppTextInput
        accessibilityLabel={gt`Budget as a percent of the weekly limit, such as 5%`}
        placeholder="e.g. 5%"
        value={text}
        onChangeText={setText}
        keyboardType="decimal-pad"
        autoCapitalize="none"
        autoCorrect={false}
        className="min-h-10 py-2"
      />
      <View className="flex-row flex-wrap items-center gap-2">
        {USAGE_BUDGET_PRESETS.map((preset) => (
          <Button
            key={preset}
            tone="secondary"
            size="compact"
            label={preset}
            onPress={() => setText(preset)}
          />
        ))}
      </View>
      <View className="flex-row items-center gap-2">
        <Button
          tone="primary"
          size="compact"
          label={gt`Save`}
          disabled={props.busy || parsed === null}
          onPress={() => parsed !== null && props.onSave(parsed)}
        />
        <Button tone="text" size="compact" label={gt`Cancel`} onPress={props.onCancel} />
      </View>
    </View>
  );
}
