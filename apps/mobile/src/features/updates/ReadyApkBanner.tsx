import * as Atom from "effect/reactivity/Atom";
import { FoldedUpdate, updateSwipeHandlers } from "./UpdateNotice";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { apkUpdateLabel } from "./apkUpdateLabel";
import { useReadyApk } from "./useReadyApk";
import { T, Var, useGT, useMessages } from "gt-react-native";

/** The build the user last dismissed; kept until the app restarts, and a newer build shows again. */
const dismissedReadyApkAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-ready-apk-dismissed"),
);

/** The compact, dismissible notice that the PC has a newer Android build of this app. */
export function ReadyApkBanner(props: { readonly environmentId: EnvironmentId | null }) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const { model, progress, update } = useReadyApk(props.environmentId);
  const dismissedKey = useAtomValue(dismissedReadyApkAtom);
  const dismiss = useAtomSet(dismissedReadyApkAtom);
  if (model.state !== "ready") return null;
  const key = JSON.stringify([props.environmentId, model.key]);
  if (progress === null && dismissedKey === key)
    return (
      <FoldedUpdate
        label={gt`Update available: ${{ version: model.label }}`}
        show={() => dismiss(null)}
      />
    );
  return (
    <View
      {...(progress !== null ? {} : updateSwipeHandlers(() => dismiss(key)))}
      className="mx-3 my-2 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-3"
    >
      <View className="min-w-0 flex-1">
        <Text className="font-t3-medium text-sm" numberOfLines={1}>
          <T>
            Update available: <Var>{model.label}</Var>
          </T>
        </Text>
        <Text className="text-xs text-foreground-muted" numberOfLines={2}>
          {progress === null
            ? gt`Android may ask you to allow installs from T3 Code`
            : apkUpdateLabel(progress, resolveMessage)}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Update the app`}
        disabled={progress !== null}
        onPress={update}
        hitSlop={8}
      >
        <Text className="font-t3-medium text-sm text-primary-text">
          {progress === null ? gt`Update` : gt`Updating…`}
        </Text>
      </Pressable>
      {progress === null ? (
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
      ) : null}
    </View>
  );
}
