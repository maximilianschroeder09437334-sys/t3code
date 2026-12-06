import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type UsageBudgetStatus,
} from "@t3tools/contracts";
import {
  pickUsageBudgetStatus,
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
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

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
    save: async (key: string, limitPercent: number | null) => {
      if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return false;
      setBusy(true);
      setFailed(false);
      const result = await update({
        environmentId,
        input: {
          patch: { usageBudgets: { [key]: limitPercent === null ? null : { limitPercent } } },
        },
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
  if (
    !budget.supported ||
    (budget.ownLimit === null && !(budget.canWrite && (props.offerSet ?? true)))
  ) {
    return null;
  }
  return (
    <UsageBudgetBody
      environmentId={props.environmentId}
      scope={props.scope}
      id={props.id}
      budget={budget}
    />
  );
}

function UsageBudgetBody(props: {
  readonly environmentId: EnvironmentId;
  readonly scope: UsageBudgetScope;
  readonly id: string;
  readonly budget: ReturnType<typeof useUsageBudget>;
}) {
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
  const limit = budgets[key]?.limitPercent ?? null;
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
            if (await save(key, next)) setEditing(false);
          }}
        />
      ) : canWrite ? (
        <View className="flex-row items-center gap-2">
          <Button
            tone="text"
            size="compact"
            label={limit === null ? `Set ${noun}` : "Change"}
            disabled={busy}
            onPress={() => setEditing(true)}
          />
          {limit === null ? null : (
            <Button
              tone="text"
              size="compact"
              label="Clear"
              disabled={busy}
              onPress={() => void save(key, null)}
            />
          )}
        </View>
      ) : null}
      {failed ? (
        <Text className="text-sm text-danger-foreground">Could not save the budget.</Text>
      ) : null}
    </View>
  );
}

function BudgetMeter(props: {
  readonly scope: UsageBudgetScope;
  readonly status: UsageBudgetStatus | null;
  readonly limit: number | null;
}) {
  const summary = usageBudgetSummary(props.scope, props.status, props.limit);
  const fill = summary.ratio === null ? 0 : Math.min(100, Math.round(summary.ratio * 100));
  const label =
    props.limit === null ? "Usage" : props.scope === "thread" ? "Budget" : "Weekly budget";
  const text = [summary.text, summary.detail].filter(Boolean).join(" · ");
  return (
    <View className="gap-1">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="text-sm text-foreground">{label}</Text>
        <Text
          className={
            summary.level === "over"
              ? "text-sm font-t3-medium tabular-nums text-danger-foreground"
              : summary.level === "near"
                ? "text-sm font-t3-medium tabular-nums text-warning-foreground"
                : "text-sm tabular-nums text-foreground-muted"
          }
        >
          {text}
          {summary.level === "over" ? " · over" : summary.level === "near" ? " · near" : ""}
        </Text>
      </View>
      {summary.ratio === null ? null : (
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
  const [text, setText] = useState(
    props.initial === null ? "" : percentLimitInputText(props.initial),
  );
  const parsed = parsePercentLimit(text);
  return (
    <View className="gap-2">
      <AppTextInput
        accessibilityLabel="Budget as a percent of the weekly limit, such as 5%"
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
          label="Save"
          disabled={props.busy || parsed === null}
          onPress={() => parsed !== null && props.onSave(parsed)}
        />
        <Button tone="text" size="compact" label="Cancel" onPress={props.onCancel} />
      </View>
    </View>
  );
}
