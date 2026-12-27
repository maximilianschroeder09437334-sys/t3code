import { useAtomValue } from "@effect/atom-react";
import {
  createComputeClaimEnvironmentAtoms,
  makeComputeClaimEnvironmentKey,
} from "@t3tools/client-runtime/state/compute-claim";
import {
  claimsForThread,
  formatClaimClock,
  formatClaimElapsed,
  formatClaimResources,
} from "@t3tools/client-runtime/state/compute-claim-view";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ComputeClaimHolder } from "@t3tools/contracts";
import { T, Var } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useNowMinuteMs } from "../../lib/clock";

const compute = createComputeClaimEnvironmentAtoms(connectionAtomRuntime);

type Row = Pick<EnvironmentThreadShell, "environmentId" | "id" | "connectionPhase">;

export function ThreadComputeClaim({ thread }: { readonly thread: Row }) {
  const jobs = useAtomValue(
    compute.snapshots(makeComputeClaimEnvironmentKey([thread.environmentId])),
    (entries) => {
      const matches = claimsForThread(entries[0]?.snapshot ?? null, thread.id);
      return matches.length ? matches : null;
    },
  );
  if (!jobs || (thread.connectionPhase && thread.connectionPhase !== "connected")) return null;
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
    <View className="mx-2 gap-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={(event) => {
          event.stopPropagation();
          setExpanded((open) => !open);
        }}
        className="min-h-9 flex-row items-center gap-1 self-start rounded-xl bg-primary/10 px-2 active:opacity-70"
      >
        <Text className="text-xs font-t3-medium text-primary-text">
          <T>Compute claim</T>
        </Text>
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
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
    <View className="gap-1 rounded-xl border border-border bg-card p-3">
      <Text className="text-sm font-t3-medium text-foreground">{job.what || job.owner}</Text>
      <Text className="text-xs text-foreground">{formatClaimResources(job)}</Text>
      <Text className="text-xs text-foreground-muted">
        <T>
          Started <Var>{formatClaimClock(job.startedAt)}</Var> ·{" "}
          <Var>{formatClaimElapsed(job.startedAt, now)}</Var> elapsed
        </T>
      </Text>
      <Text className="text-xs text-foreground-muted">
        <T>
          Estimated finish <Var>{formatClaimClock(job.etaAt)}</Var>
        </T>
      </Text>
      <Text className="text-xs text-foreground">
        {job.progress === undefined ? (
          <T>Progress not reported</T>
        ) : (
          <T>
            <Var>{job.progress}</Var>% complete
          </T>
        )}
      </Text>
    </View>
  );
}
