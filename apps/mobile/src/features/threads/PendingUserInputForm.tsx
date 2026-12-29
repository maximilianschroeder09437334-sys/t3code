import { Button } from "../../components/ui/Button";
import { QuestionAttachments } from "./QuestionAttachments";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  userInputDraftKey,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@t3tools/shared/textDirection";
import { useNavigation } from "@react-navigation/native";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  fileRoutePathSegments,
  resolveFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { useLiveThreadLinkLabels } from "../../state/entities";
import { useEnvironmentConnection } from "../../state/presentation";
import { readUserInputDraftCustomAnswer } from "../../state/user-input-drafts";
import {
  userInputDraftSync,
  useUserInputDraftAnswersKnown,
} from "../../state/user-input-draft-sync";
import { useSurveySendWait } from "./use-survey-send-wait";
import {
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { PendingUserInput } from "@t3tools/client-runtime/work-log/thread-feed";
import { derivePendingUserInputSubmitState } from "./pendingUserInputSubmit";
import { T, Var, useGT } from "gt-react-native";

export interface PendingUserInputFormProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly canOperateThread: boolean;
  readonly pendingUserInput: PendingUserInput;
  readonly onInputFocusChange?: (focused: boolean) => void;
  readonly drafts: Record<string, PendingUserInputDraftAnswer>;
  readonly answers: Record<string, string | ReadonlyArray<string>> | null;
  readonly respondingUserInputId: RuntimeRequestId | null;
  readonly onSelectOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => void;
  readonly onChangeCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onSubmit: () => Promise<unknown>;
  readonly onDismiss: () => Promise<unknown>;
  /**
   * Lays the questions out in flow instead of in their own scroll view, for hosts (the Home
   * card) that already sit inside a scrolling list.
   */
  readonly inFlow?: boolean;
}

export function proseDirectionStyle(text: string, setDirection: TextDirection | undefined) {
  const direction = textDirection(text);
  return {
    ...(direction ? { direction, writingDirection: direction } : null),
    textAlign: (direction === "rtl") === (setDirection === "rtl") ? "left" : "right",
  } as const;
}

export function QuestionText(props: {
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly setDirection: TextDirection | undefined;
  readonly preserveSoftBreaks?: boolean;
}) {
  const styles = useMarkdownPreviewStyles();
  const markdown = useLiveThreadLinkLabels(props.markdown, props.environmentId);
  const navigation = useNavigation();
  const openPullRequest = useOpenPullRequest();
  const openLink = (href: string) => {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind !== "file") {
      void openPullRequest(href);
      return;
    }
    const path = resolveFileLinkPath(props.workspaceRoot, link.path);
    if (path === null) return;
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(
        resolveWorkspaceRelativeFilePath(props.workspaceRoot, path) ?? path,
      ),
      ...(link.line ? { line: String(link.line) } : {}),
    });
  };
  return (
    <SelectableMarkdownText
      markdown={markdown}
      textStyle={styles.nativeTextStyle}
      writingDirection={markdownProseDirection(markdown)}
      // Android's renderer aligns relative to each paragraph's direction.
      textAlign={
        Platform.OS === "android" ? undefined : props.setDirection === "rtl" ? "right" : "left"
      }
      onLinkPress={openLink}
      preserveSoftBreaks={props.preserveSoftBreaks}
    />
  );
}

export function PendingUserInputForm(props: PendingUserInputFormProps) {
  const gt = useGT();
  const questionCount = props.pendingUserInput.questions.length;
  const canRespond = props.pendingUserInput.responseCapability !== "not_resumable";
  const isResponding = props.respondingUserInputId === props.pendingUserInput.requestId;
  const responseDisabled = !canRespond || isResponding;
  const { waiting } = useSurveySendWait({
    environmentId: props.environmentId,
    threadId: props.threadId,
    pendingUserInput: props.pendingUserInput,
    connected: useEnvironmentConnection(props.environmentId).connection?.phase === "connected",
    answersKnown: useUserInputDraftAnswersKnown(props.environmentId),
  });
  const { answeredCount, allAnswered, submitEnabled } = derivePendingUserInputSubmitState({
    questions: props.pendingUserInput.questions,
    drafts: props.drafts,
    answers: props.answers,
    canOperateThread: props.canOperateThread,
    responseDisabled: responseDisabled || waiting,
  });
  const setDirection = markdownProseDirection(
    props.pendingUserInput.questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );
  const questions = (
    <>
      {!canRespond ? (
        <Text className="font-sans text-sm leading-5 text-foreground-muted">
          <T>
            The provider process for this request is no longer available. Interrupt or restart the
            run to continue.
          </T>
        </Text>
      ) : null}
      {props.pendingUserInput.questions.map((question) => {
        const draft = props.drafts[question.id];
        return (
          <View key={question.id} className="gap-2 pt-1">
            <Text
              className="font-t3-bold text-xs uppercase tracking-[1px] text-foreground-muted"
              style={proseDirectionStyle(question.header, setDirection)}
            >
              {question.header}
            </Text>
            <QuestionText
              markdown={question.question}
              environmentId={props.environmentId}
              threadId={props.threadId}
              workspaceRoot={props.workspaceRoot}
              setDirection={setDirection}
              preserveSoftBreaks
            />
            <View className="gap-2">
              {question.options.map((option) => {
                const optionValue = option.value ?? option.label.trim();
                const selected = isPendingUserInputOptionSelected(question, draft, optionValue);
                const description =
                  option.description !== option.label ? option.description : undefined;
                return (
                  <View key={optionValue} className="gap-1.5">
                    <Pressable
                      accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                      accessibilityState={{ checked: selected, disabled: responseDisabled }}
                      disabled={responseDisabled}
                      className={cn(
                        "min-h-12 w-full flex-row items-center gap-3 rounded-2xl border px-3.5 py-3",
                        selected ? "border-primary bg-primary" : "border-border bg-input",
                      )}
                      onPress={() =>
                        props.onSelectOption(
                          props.pendingUserInput.requestId,
                          question,
                          optionValue,
                        )
                      }
                    >
                      <SymbolView
                        name={selected ? "checkmark.circle.fill" : "circle"}
                        size={20}
                        tintColorClassName={
                          selected ? "accent-primary-foreground" : "accent-icon-muted"
                        }
                        type="monochrome"
                      />
                      <View className="min-w-0 flex-1 gap-0.5">
                        <Text
                          className={cn(
                            "font-t3-bold text-sm",
                            selected ? "text-primary-foreground" : "text-foreground-secondary",
                          )}
                          style={proseDirectionStyle(option.label, setDirection)}
                        >
                          {option.label}
                        </Text>
                        {description ? (
                          <Text
                            className={cn(
                              "font-sans text-sm leading-5",
                              selected ? "text-primary-foreground/80" : "text-foreground-muted",
                            )}
                            style={proseDirectionStyle(description, setDirection)}
                          >
                            {description}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                    {option.preview ? (
                      <View className="px-3.5">
                        <QuestionText
                          markdown={option.preview}
                          environmentId={props.environmentId}
                          threadId={props.threadId}
                          workspaceRoot={props.workspaceRoot}
                          setDirection={setDirection}
                          preserveSoftBreaks
                        />
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
            {question.allowCustomAnswer !== false ? (
              <QuestionAttachments
                key={`${props.pendingUserInput.requestId}:${question.id}`}
                requestId={props.pendingUserInput.requestId}
                question={question}
                questions={props.pendingUserInput.questions}
                disabled={responseDisabled}
                value={draft?.customAnswer ?? ""}
                readCurrentValue={() =>
                  readUserInputDraftCustomAnswer(
                    userInputDraftKey(
                      props.environmentId,
                      props.threadId,
                      props.pendingUserInput.requestId,
                    ),
                    question,
                  )
                }
                onChangeText={(value) =>
                  props.onChangeCustomAnswer(props.pendingUserInput.requestId, question.id, value)
                }
                onInputFocusChange={(focused) => {
                  userInputDraftSync.setFocused(
                    {
                      environmentId: props.environmentId,
                      threadId: props.threadId,
                      requestId: props.pendingUserInput.requestId,
                      questionId: question.id,
                    },
                    focused,
                  );
                  props.onInputFocusChange?.(focused);
                }}
                thread={{ environmentId: props.environmentId, id: props.threadId }}
              />
            ) : null}
          </View>
        );
      })}
    </>
  );
  return (
    <>
      {props.inFlow ? (
        <View className="gap-2.5 pb-1">{questions}</View>
      ) : (
        <ScrollView
          bounces={false}
          className="min-h-0"
          contentContainerClassName="gap-2.5 pb-1"
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator
          style={{ flexShrink: 1 }}
        >
          {questions}
        </ScrollView>
      )}
      {allAnswered ? null : (
        <Text className="font-sans text-xs text-foreground-tertiary">
          <T>
            <Var>{answeredCount}</Var> of <Var>{questionCount}</Var> answered. Pick an option or
            write a note for each question to send.
          </T>
        </Text>
      )}
      <Button
        label={gt`Submit answers`}
        fullWidth
        tone={submitEnabled ? "primary" : "neutral"}
        disabled={!submitEnabled}
        onPress={() => {
          if (submitEnabled) void props.onSubmit();
        }}
      />
      {props.pendingUserInput.dismissible ? (
        <Button
          label={gt`Dismiss without answering`}
          tone="text"
          disabled={isResponding}
          onPress={() => void props.onDismiss()}
        />
      ) : null}
      {!props.canOperateThread ? (
        <Text className="font-sans text-xs text-foreground-tertiary">
          <T>This connection cannot submit answers.</T>
        </Text>
      ) : null}
    </>
  );
}
