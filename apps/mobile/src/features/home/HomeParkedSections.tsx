import {
  formatHomeParkedTime,
  HOME_SETTLED_PAGE_SIZE,
  type HomeParkedThreads,
} from "@t3tools/client-runtime/state/homeDashboard";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

type ParkedKind = "snoozed" | "settled";

const TITLES: Record<ParkedKind, string> = { snoozed: "Snoozed", settled: "Settled" };

function ParkedGroup(props: {
  readonly kind: ParkedKind;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly now: string;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(HOME_SETTLED_PAGE_SIZE);
  const visible = props.kind === "settled" ? props.threads.slice(0, shown) : props.threads;
  return (
    <View className="gap-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${TITLES[props.kind]}, ${props.threads.length}`}
        onPress={() => setOpen((current) => !current)}
        className="flex-row items-center gap-2 py-1.5"
      >
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-icon-muted"
        />
        <Text className="text-sm font-semibold text-foreground-muted">
          {TITLES[props.kind]} {props.threads.length}
        </Text>
      </Pressable>
      {open
        ? visible.map((thread) => (
            <Pressable
              key={`${thread.environmentId}:${thread.id}`}
              accessibilityRole="button"
              onPress={() => props.onOpen(thread)}
              className="gap-0.5 rounded-xl px-3 py-2 active:opacity-70"
            >
              <Text numberOfLines={1} className="text-sm text-foreground">
                {thread.title}
              </Text>
              <Text numberOfLines={1} className="text-xs text-foreground-muted">
                {[
                  props.projectNames.get(`${thread.environmentId}:${thread.projectId}`),
                  formatHomeParkedTime(thread, props.kind, props.now),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </Pressable>
          ))
        : null}
      {open && visible.length < props.threads.length ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setShown((current) => current + HOME_SETTLED_PAGE_SIZE)}
          className="px-3 py-1.5"
        >
          <Text className="text-xs font-medium text-foreground-muted">
            Show more ({props.threads.length - visible.length})
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Home's bottom shelf: snoozed and settled threads, collapsed until asked for. */
export function HomeParkedSections(props: {
  readonly parked: HomeParkedThreads;
  readonly now: string;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  if (props.parked.snoozed.length === 0 && props.parked.settled.length === 0) return null;
  return (
    <View className="gap-1 border-t border-border pt-3">
      {props.parked.snoozed.length > 0 ? (
        <ParkedGroup
          kind="snoozed"
          threads={props.parked.snoozed}
          now={props.now}
          projectNames={props.projectNames}
          onOpen={props.onOpen}
        />
      ) : null}
      {props.parked.settled.length > 0 ? (
        <ParkedGroup
          kind="settled"
          threads={props.parked.settled}
          now={props.now}
          projectNames={props.projectNames}
          onOpen={props.onOpen}
        />
      ) : null}
    </View>
  );
}
