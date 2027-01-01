import { useAtomValue } from "@effect/atom-react";
import {
  createComputeClaimEnvironmentAtoms,
  createComputeClaimRowsAtom,
  makeComputeClaimEnvironmentKey,
} from "@t3tools/client-runtime/state/compute-claim";
import {
  claimJobKey,
  claimOverdueBy,
  claimsForThread,
  formatClaimClock,
  formatClaimElapsed,
  formatClaimResources,
  type DisplayClaim,
} from "@t3tools/client-runtime/state/compute-claim-view";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { T, Var, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { UsageMeter } from "../../components/ui/UsageMeter";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useEnvironmentConnection } from "../../state/presentation";
import { environmentThreadShells } from "../../state/threads";
import { useNowMinuteMs } from "../../lib/clock";

const compute = createComputeClaimEnvironmentAtoms(connectionAtomRuntime);
const claimRowsAtom = createComputeClaimRowsAtom({
  snapshotsAtom: compute.snapshots,
  threadShellsAtom: environmentThreadShells.quietThreadShellsAtom,
});

type Row = Pick<EnvironmentThreadShell, "environmentId" | "id" | "connectionPhase">;

export function ThreadComputeClaim({ thread }: { readonly thread: Row }) {
  const { connection } = useEnvironmentConnection(thread.environmentId);
  // A subagent has no row, so its claim shows on the row that stands for it.
  const rows = useAtomValue(claimRowsAtom(thread.environmentId));
  const jobs = useAtomValue(
    compute.snapshots(makeComputeClaimEnvironmentKey([thread.environmentId])),
    (entries) => {
      const matches = claimsForThread(entries[0]?.snapshot ?? null, thread.id, rows);
      return matches.length ? matches : null;
    },
  );
  if (!jobs || connection?.phase !== "connected") return null;
  // List cells are recycled. A different thread or a new job starts collapsed.
  return jobs.map((job) => (
    <ClaimTag
      key={JSON.stringify([thread.environmentId, thread.id, claimJobKey(job)])}
      job={job}
      multiple={jobs.length > 1}
    />
  ));
}

function ClaimTag({ job, multiple }: { job: DisplayClaim; multiple: boolean }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const overdue = claimOverdueBy(job.etaAt, useNowMinuteMs());
  const duration = overdue && !job.unconfirmed ? gt`${{ overdue }} overdue` : overdue;
  return (
    <View className={job.unconfirmed ? "px-4 opacity-75" : "px-4"}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={(event) => {
          event.stopPropagation();
          setExpanded((open) => !open);
        }}
        hitSlop={6}
        className="flex-row items-center gap-1 self-start rounded-sm px-2 py-1 active:opacity-70"
      >
        <SymbolView name="cpu" size={14} tintColorClassName="accent-icon-muted" />
        <Text className="shrink text-xs text-foreground-muted">
          {job.unconfirmed ? <T>Past its planned end, may be done</T> : <T>Compute claim</T>}
          {multiple ? ` · ${job.owner}` : null}
          {duration ? ` · ${duration}` : null}
        </Text>
        <SymbolView
          name={expanded ? "chevron.down" : "chevron.right"}
          size={11}
          tintColorClassName="accent-icon-muted"
        />
      </Pressable>
      {expanded ? <ComputeClaimDetails job={job} /> : null}
    </View>
  );
}

function ComputeClaimDetails({ job }: { readonly job: DisplayClaim }) {
  const gt = useGT();
  const now = useNowMinuteMs();
  const overdue = claimOverdueBy(job.etaAt, now);
  return (
    <View className="gap-1.5 px-2 pb-2">
      <View className="flex-row items-baseline justify-between gap-2">
        <Text className="min-w-0 flex-1 text-xs font-t3-medium text-foreground">
          {job.what || job.owner}
        </Text>
        {job.progress !== undefined && (
          <Text className="text-xs font-t3-medium text-foreground tabular-nums">
            <T>
              <Var>{job.progress}</Var>% complete
            </T>
          </Text>
        )}
      </View>
      {job.progress !== undefined && <UsageMeter value={job.progress} />}
      <Text className="text-xs text-foreground-muted">{formatClaimResources(job)}</Text>
      <View className="flex-row flex-wrap items-center justify-between gap-1">
        <View className="flex-row flex-wrap items-center gap-1">
          <SymbolView name="clock" size={13} tintColorClassName="accent-icon-muted" />
          <Text className="text-xs text-foreground-muted tabular-nums">
            {formatClaimClock(job.startedAt)}
          </Text>
          <SymbolView name="arrow.right" size={12} tintColorClassName="accent-icon-muted" />
          <Text className="text-xs text-foreground-muted tabular-nums">
            {formatClaimClock(job.etaAt)} {overdue ? gt`${{ overdue }} overdue` : <T>est.</T>}
          </Text>
        </View>
        {!job.unconfirmed && (
          <Text className="text-xs text-foreground tabular-nums">
            <T>
              <Var>{formatClaimElapsed(job.startedAt, now)}</Var> elapsed
            </T>
          </Text>
        )}
      </View>
    </View>
  );
}
