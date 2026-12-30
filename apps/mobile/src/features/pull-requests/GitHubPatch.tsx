import { gitHubFilePatch } from "@t3tools/client-runtime/state/source-control";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { RowPressable } from "../../components/ui/RowPressable";
import { resolveNativeReviewDiffView } from "../diffs/nativeReviewDiffSurface";
import { buildNativeReviewDiffData } from "../review/nativeReviewDiffAdapter";
import { buildReviewParsedDiff } from "../review/reviewModel";
import { useNativeReviewDiffBridge } from "../review/useNativeReviewDiffBridge";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { gitHubLinesThatFit, type GitHubPatchHeights } from "./gitHubPage";

const EMPTY_IDS: readonly string[] = [];

/**
 * One changed file of a commit in the app's own diff view: as tall as the lines it may show, or
 * without a limit, where it fills its place and scrolls by itself.
 */
export function GitHubPatch({
  path,
  patch,
  lines,
  heights,
  onOpen,
}: {
  path: string;
  patch: string;
  /** The drawn lines this patch may take. */
  lines?: number;
  heights?: GitHubPatchHeights;
  onOpen?: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const { nativeReviewDiffStyle, codeWordBreak } = useAppearanceCodeSurface();
  const { themeAppearance } = useAppearancePreferences();
  const diff = gitHubFilePatch(path, patch);
  const sectionId = `github:${path}`;
  const [NativeDiff] = useState(() => resolveNativeReviewDiffView());
  const { data, native, cut } = (() => {
    const parsed = buildNativeReviewDiffData({
      parsedDiff: buildReviewParsedDiff(diff, sectionId, messages),
      locale,
      resolve: messages,
    });
    const rows = parsed.rows.filter((row) => row.kind !== "file" && row.kind !== "hunk");
    if (lines === undefined) {
      const all = parsed.rows.filter((row) => row.kind !== "file");
      return { data: { ...parsed, rows: all }, native: rows.length > 0, cut: false };
    }
    const fit = gitHubLinesThatFit(
      rows.map((row) => row.content ?? row.text ?? ""),
      lines,
    );
    return {
      data: { ...parsed, rows: rows.slice(0, fit) },
      native: rows.length > 0,
      cut: fit < rows.length,
    };
  })();
  // Without the native view, or for a patch it cannot read, the plain text has the same limit.
  const text = patch.split("\n");
  const plain = lines === undefined ? text : text.slice(0, gitHubLinesThatFit(text, lines));
  const Diff = native ? NativeDiff : null;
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
  const measureKey = `${heights?.page}:${path}:${lines}:${codeWordBreak}:${nativeReviewDiffStyle.rowHeight}`;
  // A page that comes back needs its full height at once, or its scroll position is cut short.
  const height = measured?.key === measureKey ? measured.height : heights?.known.get(measureKey);
  if (lines === undefined) {
    return Diff ? (
      <Diff
        appearanceScheme={themeAppearance}
        rowHeight={nativeReviewDiffStyle.rowHeight}
        contentWidth={2800}
        style={{ flex: 1 }}
        rowsJson={bridge.rowsJson}
        themeJson={bridge.themeJson}
        styleJson={bridge.styleJson}
        tokensPatchJson={bridge.tokensPatchJson}
        tokensResetKey={bridge.tokensResetKey}
        onDebug={bridge.onDebug}
      />
    ) : (
      <ScrollView className="flex-1">
        <Text selectable className="p-3 font-mono text-xs text-foreground">
          {patch}
        </Text>
      </ScrollView>
    );
  }
  return (
    <View className="mb-3 overflow-hidden rounded-lg border border-border-subtle">
      {Diff && data.rows.length > 0 ? (
        <View
          style={{
            height: height ?? data.rows.length * nativeReviewDiffStyle.rowHeight,
          }}
        >
          <Diff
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
              // Without its rows yet, the view reports 0. Taking that would fold the page and scroll it up.
              if (message === "metrics" && typeof contentHeight === "number" && contentHeight > 0) {
                heights?.onMeasure(measureKey, contentHeight);
                setMeasured((current) =>
                  current?.key === measureKey && current.height === contentHeight
                    ? current
                    : { key: measureKey, height: contentHeight },
                );
              }
            }}
          />
        </View>
      ) : !Diff && plain.length > 0 ? (
        <Text selectable className="p-3 font-mono text-xs text-foreground">
          {plain.join("\n")}
        </Text>
      ) : null}
      {!(Diff ? cut : plain.length < text.length) ? null : onOpen ? (
        <RowPressable
          accessibilityRole="button"
          onPress={onOpen}
          className="min-h-11 flex-row items-center gap-3 px-3 active:bg-row-hover"
        >
          <Text className="flex-1 text-sm text-foreground-muted">{gt`Open file`}</Text>
          <SymbolView name="arrow.up.right" size={14} tintColorClassName="accent-icon-muted" />
        </RowPressable>
      ) : (
        <Text className="p-3 text-xs text-foreground-muted">
          {gt`This diff is too large to show in full.`}
        </Text>
      )}
    </View>
  );
}
