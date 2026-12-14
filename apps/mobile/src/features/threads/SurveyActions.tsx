import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import type { ThreadComposerSurvey } from "./threadComposerSurvey";
import { useGT } from "gt-react-native";

// Web's phone-width survey actions: an outline back chevron and a primary pill.
export function SurveyActions(props: {
  readonly survey: ThreadComposerSurvey;
  readonly disabled: boolean;
  /** The composer's send path, so the last typed letters are flushed before the survey moves on. */
  readonly onAction: () => void;
}) {
  const gt = useGT();
  const { survey } = props;
  return (
    <View className="shrink-0 flex-row items-center">
      {survey.onPrevious ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Previous question`}
          onPress={survey.onPrevious}
          className="h-[44px] items-center justify-center px-1 active:opacity-70"
        >
          <View className="size-7 items-center justify-center rounded-full border border-border">
            <SymbolView
              name="chevron.left"
              size={14}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
          </View>
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={survey.actionLabel}
        accessibilityState={{ disabled: props.disabled }}
        disabled={props.disabled}
        onPress={props.onAction}
        className="h-[44px] justify-center px-1 active:opacity-70"
      >
        <View
          className={cn(
            "h-7 items-center justify-center rounded-full bg-primary px-3.5",
            props.disabled && "opacity-45",
          )}
        >
          <Text className="text-sm font-t3-medium text-primary-foreground">
            {survey.actionLabel}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}
