import {
  gitHubFileChange,
  gitHubRepositoryName,
  gitHubRepositoryOwner,
  splitGitHubPath,
  type GitHubRow as Row,
} from "@t3tools/client-runtime/state/source-control";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import { RelativeTime } from "../../components/RelativeTime";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { RowPressable } from "../../components/ui/RowPressable";
import type { GitHubPatchHeights } from "./gitHubPage";
import { GitHubPatch } from "./GitHubPatch";
import { PullRequestDiffStats } from "./PullRequestPresentation";

const ROW_CLASS = "min-h-11 flex-row items-center gap-3 px-4 py-2.5";
const NAME_CLASS = "min-w-0 text-base leading-5 font-t3-medium text-foreground";
const META_CLASS = "text-xs text-foreground-muted";

const FILE_STATUS: Record<string, string> = {
  added: msg("Added"),
  removed: msg("Removed"),
  renamed: msg("Renamed"),
  copied: msg("Copied"),
};

/** The name first, everything else muted. `onOpen` is missing where nothing lies below. */
export function GitHubRow({
  row,
  showOwner,
  showAuthor,
  onOpen,
}: {
  row: Row;
  showOwner: boolean;
  showAuthor: boolean;
  onOpen: (() => void) | undefined;
}) {
  if (row.kind === "repository") {
    return (
      <OpenRow onOpen={onOpen}>
        <Text className={`${NAME_CLASS} flex-1`} numberOfLines={1}>
          {showOwner ? (
            <Text className="text-foreground-muted">{gitHubRepositoryOwner(row.name)}/</Text>
          ) : null}
          {gitHubRepositoryName(row.name)}
        </Text>
        {row.detail && row.detail !== "main" ? (
          <Text className={`${META_CLASS} max-w-[40%]`} numberOfLines={1}>
            {row.detail}
          </Text>
        ) : null}
        <RowTime date={row.date} />
      </OpenRow>
    );
  }
  if (row.kind === "commit") {
    return (
      <OpenRow onOpen={onOpen}>
        <View className="min-w-0 flex-1 gap-1">
          <Text className={NAME_CLASS} numberOfLines={2}>
            {row.name}
          </Text>
          <View className="flex-row items-center gap-3">
            {showAuthor && row.detail ? (
              <Text className={`${META_CLASS} min-w-0 shrink`} numberOfLines={1}>
                {row.detail}
              </Text>
            ) : null}
            <Sha value={row.sha} />
            <View className="ml-auto">
              <RowTime date={row.date} />
            </View>
          </View>
        </View>
      </OpenRow>
    );
  }
  if (row.kind === "branch") {
    return (
      <OpenRow onOpen={onOpen}>
        {/* The name gets the whole width: long names often differ only at the end. */}
        <View className="min-w-0 flex-1 gap-1">
          <Text className={NAME_CLASS} numberOfLines={3}>
            {row.name}
          </Text>
          <View className="flex-row items-center gap-3">
            <Sha value={row.sha} />
            <View className="ml-auto">
              <RowTime date={row.date} />
            </View>
          </View>
        </View>
      </OpenRow>
    );
  }
  return (
    <OpenRow onOpen={onOpen}>
      <PierreEntryIcon
        path={row.name}
        kind={row.kind === "blob" ? "file" : "directory"}
        size={20}
      />
      <Text className={`${NAME_CLASS} flex-1`} numberOfLines={1} ellipsizeMode="middle">
        {row.name}
      </Text>
      {row.kind === "submodule" ? <Sha value={row.sha} /> : null}
      <RowTime date={row.date} />
    </OpenRow>
  );
}

/** A file of a commit: its changes fold open below, the arrow opens the whole file. */
export function GitHubChangedFileRow({
  row,
  lines,
  heights,
  onToggle,
  onOpen,
}: {
  row: Row;
  /** The lines its open patch may take; undefined while it is folded. */
  lines: number | undefined;
  heights: GitHubPatchHeights;
  onToggle: (patch: string) => void;
  onOpen: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const expanded = lines !== undefined;
  const { folder, name } = splitGitHubPath(row.name);
  const change = gitHubFileChange(row);
  const status = change && FILE_STATUS[change.status];
  const cells = (
    <>
      <PierreEntryIcon path={row.name} kind="file" size={20} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className={NAME_CLASS} numberOfLines={1} ellipsizeMode="middle">
          {name}
        </Text>
        {status || folder ? (
          <View className="flex-row gap-3">
            {status ? <Text className={META_CLASS}>{messages(status)}</Text> : null}
            {folder ? (
              <Text
                className={`${META_CLASS} min-w-0 shrink`}
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {folder}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
      {change ? (
        <PullRequestDiffStats additions={change.additions} deletions={change.deletions} compact />
      ) : null}
    </>
  );
  const { patch } = row;
  if (!patch) {
    return (
      <OpenRow onOpen={onOpen}>
        {cells}
        {/* Nothing folds open here: the arrow says that the row opens the file. It stands where
            the other rows have their button, so the counts line up. */}
        <View className="-mr-4 w-15 items-end pr-[15px]">
          {onOpen ? (
            <SymbolView name="arrow.up.right" size={14} tintColorClassName="accent-icon-muted" />
          ) : null}
        </View>
      </OpenRow>
    );
  }
  return (
    <View>
      <View className="flex-row items-center">
        <RowPressable
          accessibilityRole="button"
          accessibilityLabel={[
            row.name,
            ...(status ? [messages(status)] : []),
            ...(change ? [`+${change.additions} −${change.deletions}`] : []),
          ].join(", ")}
          accessibilityState={{ expanded }}
          onPress={() => onToggle(patch)}
          className={`${ROW_CLASS} min-w-0 flex-1 pr-1 active:bg-row-hover`}
        >
          {cells}
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={12}
            tintColorClassName="accent-icon-muted"
          />
        </RowPressable>
        {onOpen ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Open file`}
            className="size-11 items-center justify-center active:opacity-70"
            onPress={onOpen}
          >
            <SymbolView name="arrow.up.right" size={14} tintColorClassName="accent-icon-muted" />
          </Pressable>
        ) : (
          <View className="w-11" />
        )}
      </View>
      {expanded ? (
        <View className="px-4">
          <GitHubPatch
            path={row.name}
            patch={patch}
            lines={lines}
            heights={heights}
            onOpen={onOpen}
          />
        </View>
      ) : null}
    </View>
  );
}

function OpenRow({ onOpen, children }: { onOpen: (() => void) | undefined; children: ReactNode }) {
  return onOpen ? (
    <RowPressable
      accessibilityRole="button"
      onPress={onOpen}
      className={`${ROW_CLASS} active:bg-row-hover`}
    >
      {children}
    </RowPressable>
  ) : (
    <View className={ROW_CLASS}>{children}</View>
  );
}

function Sha({ value }: { value: string }) {
  return <Text className="font-mono text-xs text-foreground-muted">{value.slice(0, 8)}</Text>;
}

/** Short in the row; a screen reader gets the full date. */
export function RowTime({ date }: { date: string | undefined }) {
  if (!date) return null;
  return (
    <Text
      className={`${META_CLASS} tabular-nums`}
      accessibilityLabel={new Date(date).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
        hour12: true,
      })}
    >
      <RelativeTime timestamp={date} />
    </Text>
  );
}
