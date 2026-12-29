import { quoteGitPatchPath } from "@t3tools/shared/gitPatchPath";
import { useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { resolveNativeReviewDiffView } from "../diffs/nativeReviewDiffSurface";
import { buildNativeReviewDiffData } from "../review/nativeReviewDiffAdapter";
import { buildReviewParsedDiff } from "../review/reviewModel";
import { useNativeReviewDiffBridge } from "../review/useNativeReviewDiffBridge";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";

const EMPTY_IDS: readonly string[] = [];

/** GitHub sends bare hunks, so the file header the diff parser needs is added here. */
export function gitHubFilePatch(path: string, hunks: string) {
  const [before, after] = [quoteGitPatchPath(`a/${path}`), quoteGitPatchPath(`b/${path}`)];
  return `diff --git ${before} ${after}\n--- ${before}\n+++ ${after}\n${hunks}\n`;
}

/** One changed file of a commit in the app's own diff view, as tall as its lines. */
export function GitHubPatch({ path, patch }: { path: string; patch: string }) {
  const messages = useMessages();
  const locale = useLocale();
  const { nativeReviewDiffStyle, codeWordBreak } = useAppearanceCodeSurface();
  const { themeAppearance } = useAppearancePreferences();
  const diff = gitHubFilePatch(path, patch);
  const sectionId = `github:${path}`;
  const data = (() => {
    const parsed = buildNativeReviewDiffData({
      parsedDiff: buildReviewParsedDiff(diff, sectionId, messages),
      locale,
      resolve: messages,
    });
    return {
      ...parsed,
      rows: parsed.rows.filter((row) => row.kind !== "file" && row.kind !== "hunk"),
    };
  })();
  const bridge = useNativeReviewDiffBridge({
    threadKey: null,
    sectionId,
    diff,
    data,
    collapsedFileIds: EMPTY_IDS,
    viewedFileIds: EMPTY_IDS,
    selectedRowIds: EMPTY_IDS,
    canHighlight: true,
  });
  const [measured, setMeasured] = useState<{ key: string; height: number } | null>(null);
  const measureKey = `${diff}:${codeWordBreak}:${nativeReviewDiffStyle.rowHeight}`;
  const [NativeDiff] = useState(() => resolveNativeReviewDiffView());
  return (
    <View className="mb-3 overflow-hidden rounded-lg border border-border-subtle">
      {NativeDiff && data.rows.length ? (
        <View
          style={{
            height:
              measured?.key === measureKey
                ? measured.height
                : data.rows.length * nativeReviewDiffStyle.rowHeight,
          }}
        >
          <NativeDiff
            scrollEnabled={false}
            bounces={false}
            appearanceScheme={themeAppearance}
            rowHeight={nativeReviewDiffStyle.rowHeight}
            contentWidth={2800}
            style={{ flex: 1 }}
            rowsJson={bridge.rowsJson}
            themeJson={bridge.themeJson}
            styleJson={bridge.styleJson}
            tokensPatchJson={bridge.tokensPatchJson}
            tokensResetKey={bridge.tokensResetKey}
            onDebug={(event) => {
              bridge.onDebug(event);
              const { message, contentHeight } = event.nativeEvent;
              if (message === "metrics" && typeof contentHeight === "number") {
                setMeasured((current) =>
                  current?.key === measureKey && current.height === contentHeight
                    ? current
                    : { key: measureKey, height: contentHeight },
                );
              }
            }}
          />
        </View>
      ) : (
        <Text selectable className="p-3 font-mono text-xs text-foreground">
          {patch}
        </Text>
      )}
    </View>
  );
}
