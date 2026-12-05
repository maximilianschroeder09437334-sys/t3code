import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope, type EnvironmentId } from "@t3tools/contracts";
import {
  budgetStatus,
  parseTokenLimit,
  tokenLimitInputText,
  USAGE_BUDGET_PRESETS,
  type UsageBudgetScope,
  usageBudgetInput,
  usageBudgetKey,
  usageBudgetTotal,
} from "@t3tools/shared/usageBudget";
import { formatTokens } from "@t3tools/shared/usageFormat";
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
  const key = usageBudgetKey(scope, id);

  const save = async (limitTokens: number | null) => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return false;
    setBusy(true);
    setFailed(false);
    const result = await update({
      environmentId,
      input: {
        patch: { usageBudgets: { [key]: limitTokens === null ? null : { limitTokens } } },
      },
    });
    setBusy(false);
    setFailed(result._tag !== "Success");
    return result._tag === "Success";
  };

  return {
    limit: (settings?.usageBudgets ?? {})[key]?.limitTokens ?? null,
    supported: config?.environment.capabilities.usageBudgets === true,
    canWrite,
    busy,
    failed,
    save,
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
  const { limit, supported, canWrite, busy, failed, save } = useUsageBudget(
    props.environmentId,
    props.scope,
    props.id,
  );
  const [editing, setEditing] = useState(false);
  if (!supported || (limit === null && !(canWrite && (props.offerSet ?? true)))) return null;
  const noun = props.scope === "thread" ? "budget" : "7-day budget";

  return (
    <View className="gap-1.5">
      {limit === null ? null : (
        <BudgetMeter
          environmentId={props.environmentId}
          scope={props.scope}
          id={props.id}
          limit={limit}
        />
      )}
      {editing ? (
        <BudgetEditor
          initial={limit}
          busy={busy}
          onCancel={() => setEditing(false)}
          onSave={async (next) => {
            if (await save(next)) setEditing(false);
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
              onPress={() => void save(null)}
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
  readonly environmentId: EnvironmentId;
  readonly scope: UsageBudgetScope;
  readonly id: string;
  readonly limit: number;
}) {
  // The window start is floored to the hour, so a render-time clock is stable enough.
  const [now] = useState(() => Date.now());
  const usage = useAtomValue(
    serverEnvironment.chatUsage({
      environmentId: props.environmentId,
      input: usageBudgetInput(props.scope, props.id, now),
    }),
  );
  const read = AsyncResult.getOrElse(usage, () => null);
  const total = read === null ? null : usageBudgetTotal(read, props.scope, props.id);
  const status = total === null ? null : budgetStatus(total, props.limit);
  const fill = status === null ? 0 : Math.min(100, Math.round(status.ratio * 100));
  const label = props.scope === "thread" ? "Budget" : "7-day budget";
  return (
    <View className="gap-1">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="text-sm text-foreground">{label}</Text>
        <Text
          className={
            status?.level === "over"
              ? "text-sm font-t3-medium tabular-nums text-danger-foreground"
              : status?.level === "near"
                ? "text-sm font-t3-medium tabular-nums text-warning-foreground"
                : "text-sm tabular-nums text-foreground-muted"
          }
        >
          {total === null ? "…" : `${formatTokens(total)} of ${formatTokens(props.limit)} tokens`}
          {status?.level === "over" ? " · over" : status?.level === "near" ? " · near" : ""}
        </Text>
      </View>
      <View className="h-1.5 flex-row overflow-hidden rounded-full bg-subtle">
        <View
          className={
            status?.level === "over"
              ? "h-full rounded-full bg-red-500"
              : status?.level === "near"
                ? "h-full rounded-full bg-amber-500"
                : "h-full rounded-full bg-foreground"
          }
          style={{ flex: fill }}
        />
        <View style={{ flex: 100 - fill }} />
      </View>
    </View>
  );
}

function BudgetEditor(props: {
  readonly initial: number | null;
  readonly busy: boolean;
  readonly onSave: (limitTokens: number) => void;
  readonly onCancel: () => void;
}) {
  const [text, setText] = useState(
    props.initial === null ? "" : tokenLimitInputText(props.initial),
  );
  const parsed = parseTokenLimit(text);
  return (
    <View className="gap-2">
      <AppTextInput
        accessibilityLabel="Token budget, such as 500k or 2M"
        placeholder="e.g. 2M"
        value={text}
        onChangeText={setText}
        keyboardType="default"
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
