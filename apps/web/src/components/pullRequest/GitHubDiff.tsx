import { FileDiff } from "@pierre/diffs/react";
import { useMessages } from "gt-react";

import { useClientSettings } from "~/hooks/useSettings";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { getRenderablePatch, useDiffThemeName } from "~/lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";
import { cn } from "~/lib/utils";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";
import { DIFF_VIEW_UNSAFE_CSS } from "../diffs/StyledDiffCodeView";

/** One changed file of a commit. GitHub sends bare hunks, so the file header is added here. */
export default function GitHubDiff({ path, patch }: { path: string; patch: string }) {
  const m = useMessages();
  const appearance = useRenderedAppearance();
  const wordWrap = useClientSettings((settings) => settings.wordWrap);
  const theme = useDiffThemeName(appearance);
  const quoted = (side: string) => JSON.stringify(`${side}/${path}`);
  const parsed = getRenderablePatch(
    `diff --git ${quoted("a")} ${quoted("b")}\n--- ${quoted("a")}\n+++ ${quoted("b")}\n${patch}\n`,
    "github-page",
    undefined,
    m,
  );
  const file = parsed?.kind === "files" ? parsed.files[0] : undefined;
  if (!file) {
    return (
      <pre
        className={cn(
          "overflow-x-auto p-3 text-xs select-text",
          wordWrap && "whitespace-pre-wrap wrap-anywhere",
        )}
      >
        {patch}
      </pre>
    );
  }
  return (
    <DiffWorkerPoolProvider>
      <FileDiff
        fileDiff={file}
        options={{
          diffStyle: "unified",
          disableFileHeader: true,
          hunkSeparators: "simple",
          overflow: wordWrap ? "wrap" : "scroll",
          theme,
          themeType: appearance,
          preferredHighlighter: PREFERRED_HIGHLIGHTER,
          unsafeCSS: DIFF_VIEW_UNSAFE_CSS,
        }}
      />
    </DiffWorkerPoolProvider>
  );
}
