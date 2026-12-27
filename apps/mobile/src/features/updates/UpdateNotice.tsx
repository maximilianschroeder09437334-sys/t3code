import { isUpdateSwipe } from "@t3tools/client-runtime/state/safe-update";
import { useGT } from "gt-react-native";
import { PanResponder, Pressable } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";

/** Capture only horizontal drags, so tapping Install and scrolling vertically still work. */
export function updateSwipeHandlers(hide: () => void) {
  return PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, { dx, dy, numberActiveTouches }) =>
      numberActiveTouches === 1 && Math.abs(dx) > 10 && Math.abs(dx) > 2 * Math.abs(dy),
    onPanResponderRelease: (event, { dx, dy }) => {
      if (
        event.nativeEvent.touches.length === 0 &&
        isUpdateSwipe(dx, dy, event.nativeEvent.changedTouches.length)
      )
        hide();
    },
  }).panHandlers;
}

export function FoldedUpdate(props: { label: string; show: () => void }) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.show}
      className="mx-3 my-1 min-h-9 flex-row items-center gap-2 rounded-xl border border-border bg-card px-3"
    >
      <Text numberOfLines={1} className="flex-1 text-xs">
        {props.label}
      </Text>
      <Text className="font-t3-medium text-xs text-primary-text">{gt`Show update`}</Text>
    </Pressable>
  );
}
