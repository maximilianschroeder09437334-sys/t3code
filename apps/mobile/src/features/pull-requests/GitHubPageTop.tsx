import { useGT } from "gt-react-native";
import { Children, Fragment, type ReactNode } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { cn } from "../../lib/cn";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

/** The top of a GitHub page, as on the web: title and status, then the round chips. */
export function GitHubPageTop({
  title,
  status,
  actions,
  chips,
  long = false,
}: {
  title: string;
  status?: ReactNode;
  /** Icon buttons beside the title. */
  actions?: ReactNode;
  chips: ReactNode;
  /** A commit's first line is a sentence, not a name, so it is set smaller. */
  long?: boolean;
}) {
  return (
    <View className="px-5 pt-4">
      <View className="flex-row items-start gap-2">
        <Text
          selectable
          accessibilityRole="header"
          className={cn(
            "min-w-0 flex-1 font-t3-bold tracking-tight text-foreground",
            long ? "text-lg leading-6" : "text-2xl leading-8",
          )}
        >
          {title}
        </Text>
        {/* Taller than the title for the finger, without pushing the status down. */}
        {actions ? <View className="-my-1.5">{actions}</View> : null}
      </View>
      {/* Keeps its line while loading, so nothing below jumps. */}
      <Text className="mt-1 min-h-5 text-sm text-foreground-muted">{status}</Text>
      <View className="mt-3 flex-row flex-wrap items-center gap-2">{chips}</View>
    </View>
  );
}

/** One view of the place on screen. The current one glows, like Home's project chips. */
export function GitHubChip(props: {
  label: string;
  count?: number | undefined;
  current?: boolean;
  external?: boolean;
  onPress: () => void;
}) {
  const { themeAppearance } = useAppearancePreferences();
  return (
    <Chip
      label={props.label}
      count={props.count}
      selected={props.current ?? false}
      selectedStyle="glow"
      trailingIcon={props.external ? "arrow.up.right" : undefined}
      glass
      colorScheme={themeAppearance}
      onPress={props.onPress}
    />
  );
}

export type GitHubHalf = "repositories" | "pulls";

/** The two halves of the GitHub page, in the same place on both. */
export function GitHubStartChips({
  current,
  count,
  onSelect,
}: {
  current: GitHubHalf;
  count?: number | undefined;
  onSelect: (half: GitHubHalf) => void;
}) {
  const gt = useGT();
  return (
    <>
      <GitHubChip
        label={gt`Repositories`}
        current={current === "repositories"}
        count={current === "repositories" ? count : undefined}
        onPress={() => onSelect("repositories")}
      />
      <GitHubChip
        label={gt`Pull requests`}
        current={current === "pulls"}
        onPress={() => onSelect("pulls")}
      />
    </>
  );
}

/** A heading with its count over one rounded card of rows, like Home's sections. */
export function GitHubSection({
  title,
  count,
  children,
}: {
  title?: string | undefined;
  count?: number | undefined;
  children: ReactNode;
}) {
  const rows = Children.toArray(children);
  return (
    <View className="gap-2 px-5">
      {title ? (
        <View className="flex-row items-center gap-2">
          <Text accessibilityRole="header" className="text-sm font-semibold text-foreground">
            {title}
          </Text>
          {count === undefined ? null : (
            <Text className="rounded-md bg-subtle px-1.5 py-0.5 text-xs text-foreground-muted">
              {count}
            </Text>
          )}
        </View>
      ) : null}
      <View className={GITHUB_CARD_CLASS}>
        {rows.map((row, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- toArray keeps each row's own key inside
          <View key={index} className={index > 0 ? "border-t border-border" : undefined}>
            {row}
          </View>
        ))}
      </View>
    </View>
  );
}

export const GITHUB_CARD_CLASS = "overflow-hidden rounded-xl border border-border bg-card";

/** Short facts on one line, with Home's dot between them. */
export function GitHubFacts({ children }: { children: ReactNode }) {
  return Children.toArray(children).map((fact, index) => (
    // oxlint-disable-next-line react/no-array-index-key -- the facts of one line never move
    <Fragment key={index}>
      {index > 0 ? " \u00b7 " : null}
      {fact}
    </Fragment>
  ));
}
