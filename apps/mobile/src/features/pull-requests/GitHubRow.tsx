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
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { RowPressable } from "../../components/ui/RowPressable";
import type { GitHubPatchHeights } from "./gitHubPage";
import { GitHubFacts } from "./GitHubPageTop";
import { GitHubPatch } from "./GitHubPatch";
import { PullRequestGlyph } from "./pullRequestGlyphs";
import { PullRequestDiffStats } from "./PullRequestPresentation";

const ROW_CLASS = "min-h-11 flex-row items-center gap-3 px-3 py-2.5";
const NAME_CLASS = "min-w-0 text-sm leading-5 font-t3-medium text-foreground";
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
  const gt = useGT();
  if (row.kind === "repository") {
    const { about } = row;
    return (
      <OpenRow onOpen={onOpen}>
        <RowIcon name={about?.private ? "lock" : about?.fork ? "git.fork" : "git.repository"} />
        <RowLines
          name={
            <>
              {showOwner ? (
                <Text className="text-foreground-muted">{gitHubRepositoryOwner(row.name)}/</Text>
              ) : null}
              {gitHubRepositoryName(row.name)}
            </>
          }
          marks={
            about?.pullRequests ? (
              <View
                accessibilityLabel={gt`${{ count: about.pullRequests }} open pull requests`}
                className="flex-row items-center gap-1 rounded-full border border-border px-1.5 py-px"
              >
                <SymbolView
                  name={PullRequestGlyph.pullRequest}
                  size={11}
                  tintColorClassName="accent-icon-muted"
                />
                <Text className="text-2xs tabular-nums text-foreground-muted">
                  {about.pullRequests}
                </Text>
              </View>
            ) : null
          }
          date={row.date}
        >
          {about?.private === undefined ? null : about.private ? gt`Private` : gt`Public`}
          {about?.branches === undefined
            ? null
            : about.branches === 1
              ? gt`1 branch`
              : gt`${{ count: about.branches }} branches`}
          {row.message}
        </RowLines>
      </OpenRow>
    );
  }
  if (row.kind === "commit") {
    return (
      <OpenRow onOpen={onOpen}>
        <RowIcon name="git.commit" />
        <RowLines name={row.name} lines={2} date={row.date}>
          {showAuthor ? row.detail : null}
          <Sha value={row.sha} />
        </RowLines>
      </OpenRow>
    );
  }
  if (row.kind === "branch") {
    return (
      <OpenRow onOpen={onOpen}>
        <RowIcon name="arrow.branch" />
        {/* Long branch names often differ only at the end. */}
        <RowLines name={row.name} ellipsize="middle" date={row.date}>
          {showAuthor ? row.author : null}
          {row.message ?? <Sha value={row.sha} />}
        </RowLines>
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

function RowIcon({ name }: { name: AppSymbolName }) {
  return <SymbolView name={name} size={17} tintColorClassName="accent-icon-muted" />;
}

/** Name and time on the first line, what there is to know on the second. */
function RowLines({
  name,
  lines = 1,
  ellipsize = "tail",
  marks,
  date,
  children,
}: {
  name: ReactNode;
  lines?: number;
  ellipsize?: "middle" | "tail";
  marks?: ReactNode;
  date: string | undefined;
  children?: ReactNode;
}) {
  return (
    <View className="min-w-0 flex-1 gap-0.5">
      <View className="flex-row items-center gap-2">
        <Text className={`${NAME_CLASS} flex-1`} numberOfLines={lines} ellipsizeMode={ellipsize}>
          {name}
        </Text>
        {marks}
        <RowTime date={date} />
      </View>
      {/* A row without details keeps its height while GitHub's answer is on the way. */}
      <Text className={`${META_CLASS} min-h-4`} numberOfLines={1}>
        <GitHubFacts>{children}</GitHubFacts>
      </Text>
    </View>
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
        <View className="-mr-3 w-15 items-end pr-[15px]">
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
        <View className="border-t border-border">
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
      <RelativeTime timestamp={date} ago />
    </Text>
  );
}
