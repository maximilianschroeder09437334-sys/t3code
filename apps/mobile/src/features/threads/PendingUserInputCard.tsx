import { PendingUserInputForm, type PendingUserInputFormProps } from "./PendingUserInputForm";
import { useRef } from "react";
import { Platform, Pressable, View, type LayoutChangeEvent } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type DerivedValue,
  type SharedValue,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";

export interface PendingUserInputCardProps extends Omit<PendingUserInputFormProps, "inFlow"> {
  readonly maxHeight: DerivedValue<number>;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onStopThread?: () => void;
  readonly cardProgress: SharedValue<number>;
  readonly cardCoverage: SharedValue<number>;
}

export function PendingUserInputCard(props: PendingUserInputCardProps) {
  const questionCount = props.pendingUserInput.questions.length;
  const { cardCoverage, cardProgress, maxHeight } = props;
  const barHeightRef = useRef(0);
  const cardHeightRef = useRef(0);
  const cardHeight = useSharedValue(0);
  const notifyCoverage = () => {
    // The card resizes with the keyboard every frame, so easing each sample would leave the
    // feed inset and floating controls trailing it.
    cardCoverage.set(Math.max(0, cardHeightRef.current - barHeightRef.current));
  };
  const handleBarLayout = (event: LayoutChangeEvent) => {
    barHeightRef.current = event.nativeEvent.layout.height;
    notifyCoverage();
  };
  const handleCardLayout = (event: LayoutChangeEvent) => {
    cardHeightRef.current = event.nativeEvent.layout.height;
    cardHeight.set(event.nativeEvent.layout.height);
    notifyCoverage();
  };
  const cardAnimatedStyle = useAnimatedStyle(() => {
    const progress = cardProgress.value;
    // Android lays the card out in flow (no travel); it only fades in when expanded.
    if (Platform.OS === "android") return { maxHeight: maxHeight.value, opacity: progress };
    return {
      maxHeight: maxHeight.value,
      opacity: 1,
      transform: [{ translateY: (1 - progress) * cardHeight.value }],
    };
  });
  const overlayHeightStyle = useAnimatedStyle(() => ({ height: maxHeight.value }));

  const stopButton = props.onStopThread ? (
    <ControlPill
      accessibilityLabel="Stop"
      icon="stop.fill"
      variant="danger"
      className="h-9 w-9"
      disabled={!props.canOperateThread}
      onPress={props.onStopThread}
    />
  ) : null;
  const bar = (
    <View
      onLayout={handleBarLayout}
      pointerEvents={props.collapsed ? "auto" : "none"}
      accessibilityElementsHidden={!props.collapsed}
      importantForAccessibility={props.collapsed ? "auto" : "no-hide-descendants"}
      className="flex-row items-center gap-2 rounded-full border border-border bg-card-alt py-1.5 pl-4 pr-1.5"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Expand user input, ${questionCount} question${
          questionCount === 1 ? "" : "s"
        }`}
        onPress={props.onToggleCollapsed}
        className="min-h-10 flex-1 flex-row items-center gap-2 active:opacity-70"
      >
        <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
          User input needed
        </Text>
        <Text className="font-sans text-xs text-foreground-muted">
          {questionCount} question{questionCount === 1 ? "" : "s"}
        </Text>
        <View className="flex-1" />
        <SymbolView
          name="chevron.up"
          size={12}
          tintColorClassName={"accent-icon-subtle"}
          type="monochrome"
        />
      </Pressable>
      {stopButton}
    </View>
  );
  const card = (
    <Animated.View
      onLayout={handleCardLayout}
      pointerEvents={props.collapsed ? "none" : "auto"}
      accessibilityElementsHidden={props.collapsed}
      importantForAccessibility={props.collapsed ? "no-hide-descendants" : "auto"}
      className="overflow-hidden gap-2.5 rounded-[20px] border border-border bg-card-alt p-4"
      style={cardAnimatedStyle}
    >
      <View className="flex-row items-start gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Collapse user input"
          onPress={props.onToggleCollapsed}
          className="flex-1 flex-row items-start gap-2"
        >
          <View className="flex-1 gap-2.5">
            <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
              User input needed
            </Text>
            <Text className="font-t3-bold text-lg text-foreground">
              Fill in the pending answers
            </Text>
          </View>
          <View className="h-8 w-8 items-center justify-center rounded-full bg-subtle-strong">
            <SymbolView
              name="chevron.down"
              size={13}
              tintColorClassName={"accent-icon-subtle"}
              type="monochrome"
            />
          </View>
        </Pressable>
        {stopButton}
      </View>
      <PendingUserInputForm
        environmentId={props.environmentId}
        threadId={props.threadId}
        workspaceRoot={props.workspaceRoot}
        canOperateThread={props.canOperateThread}
        pendingUserInput={props.pendingUserInput}
        onInputFocusChange={props.onInputFocusChange}
        drafts={props.drafts}
        answers={props.answers}
        respondingUserInputId={props.respondingUserInputId}
        onSelectOption={props.onSelectOption}
        onChangeCustomAnswer={props.onChangeCustomAnswer}
        onSubmit={props.onSubmit}
        onDismiss={props.onDismiss}
      />
    </Animated.View>
  );
  if (Platform.OS === "android") {
    // Android only delivers touches inside a parent's bounds. The card used to sit in an absolute
    // overlay taller than its parent, so most of it was untouchable whenever the measured coverage
    // lagged. Showing exactly one of bar or card in flow makes the parent always as tall as what
    // it shows.
    return props.collapsed ? bar : card;
  }
  return (
    <Animated.View className="relative">
      {bar}
      <Animated.View
        pointerEvents={props.collapsed ? "none" : "box-none"}
        className="absolute inset-x-0 bottom-0 justify-end overflow-hidden"
        style={overlayHeightStyle}
      >
        {card}
      </Animated.View>
    </Animated.View>
  );
}
