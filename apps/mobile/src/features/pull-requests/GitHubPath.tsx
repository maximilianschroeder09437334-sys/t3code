import { gitHubStepTitle, type GitHubStep } from "@t3tools/client-runtime/state/source-control";
import { useGT } from "gt-react-native";
import { Fragment } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { gitHubPathParts, type GitHubSteps } from "./gitHubPage";

/** The way back up: an arrow, a menu for the older levels and the last three in words. */
export function GitHubPath({
  steps,
  onOpen,
}: {
  steps: GitHubSteps;
  /** Opens one level of the path, counted from the repositories. */
  onOpen: (level: number) => void;
}) {
  const gt = useGT();
  const titleOf = (step: GitHubStep) =>
    gitHubStepTitle(step, { repositories: gt`Repositories`, files: gt`Files` });
  const parent = titleOf(steps.at(-2)!);
  const { older, shown } = gitHubPathParts(steps);
  return (
    <View className="flex-row items-center">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Back to ${{ parent }}`}
        className="-ml-3 size-11 items-center justify-center active:opacity-70"
        onPress={() => onOpen(steps.length - 2)}
      >
        <SymbolView name="chevron.left" size={16} tintColorClassName="accent-icon-muted" />
      </Pressable>
      {older.length > 0 ? (
        <>
          <Menu
            title={gt`Show full path`}
            actions={older.map((step, level) => ({ id: String(level), title: titleOf(step) }))}
            onPressAction={({ nativeEvent }) => onOpen(Number(nativeEvent.event))}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Show full path`}
              className="-ml-2 h-11 w-9 items-center justify-center active:opacity-70"
            >
              <SymbolView name="ellipsis" size={16} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </Menu>
          <Separator />
        </>
      ) : null}
      {shown.map((step, index) => {
        const last = index === shown.length - 1;
        return (
          <Fragment key={JSON.stringify(step.input)}>
            {last ? (
              <Text
                className="min-w-0 shrink text-sm font-t3-medium text-foreground"
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {titleOf(step)}
              </Text>
            ) : (
              <>
                <Pressable
                  accessibilityRole="button"
                  className="min-h-11 max-w-[33%] shrink-0 justify-center active:opacity-70"
                  onPress={() => onOpen(older.length + index)}
                >
                  <Text
                    className="text-sm text-foreground-muted"
                    numberOfLines={1}
                    ellipsizeMode="middle"
                  >
                    {titleOf(step)}
                  </Text>
                </Pressable>
                <Separator />
              </>
            )}
          </Fragment>
        );
      })}
    </View>
  );
}

function Separator() {
  return (
    <View className="px-1.5">
      <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
    </View>
  );
}
