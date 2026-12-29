import * as Atom from "effect/reactivity/Atom";
import { FoldedUpdate, updateSwipeHandlers } from "./UpdateNotice";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  readyUpdateBannerVisible,
  updateVersionLabel,
} from "@t3tools/client-runtime/state/safe-update";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { useReadyUpdate } from "./useReadyUpdate";
import { T, Var, useGT } from "gt-react-native";

/** The build the user last dismissed; kept until the app restarts, and a newer build shows again. */
const dismissedReadyUpdateAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-ready-update-dismissed"),
);

/** The compact, dismissible notice that a verified desktop build is waiting on the PC. */
export function ReadyUpdateBanner(props: {
  readonly environmentId: EnvironmentId;
  readonly serverConfig: Parameters<typeof useReadyUpdate>[1];
}) {
  const gt = useGT();
  const { model, installing, install } = useReadyUpdate(props.environmentId, props.serverConfig);
  const dismissedKey = useAtomValue(dismissedReadyUpdateAtom);
  const dismiss = useAtomSet(dismissedReadyUpdateAtom);
  if (model.state === "hidden" || !readyUpdateBannerVisible(model, null)) return null;
  const key = JSON.stringify([props.environmentId, model.key]);
  if (!installing && dismissedKey === key)
    return (
      <FoldedUpdate
        label={gt`Update ready: ${{ version: updateVersionLabel(model.version) }}`}
        show={() => dismiss(null)}
      />
    );
  return (
    <View
      {...(installing ? {} : updateSwipeHandlers(() => dismiss(key)))}
      className="mx-3 my-2 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-3"
    >
      <View className="min-w-0 flex-1">
        <Text className="font-t3-medium text-sm" numberOfLines={1}>
          <T>
            Update ready: <Var>{updateVersionLabel(model.version)}</Var>
          </T>
        </Text>
        <Text className="text-xs text-foreground-muted" numberOfLines={1}>
          <T>T3 restarts once threads reach a save point</T>
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Install T3 update`}
        disabled={installing}
        onPress={install}
        hitSlop={8}
      >
        <Text className="font-t3-medium text-sm text-primary-text">
          {installing ? gt`Installing…` : gt`Install`}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Dismiss update notice`}
        onPress={() => dismiss(key)}
        hitSlop={8}
      >
        <Text className="text-sm text-foreground-muted">
          <T>Dismiss</T>
        </Text>
      </Pressable>
    </View>
  );
}
