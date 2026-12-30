import { TextInputWrapper } from "expo-paste-input";
import { AppTextInput as TextInput } from "../../components/ui/AppText";
import { useNativePaste } from "../../lib/useNativePaste";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { UserInputQuestion } from "@t3tools/contracts/providerRuntime";
import { useAtomValue } from "@effect/atom-react";
import {
  codegenNativeCommands,
  Platform,
  useWindowDimensions,
  View,
  type TextInputInstance,
} from "react-native";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useResolveClassNames } from "uniwind";
import { acknowledgeComposerNativeEvent } from "../../native/composerEditorRevision";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { cn } from "../../lib/cn";
import type { ComposerMediaSource } from "../../lib/composerImages";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { useServerConfigs } from "../../state/entities";
import { composerDraftsAtom, removeComposerDraftAttachment } from "../../state/use-composer-drafts";
import {
  pasteQuestionImages,
  pickQuestionAttachments,
} from "../../state/question-attachment-actions";
import { questionAttachmentDraftKey } from "../../state/question-attachments";

// The same event-count guard as TextInput.clear(): a newer native keystroke wins.
const inputCommands = codegenNativeCommands<{
  setTextAndSelection: (
    field: TextInputInstance,
    eventCount: number,
    text: string,
    start: number,
    end: number,
  ) => void;
}>({ supportedCommands: ["setTextAndSelection"] });

export function QuestionAttachments(props: {
  requestId: string;
  question: UserInputQuestion;
  questions: ReadonlyArray<UserInputQuestion>;
  disabled: boolean;
  value: string;
  readCurrentValue: () => string;
  onChangeText: (value: string) => void;
  onInputFocusChange?: ((focused: boolean) => void) | undefined;
  /** The thread that owns the request. Defaults to the selected thread (the thread screen). */
  thread?: { readonly environmentId: EnvironmentId; readonly id: ThreadId } | undefined;
}) {
  const gt = useGT();
  const { selectedThread: selectedThreadFromRoute } = useThreadSelection();
  const selectedThread = props.thread ?? selectedThreadFromRoute;
  const navigation = useNavigation();
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const configs = useServerConfigs();
  const drafts = useAtomValue(composerDraftsAtom);
  const focusedRef = useRef(false);
  const onInputFocusChange = props.onInputFocusChange;
  // The caller keys this component by request and question, so unmounting ends any open
  // picker's scope.
  const pickerScope = useRef<{ active: boolean }>({ active: false });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens a scope that native picker and paste callbacks check, and closes it on unmount
  useEffect(() => {
    const scope = { active: true };
    pickerScope.current = scope;
    return () => {
      scope.active = false;
    };
  }, []);
  // Unmounted inputs never emit onBlur; explicitly release keyboard ownership.
  const releaseFocus = useEffectEvent(() => {
    if (focusedRef.current) onInputFocusChange?.(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases keyboard ownership on unmount, since an unmounted native input never emits blur
  useEffect(() => () => releaseFocus(), []);
  // A controlled value makes Fabric rebuild the native text on every keystroke, which discards
  // iOS's pending autocorrection, so the input owns its text.
  const inputRef = useRef<TextInputInstance>(null);
  const { fontScale } = useWindowDimensions();
  const textStyle = useResolveClassNames("font-sans text-base text-foreground");
  const { color, fontSize, lineHeight, fontFamily } = textStyle;
  const [base, setBase] = useState({
    text: props.value,
    color,
    fontSize,
    lineHeight,
    fontFamily,
    fontScale,
  });
  // Fabric can restore defaultValue when the text attributes change. Refresh it in
  // that same render, even when the parent is still echoing an earlier edit.
  if (
    base.color !== color ||
    base.fontSize !== fontSize ||
    base.lineHeight !== lineHeight ||
    base.fontFamily !== fontFamily ||
    base.fontScale !== fontScale
  ) {
    setBase({ text: props.readCurrentValue(), color, fontSize, lineHeight, fontFamily, fontScale });
  }
  const nativeText = useRef(props.value);
  const eventCount = useRef(0);
  const committedBase = useRef(base);
  const baseChangedAt = useRef(-1);
  // A render can echo "a" after the field has already stored "ab". Check the live
  // answer so even a later external change back to "a" is applied correctly.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies external draft changes to the uncontrolled native field before paint
  useLayoutEffect(() => {
    if (Platform.OS === "android" && committedBase.current !== base) {
      committedBase.current = base;
      baseChangedAt.current = performance.now();
    }
    const field = inputRef.current;
    const text = props.value;
    if (!field || text === nativeText.current || text !== props.readCurrentValue()) return;
    inputCommands.setTextAndSelection(field, eventCount.current, text, text.length, text.length);
    nativeText.current = text;
    // oxlint-disable-next-line react/set-state-in-effect -- Only a validated native command changes the text Android must measure and replay on resize.
    if (text !== base.text) setBase({ ...base, text });
  });
  const attachmentTarget = (thread: { environmentId: EnvironmentId; id: ThreadId }) => ({
    environmentId: thread.environmentId,
    threadId: thread.id,
    requestId: props.requestId,
    question: props.question,
    questions: props.questions,
    scope: pickerScope.current,
  });
  const paste = useNativePaste((uris) => {
    if (!selectedThread || props.disabled || !configs.get(selectedThread.environmentId)) return;
    pasteQuestionImages(attachmentTarget(selectedThread), uris);
  });
  if (props.question.allowCustomAnswer === false) return null;
  // The note field renders without a selected thread; only attachments need one.
  const thread = selectedThread
    ? { environmentId: selectedThread.environmentId, threadId: selectedThread.id }
    : null;
  const capabilities = thread ? configs.get(thread.environmentId)?.environment.capabilities : null;
  const canAttach = thread !== null && capabilities !== undefined && capabilities !== null;
  const key = thread
    ? questionAttachmentDraftKey(
        thread.environmentId,
        thread.threadId,
        props.requestId,
        props.question.id,
      )
    : null;
  const attachments = (key ? drafts[key]?.attachments : undefined) ?? [];
  const pick = (kind: ComposerMediaSource | "files") =>
    selectedThread
      ? pickQuestionAttachments(
          attachmentTarget(selectedThread),
          kind,
          capabilities?.fileAttachments?.maxUploadBytes,
        )
      : Promise.resolve();
  return (
    <View className="gap-2">
      {thread && key ? (
        <>
          <ComposerAttachmentStrip
            environmentId={thread.environmentId}
            attachments={attachments}
            onRemove={(id) => {
              if (!props.disabled) removeComposerDraftAttachment(key, id);
            }}
            onPressPreview={setPreviewFile}
            onPressVideo={(attachment, sourceIdentifier) =>
              setPreviewVideo({ type: "local", attachment, sourceIdentifier })
            }
            onPressDocument={(attachment) =>
              navigation.navigate("ThreadAttachment", {
                environmentId: String(thread.environmentId),
                threadId: String(thread.threadId),
                attachmentId: attachment.id,
                name: attachment.name,
                mimeType: attachment.mimeType,
                sizeBytes: String(attachment.sizeBytes),
                draftKey: key,
              })
            }
          />
          <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
          <VideoPreviewModal source={previewVideo} onRequestClose={() => setPreviewVideo(null)} />
        </>
      ) : null}
      {/* Styled like the composer: rounded surface, attach button inline, multi-line text. */}
      <View className="flex-row items-end rounded-[27px] border border-composer-border bg-composer-surface">
        {canAttach ? (
          <ComposerAttachmentButton
            disabled={props.disabled}
            supportsFiles
            onPickMedia={pick}
            onPickFiles={() => pick("files")}
          />
        ) : null}
        <View className="min-w-0 flex-1">
          <TextInputWrapper onPaste={paste}>
            <TextInput
              ref={inputRef}
              defaultValue={base.text}
              style={textStyle}
              multiline
              editable={!props.disabled}
              onChange={({ nativeEvent, timeStamp }) => {
                const count = acknowledgeComposerNativeEvent(
                  eventCount.current,
                  nativeEvent.eventCount,
                );
                if (count === null) return;
                eventCount.current = count;
                nativeText.current = nativeEvent.text;
                // Android can skip a base change while a key is in flight, then retry it
                // when TextInput acknowledges that key. Use the edit for that retry only.
                // Fabric stamps events on the same monotonic clock as performance.now().
                if (Platform.OS === "android" && timeStamp <= baseChangedAt.current) {
                  setBase((current) => ({ ...current, text: nativeEvent.text }));
                }
                props.onChangeText(nativeEvent.text);
              }}
              onFocus={() => {
                focusedRef.current = true;
                onInputFocusChange?.(true);
              }}
              onBlur={() => {
                focusedRef.current = false;
                onInputFocusChange?.(false);
              }}
              placeholder={
                props.question.options.length > 0 ? gt`Add a note (optional)` : gt`Type your answer`
              }
              className={cn(
                "max-h-40 min-h-[44px] rounded-none border-0 bg-transparent py-3 pr-4 font-sans text-base text-foreground",
                canAttach ? "pl-1" : "pl-4",
              )}
            />
          </TextInputWrapper>
        </View>
      </View>
    </View>
  );
}
