import { Pressable, View } from "react-native";

import { IS_NIGHTLY_STAGE, NightlySky } from "../../components/NightlySky";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";

function HeaderIconButton(props: {
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly onPress: () => void;
  readonly night: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      hitSlop={4}
      onPress={props.onPress}
      className="size-9 items-center justify-center rounded-full active:opacity-70"
    >
      <SymbolView
        name={props.icon}
        size={18}
        tintColorClassName={props.night ? "accent-white" : "accent-icon-muted"}
      />
    </Pressable>
  );
}

/**
 * Home's title row: "Home" (on the starry strip in the nightly build), the Checklist pill with its
 * open count, and the Pull requests, Usage and Settings buttons.
 */
export function HomeHeaderRow(props: {
  readonly openChecklistCount: number;
  readonly checklistOpen: boolean;
  readonly onToggleChecklist: () => void;
  readonly onOpenPullRequests: () => void;
  readonly onOpenUsage: () => void;
  readonly onOpenSettings: () => void;
  /** Overrides the build's stage; tests use it. */
  readonly nightly?: boolean;
}) {
  const night = props.nightly ?? IS_NIGHTLY_STAGE;
  return (
    <View
      className={cn("flex-row items-center gap-1 px-4 py-1.5", night && "overflow-hidden")}
      style={{ minHeight: 48 }}
    >
      {night ? <NightlySky idPrefix="home-header" /> : null}
      <View className="min-w-0 flex-1 flex-row items-center gap-2">
        <SymbolView
          name="house"
          size={16}
          tintColorClassName={night ? "accent-white" : "accent-icon-muted"}
        />
        <Text
          accessibilityRole="header"
          className={cn("text-base font-semibold", night ? "text-white" : "text-foreground")}
        >
          Home
        </Text>
      </View>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={`Checklist, ${props.openChecklistCount} open`}
        accessibilityState={{ checked: props.checklistOpen }}
        onPress={props.onToggleChecklist}
        className={cn(
          "h-8 flex-row items-center gap-1.5 rounded-full border px-3 active:opacity-70",
          props.checklistOpen ? "border-foreground" : "border-border",
          night ? "bg-white/15" : "bg-subtle",
        )}
      >
        <SymbolView
          name="checkmark.circle"
          size={14}
          tintColorClassName={night ? "accent-white" : "accent-icon-muted"}
        />
        <Text className={cn("text-xs font-medium", night ? "text-white" : "text-foreground")}>
          Checklist
        </Text>
        <Text className={cn("text-xs", night ? "text-white/70" : "text-foreground-muted")}>
          {props.openChecklistCount}
        </Text>
      </Pressable>
      <HeaderIconButton
        label="Pull requests"
        icon={PullRequestGlyph.pullRequest}
        onPress={props.onOpenPullRequests}
        night={night}
      />
      <HeaderIconButton
        label="Usage"
        icon="chart.bar.xaxis"
        onPress={props.onOpenUsage}
        night={night}
      />
      <HeaderIconButton
        label="Settings"
        icon="gearshape"
        onPress={props.onOpenSettings}
        night={night}
      />
    </View>
  );
}
