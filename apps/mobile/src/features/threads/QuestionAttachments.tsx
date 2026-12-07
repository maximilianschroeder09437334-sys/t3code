<<<<<<< ours
||||||| base
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import * as Dialog from "../../components/ui/Dialog";
=======
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { AsyncResult } from "effect/reactivity";
import * as Dialog from "../../components/ui/Dialog";
>>>>>>> theirs
import { TextInputWrapper } from "expo-paste-input";
import { AppTextInput as TextInput } from "../../components/ui/AppText";
import { useNativePaste } from "../../lib/useNativePaste";
<<<<<<< ours
import type { EnvironmentId, ThreadId, UserInputQuestion } from "@t3tools/contracts";
||||||| base
import { convertPastedImagesToAttachments } from "../../lib/composerImages";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS, type UserInputQuestion } from "@t3tools/contracts";
=======
import {
  convertPastedImagesToAttachments,
  type ComposerMediaSource,
} from "../../lib/composerImages";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS, type UserInputQuestion } from "@t3tools/contracts";
>>>>>>> theirs
import { useAtomValue } from "@effect/atom-react";
import { View, type TextInputInstance } from "react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
<<<<<<< ours
import { cn } from "../../lib/cn";
||||||| base
import { pickComposerFiles, pickComposerMedia } from "../../lib/composerImages";
=======
>>>>>>> theirs
import { useThreadSelection } from "../../state/use-thread-selection";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { m } from "../../i18n/messages";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { useServerConfigs } from "../../state/entities";
import { composerDraftsAtom, removeComposerDraftAttachment } from "../../state/use-composer-drafts";
import {
<<<<<<< ours
  pasteQuestionImages,
  pickQuestionAttachments,
} from "../../state/question-attachment-actions";
import { questionAttachmentDraftKey } from "../../state/question-attachments";
||||||| base
  appendComposerDraftAttachments,
  composerDraftsAtom,
  removeComposerDraftAttachment,
  releaseUnusedComposerAttachmentFiles,
} from "../../state/use-composer-drafts";
import {
  changeQuestionAttachmentPreparation,
  questionAttachmentDraftKey,
  questionAttachmentPreparationAtom,
} from "../../state/question-attachments";
=======
  appendComposerDraftAttachments,
  composerDraftsAtom,
  removeComposerDraftAttachment,
} from "../../state/use-composer-drafts";
import { questionAttachmentDraftKey } from "../../state/question-attachments";
import {
  pickQuestionAttachments,
  startQuestionImagePreparation,
} from "../../state/question-attachment-preparation";
>>>>>>> theirs

export function QuestionAttachments(props: {
  requestId: string;
  question: UserInputQuestion;
  questions: ReadonlyArray<UserInputQuestion>;
  disabled: boolean;
  value: string;
  onChangeText: (value: string) => void;
  onInputFocusChange?: ((focused: boolean) => void) | undefined;
  /** The thread that owns the request. Defaults to the selected thread (the thread screen). */
  thread?: { readonly environmentId: EnvironmentId; readonly id: ThreadId } | undefined;
}) {
<<<<<<< ours
  const { selectedThread: selectedThreadFromRoute } = useThreadSelection();
  const selectedThread = props.thread ?? selectedThreadFromRoute;
||||||| base
  const { selectedThread } = useThreadSelection();
=======
  const gt = useGT();
  const { selectedThread } = useThreadSelection();
>>>>>>> theirs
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
  // iOS's pending autocorrection, so the input owns its text. A note survives option selection;
  // the only outside write is an option replacing a suggested answer, which clears the draft.
  const inputRef = useRef<TextInputInstance>(null);
  const [initialText] = useState(props.value);
  const nativeText = useRef(props.value);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes an option selection's cleared draft into the uncontrolled native input
  useEffect(() => {
    if (props.question.initialAnswer === undefined) return;
    if (props.value !== "" || nativeText.current === "") return;
    nativeText.current = "";
    inputRef.current?.clear();
  }, [props.value, props.question.initialAnswer]);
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
<<<<<<< ours
    pasteQuestionImages(attachmentTarget(selectedThread), uris);
||||||| base
    const key = questionAttachmentDraftKey(
      selectedThread.environmentId,
      selectedThread.id,
      props.requestId,
      props.question.id,
    );
    changeQuestionAttachmentPreparation(key, 1);
    void convertPastedImagesToAttachments({ uris })
      .then(async (result) => {
        if (
          scope.active &&
          (appAtomRegistry.get(questionAttachmentPreparationAtom)[key] ?? 0) > 0
        ) {
          const problems = [
            ...(result.error ? [result.error] : []),
            ...(append(key, result.attachments) > 0 ? ["Too many attachments."] : []),
          ];
          if (problems.length) Dialog.alert("Could not paste image", problems.join("\n\n"));
        } else await releaseUnusedComposerAttachmentFiles(result.attachments);
      })
      .catch((error) =>
        Dialog.alert(
          "Could not paste image",
          error instanceof Error ? error.message : "Try again.",
        ),
      )
      .finally(() => changeQuestionAttachmentPreparation(key, -1));
=======
    const key = questionAttachmentDraftKey(
      selectedThread.environmentId,
      selectedThread.id,
      props.requestId,
      props.question.id,
    );
    const preparation = startQuestionImagePreparation(key);
    void convertPastedImagesToAttachments({ uris })
      .then((result) =>
        preparation.complete(result, {
          isActive: () => scope.active,
          append: (attachments) => append(key, attachments),
        }),
      )
      .then(({ error, rejected }) => {
        const problems = [
          ...(error ? [error] : []),
          ...(rejected > 0 ? [gt`Too many attachments.`] : []),
        ];
        if (problems.length) Dialog.alert(gt`Could not paste image`, problems.join("\n\n"));
      })
      .catch((error) =>
        Dialog.alert(gt`Could not paste image`, errorDisplayMessage(error, m) ?? gt`Try again.`),
      )
      .finally(preparation.finish);
>>>>>>> theirs
  });
<<<<<<< ours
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
  const pick = (kind: "media" | "files") =>
    selectedThread
      ? pickQuestionAttachments(
          attachmentTarget(selectedThread),
          kind,
          capabilities?.fileAttachments?.maxUploadBytes,
        )
      : Promise.resolve();
||||||| base
  if (!selectedThread || props.question.allowCustomAnswer === false) return null;
  const { environmentId, id: threadId } = selectedThread;
  const capabilities = configs.get(environmentId)?.environment.capabilities;
  const canAttach = capabilities !== undefined;
  const key = questionAttachmentDraftKey(
    environmentId,
    threadId,
    props.requestId,
    props.question.id,
  );
  const attachments = drafts[key]?.attachments ?? [];
  const pick = async (kind: "media" | "files") => {
    const scope = pickerScope.current;
    changeQuestionAttachmentPreparation(key, 1);
    const picked = await settlePromise(async () => {
      const existingCount = appAtomRegistry.get(composerDraftsAtom)[key]?.attachments.length ?? 0;
      const result =
        kind === "files"
          ? await pickComposerFiles({
              existingCount,
              maxBytes: capabilities?.fileAttachments?.maxUploadBytes,
            })
          : await pickComposerMedia({
              existingCount,
              maxVideoBytes: capabilities?.fileAttachments?.maxUploadBytes,
            });
      const picked = "files" in result ? result.files : result.attachments;
      // Resolution on another client clears the reservation while the picker is open.
      if (
        !scope.active ||
        (appAtomRegistry.get(questionAttachmentPreparationAtom)[key] ?? 0) === 0
      ) {
        await releaseUnusedComposerAttachmentFiles(picked);
        return;
      }
      const rejected = append(key, picked);
      if (result.error || rejected > 0)
        Dialog.alert("Could not attach file", result.error ?? "Too many attachments.");
    });
    changeQuestionAttachmentPreparation(key, -1);
    if (AsyncResult.isFailure(picked)) {
      const error = squashAtomCommandFailure(picked);
      Dialog.alert("Could not attach file", error instanceof Error ? error.message : "Try again.");
    }
  };
=======
  if (!selectedThread || props.question.allowCustomAnswer === false) return null;
  const { environmentId, id: threadId } = selectedThread;
  const capabilities = configs.get(environmentId)?.environment.capabilities;
  const canAttach = capabilities !== undefined;
  const key = questionAttachmentDraftKey(
    environmentId,
    threadId,
    props.requestId,
    props.question.id,
  );
  const attachments = drafts[key]?.attachments ?? [];
  const pick = async (kind: ComposerMediaSource | "files") => {
    const scope = pickerScope.current;
    const picked = await settlePromise(async () => {
      const result = await pickQuestionAttachments({
        key,
        kind,
        maxUploadBytes: capabilities?.fileAttachments?.maxUploadBytes,
        isActive: () => scope.active,
        append: (attachments) => append(key, attachments),
      });
      if (result.error || result.rejected > 0)
        Dialog.alert(gt`Could not attach file`, result.error ?? gt`Too many attachments.`);
    });
    if (AsyncResult.isFailure(picked)) {
      const error = squashAtomCommandFailure(picked);
      Dialog.alert(gt`Could not attach file`, errorDisplayMessage(error, m) ?? gt`Try again.`);
    }
  };
>>>>>>> theirs
  return (
    <View className="gap-2">
<<<<<<< ours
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
||||||| base
      {canAttach ? (
        <ComposerAttachmentButton
          disabled={props.disabled}
          supportsFiles
          onPickMedia={() => pick("media")}
          onPickFiles={() => pick("files")}
        />
=======
      {canAttach ? (
        <ComposerAttachmentButton
          disabled={props.disabled}
          supportsFiles
          onPickMedia={pick}
          onPickFiles={() => pick("files")}
        />
>>>>>>> theirs
      ) : null}
<<<<<<< ours
      {/* Styled like the composer: rounded surface, attach button inline, multi-line text. */}
      <View className="flex-row items-end rounded-[27px] border border-composer-border bg-composer-surface">
        {canAttach ? (
          <ComposerAttachmentButton
            disabled={props.disabled}
            supportsFiles
            onPickMedia={() => pick("media")}
            onPickFiles={() => pick("files")}
          />
        ) : null}
        <View className="min-w-0 flex-1">
          <TextInputWrapper onPaste={paste}>
            <TextInput
              ref={inputRef}
              defaultValue={initialText}
              multiline
              editable={!props.disabled}
              onChangeText={(text) => {
                nativeText.current = text;
                props.onChangeText(text);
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
                props.question.options.length > 0 ? "Add a note (optional)" : "Type your answer"
              }
              className={cn(
                "max-h-40 min-h-[44px] py-3 pr-4 font-sans text-base text-foreground",
                canAttach ? "pl-1" : "pl-4",
              )}
            />
          </TextInputWrapper>
        </View>
      </View>
||||||| base
      <ComposerAttachmentStrip
        environmentId={environmentId}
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
            environmentId: String(environmentId),
            threadId: String(threadId),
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
      <TextInputWrapper onPaste={paste}>
        <TextInput
          ref={inputRef}
          defaultValue={initialText}
          multiline={props.question.initialAnswer !== undefined}
          submitBehavior={props.question.initialAnswer !== undefined ? "newline" : undefined}
          editable={!props.disabled}
          onChangeText={(text) => {
            nativeText.current = text;
            props.onChangeText(text);
          }}
          onFocus={() => {
            focusedRef.current = true;
            onInputFocusChange?.(true);
          }}
          onBlur={() => {
            focusedRef.current = false;
            onInputFocusChange?.(false);
          }}
          placeholder="Or type a custom answer"
          className="min-h-[54px] rounded-2xl border border-input-border bg-input px-3.5 py-3 font-sans text-base text-foreground"
        />
      </TextInputWrapper>
=======
      <ComposerAttachmentStrip
        environmentId={environmentId}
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
            environmentId: String(environmentId),
            threadId: String(threadId),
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
      <TextInputWrapper onPaste={paste}>
        <TextInput
          ref={inputRef}
          defaultValue={initialText}
          multiline={props.question.initialAnswer !== undefined}
          submitBehavior={props.question.initialAnswer !== undefined ? "newline" : undefined}
          editable={!props.disabled}
          onChangeText={(text) => {
            nativeText.current = text;
            props.onChangeText(text);
          }}
          onFocus={() => {
            focusedRef.current = true;
            onInputFocusChange?.(true);
          }}
          onBlur={() => {
            focusedRef.current = false;
            onInputFocusChange?.(false);
          }}
          placeholder={gt`Or type a custom answer`}
          className="min-h-[54px] rounded-2xl border border-input-border bg-input px-3.5 py-3 font-sans text-base text-foreground"
        />
      </TextInputWrapper>
>>>>>>> theirs
    </View>
  );
}
