import Animated from "react-native-reanimated";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import {
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { useEffect, useEffectEvent, useRef, useState, type ComponentProps } from "react";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import type { PendingUserInput } from "@t3tools/client-runtime/work-log/thread-feed";
import { proseDirectionStyle, QuestionText } from "./PendingUserInputForm";
import { T, useGT } from "gt-react-native";

/** How long a single-select pick shows before the survey moves on, as on web. */
const AUTO_ADVANCE_DELAY_MS = 200;
/** Web shows the question after "Survey waiting" only when the bar is this wide; on a phone it would shrink to one letter. */
const QUESTION_PREVIEW_MIN_WIDTH = 440;

export interface PendingUserInputCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly pendingUserInput: PendingUserInput;
  readonly drafts: Record<string, PendingUserInputDraftAnswer>;
  readonly questionIndex: number;
  /** Tucked into its slim bar; the composer then sends normal messages. */
  readonly hidden: boolean;
  readonly responding: boolean;
  /** Animated max height of the question list, so a long survey scrolls above the keyboard. */
  readonly bodyHeightStyle: ComponentProps<typeof Animated.ScrollView>["style"];
  readonly onHiddenChange: (hidden: boolean) => void;
  readonly onSelectOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => void;
  /** True only when the editor has handed over any pending input and the note is empty. */
  readonly flushAndCheckEmpty: () => Promise<boolean>;
  /** Moves to the next question, or sends the answers after the last one. */
  readonly onAdvance: () => void;
  readonly onDismiss: () => void;
}

/** The survey as the web composer draws it at phone width: a drawer attached to the top of the composer. */
export function PendingUserInputCard(props: PendingUserInputCardProps) {
  const gt = useGT();
  const { pendingUserInput, hidden, responding } = props;
  const questionCount = pendingUserInput.questions.length;
  const question = pendingUserInput.questions[props.questionIndex] ?? null;
  const canRespond = pendingUserInput.responseCapability !== "not_resumable";
  const disabled = responding || !canRespond;
  const [wide, setWide] = useState(false);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draft = question ? props.drafts[question.id] : undefined;
  const hasNote = Boolean(draft?.customAnswer);
  const advance = useEffectEvent((optionValue: string) => {
    if (hidden || disabled || hasNote || !question || question.multiSelect) return;
    if (isPendingUserInputOptionSelected(question, draft, optionValue)) props.onAdvance();
  });
  const clearAdvanceTimer = () => {
    if (advanceTimer.current === null) return;
    clearTimeout(advanceTimer.current);
    advanceTimer.current = null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the timer and any in-flight editor read on unmount or a change of question
  useEffect(
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- reset only when the target or eligibility changes, not when the selected option renders
    () => clearAdvanceTimer,
    [
      props.environmentId,
      props.threadId,
      pendingUserInput.requestId,
      question?.id,
      hidden,
      disabled,
      hasNote,
    ],
  );
  if (question === null) return null;

  const direction = markdownProseDirection(
    pendingUserInput.questions
      .flatMap((entry) => [
        entry.header,
        entry.question,
        ...entry.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );
  const selectOption = (optionValue: string) => {
    if (disabled) return;
    const wasSelected = isPendingUserInputOptionSelected(question, draft, optionValue);
    props.onSelectOption(pendingUserInput.requestId, question, optionValue);
    clearAdvanceTimer();
    if (question.multiSelect || wasSelected || hasNote) return;
    const timer = setTimeout(async () => {
      const empty = await props.flushAndCheckEmpty();
      if (advanceTimer.current !== timer) return;
      advanceTimer.current = null;
      if (empty) advance(optionValue);
    }, AUTO_ADVANCE_DELAY_MS);
    advanceTimer.current = timer;
  };

  return (
    // Web's attached drawer: rounded on top only, drawn in the composer's colors, with no bottom
    // edge so it sits straight on the composer pill below it.
    <View
      className="overflow-hidden rounded-t-2xl border border-b-0 border-composer-border bg-composer-surface px-1 pb-1 pt-1"
      onLayout={(event) => setWide(event.nativeEvent.layout.width >= QUESTION_PREVIEW_MIN_WIDTH)}
    >
      <View className="flex-row items-center pr-4">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            hidden ? gt`Show the question and its options` : gt`Hide the question and its options`
          }
          accessibilityState={{ expanded: !hidden }}
          onPress={() => props.onHiddenChange(!hidden)}
          className="min-h-10 min-w-0 flex-1 flex-row items-center pl-6 active:opacity-70"
        >
          <View className="min-w-0 flex-1 flex-row items-center gap-1">
            {hidden ? (
              <>
                <Text className="text-2xs font-t3-medium text-foreground">
                  <T>Survey waiting</T>
                </Text>
                {wide ? (
                  <>
                    <Text className="mx-1 text-2xs text-foreground-muted/40">·</Text>
                    <Text
                      numberOfLines={1}
                      className="min-w-0 flex-1 text-2xs text-foreground-muted"
                      style={proseDirectionStyle(question.question, direction)}
                    >
                      {question.question}
                    </Text>
                  </>
                ) : null}
              </>
            ) : (
              <Text
                numberOfLines={1}
                className="min-w-0 flex-1 text-2xs text-foreground-muted"
                style={proseDirectionStyle(question.header, direction)}
              >
                {question.header}
              </Text>
            )}
          </View>
          {questionCount > 1 ? (
            <Text className="min-w-7 text-center text-2xs font-t3-medium text-foreground-muted">
              {props.questionIndex + 1}/{questionCount}
            </Text>
          ) : null}
          {hidden ? (
            <Text className="px-2 text-2xs font-t3-medium text-foreground">
              <T>Open</T>
            </Text>
          ) : null}
          <View className="size-7 items-center justify-center">
            <SymbolView
              name={hidden ? "chevron.up" : "chevron.down"}
              size={14}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
          </View>
        </Pressable>
        {pendingUserInput.dismissible && !hidden ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Close survey without answering`}
            disabled={responding}
            hitSlop={6}
            onPress={props.onDismiss}
            className="ml-5 size-7 items-center justify-center active:opacity-70"
          >
            <SymbolView
              name="xmark"
              size={14}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
          </Pressable>
        ) : null}
      </View>
      {hidden ? null : (
        <Animated.ScrollView
          bounces={false}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          style={props.bodyHeightStyle}
        >
          <View className="pb-1 pl-6 pr-4">
            {!canRespond ? (
              <Text className="pb-1 text-2xs text-foreground-muted">
                <T>
                  The provider process for this request is no longer available. Interrupt or restart
                  the run to continue.
                </T>
              </Text>
            ) : null}
            <View className="pt-0.5">
              <QuestionText
                markdown={question.question}
                environmentId={props.environmentId}
                threadId={props.threadId}
                workspaceRoot={props.workspaceRoot}
                setDirection={direction}
                preserveSoftBreaks
              />
            </View>
            <View className="-ml-2 mt-1.5">
              {question.options.map((option) => {
                const optionValue = option.value ?? option.label.trim();
                const selected = isPendingUserInputOptionSelected(question, draft, optionValue);
                const description =
                  option.description !== option.label ? option.description : undefined;
                return (
                  <View key={optionValue}>
                    <Pressable
                      accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                      accessibilityState={{ checked: selected, disabled }}
                      disabled={disabled}
                      onPress={() => selectOption(optionValue)}
                      className={cn(
                        "flex-row items-start gap-2.5 rounded-md py-1.5 pl-2 pr-2 active:bg-foreground/5",
                        disabled && "opacity-50",
                      )}
                    >
                      <View className="h-5 shrink-0 items-center justify-center">
                        <OptionMark
                          checked={selected}
                          multiSelect={question.multiSelect === true}
                        />
                      </View>
                      <View className="min-w-0 flex-1 gap-0.5">
                        <Text
                          className={cn(
                            "text-sm font-t3-medium leading-5",
                            selected ? "text-foreground" : "text-foreground/70",
                          )}
                          style={proseDirectionStyle(option.label, direction)}
                        >
                          {option.label}
                        </Text>
                        {description ? (
                          <Text
                            className="text-3xs leading-4 text-foreground-muted"
                            style={proseDirectionStyle(description, direction)}
                          >
                            {description}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                    {option.preview ? (
                      <View className="pb-1.5 pl-9 pr-2">
                        <QuestionText
                          markdown={option.preview}
                          environmentId={props.environmentId}
                          threadId={props.threadId}
                          workspaceRoot={props.workspaceRoot}
                          setDirection={direction}
                          preserveSoftBreaks
                        />
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </View>
        </Animated.ScrollView>
      )}
    </View>
  );
}

// Web's phone-width radio and checkbox: 18px, a faint fill, a primary disc once chosen.
function OptionMark(props: { readonly checked: boolean; readonly multiSelect: boolean }) {
  return (
    <View
      className={cn(
        "size-[18px] items-center justify-center border border-foreground/55 bg-foreground/5",
        props.multiSelect ? "rounded-[5px]" : "rounded-full",
      )}
    >
      {props.checked ? (
        <View
          className={cn(
            "absolute -inset-px items-center justify-center bg-primary",
            props.multiSelect ? "rounded-[5px]" : "rounded-full",
          )}
        >
          {props.multiSelect ? (
            <SymbolView
              name="checkmark"
              size={12}
              weight="semibold"
              tintColorClassName="accent-primary-foreground"
              type="monochrome"
            />
          ) : (
            <View className="size-2 rounded-full bg-primary-foreground" />
          )}
        </View>
      ) : null}
    </View>
  );
}
