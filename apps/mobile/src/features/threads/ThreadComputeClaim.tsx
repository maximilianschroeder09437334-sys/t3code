import { useAtomValue } from "@effect/atom-react";
import {
  createComputeClaimEnvironmentAtoms,
  createComputeClaimRowsAtom,
  makeComputeClaimEnvironmentKey,
} from "@t3tools/client-runtime/state/compute-claim";
import {
  claimsForThread,
  formatClaimClock,
  formatClaimElapsed,
  formatClaimResources,
} from "@t3tools/client-runtime/state/compute-claim-view";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ComputeClaimHolder } from "@t3tools/contracts/computeClaim";
import { T, Var } from "gt-react-native";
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
  return (
    <ClaimTag
      key={JSON.stringify([thread.environmentId, thread.id, jobs[0]?.startedAt])}
      jobs={jobs}
    />
  );
}

function ClaimTag({ jobs }: { readonly jobs: readonly ComputeClaimHolder[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View className="px-4">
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
        <Text className="text-xs text-foreground-muted">
          <T>Compute claim</T>
        </Text>
        <SymbolView
          name={expanded ? "chevron.down" : "chevron.right"}
          size={11}
          tintColorClassName="accent-icon-muted"
        />
      </Pressable>
      {expanded
        ? jobs.map((job, index) => (
            <ClaimDetails key={JSON.stringify([job.owner, job.startedAt, index])} job={job} />
          ))
        : null}
    </View>
  );
}

function ClaimDetails({ job }: { readonly job: ComputeClaimHolder }) {
  const now = useNowMinuteMs();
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
        <View className="flex-row items-center gap-1">
          <SymbolView name="clock" size={13} tintColorClassName="accent-icon-muted" />
          <Text className="text-xs text-foreground-muted tabular-nums">
            {formatClaimClock(job.startedAt)}
          </Text>
          <SymbolView name="arrow.right" size={12} tintColorClassName="accent-icon-muted" />
          <Text className="text-xs text-foreground-muted tabular-nums">
            <T>
              <Var>{formatClaimClock(job.etaAt)}</Var>{" "}
              <Var>{job.etaAt <= now ? <T>overdue</T> : <T>est.</T>}</Var>
            </T>
          </Text>
        </View>
        <Text className="text-xs text-foreground tabular-nums">
          <T>
            <Var>{formatClaimElapsed(job.startedAt, now)}</Var> elapsed
          </T>
        </Text>
      </View>
    </View>
  );
}
