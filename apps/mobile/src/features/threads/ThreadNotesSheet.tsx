import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadNote, ThreadNotesListResult } from "@t3tools/contracts/threadNotes";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { formatThreadNoteTime, presentThreadNotes } from "./threadNotesPresentation";
import { T, useGT } from "gt-react-native";

type ThreadNotesTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

/** Read-only view of the notes agents saved on this thread; the phone's `/notes`. */
export function ThreadNotesSheet({ route }: StaticScreenProps<ThreadNotesTarget>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const target = route.params;
  // Loads only while the sheet is mounted; agents save notes between opens.
  const query = useEnvironmentQuery<ThreadNotesListResult, unknown>(
    orchestrationEnvironment.threadNotes({
      environmentId: target.environmentId,
      input: { threadId: target.threadId },
    }),
  );
  const presentation = presentThreadNotes({ data: query.data, error: query.error });
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader
        title={gt`Thread notes`}
        subtitle={gt`What agents saved on this thread.`}
        onClose={() => navigation.goBack()}
      />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-4 px-5 pb-6 pt-2"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
        >
          {presentation.kind === "error" ? (
            <Text className="text-sm text-destructive-foreground">{presentation.message}</Text>
          ) : presentation.kind === "loading" ? (
            <AppActivityIndicator />
          ) : presentation.kind === "empty" ? (
            <Text className="pt-4 text-center text-sm text-foreground-muted">
              <T>No notes saved on this thread yet.</T>
            </Text>
          ) : (
            <>
              {presentation.notes.map((note) => (
                <ThreadNoteEntry key={note.requestId} note={note} />
              ))}
              {presentation.truncated ? (
                <Text className="text-xs text-foreground-muted">
                  <T>Older notes are not shown.</T>
                </Text>
              ) : null}
              {presentation.refreshError !== null ? (
                <Text className="text-sm text-destructive-foreground">
                  {presentation.refreshError}
                </Text>
              ) : null}
            </>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Refresh notes`}
            disabled={query.isPending}
            onPress={query.refresh}
            className="self-start rounded-lg border border-border px-3 py-2 active:opacity-70"
          >
            <Text className="text-sm text-foreground">
              <T>Refresh</T>
            </Text>
          </Pressable>
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

function ThreadNoteEntry(props: { readonly note: ThreadNote }) {
  const gt = useGT();
  const { note } = props;
  return (
    <View
      accessible
      accessibilityLabel={gt`Thread note`}
      className="gap-1 border-b border-border pb-4"
    >
      <Text className="text-xs text-foreground-muted">{formatThreadNoteTime(note.createdAt)}</Text>
      <Text selectable className="text-sm text-foreground">
        {note.content}
      </Text>
      {note.attachments.map((attachment) => (
        <Text key={attachment.id} numberOfLines={1} className="text-xs text-foreground-muted">
          {attachment.name}
        </Text>
      ))}
    </View>
  );
}
