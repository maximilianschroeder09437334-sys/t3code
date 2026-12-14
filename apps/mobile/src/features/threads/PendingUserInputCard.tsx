import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import {
<<<<<<< ours
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { useEffect, useEffectEvent, useRef, useState, type ComponentProps } from "react";
import { Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
||||||| base
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@t3tools/shared/textDirection";
import { useNavigation } from "@react-navigation/native";
import { Plural, T, useGT, Var, plural, part } from "gt-react-native";
import { useRef } from "react";
import { Platform, Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type DerivedValue,
  type SharedValue,
} from "react-native-reanimated";
=======
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@t3tools/shared/textDirection";
import { useNavigation } from "@react-navigation/native";
import { T, useGT, plural, part } from "gt-react-native";
import { useRef } from "react";
import { Platform, Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type DerivedValue,
  type SharedValue,
} from "react-native-reanimated";
>>>>>>> theirs

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
<<<<<<< ours
||||||| base
import { ControlPill } from "../../components/ui/ControlPill";
=======
import { Chip } from "../../components/ui/Chip";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { ControlPill } from "../../components/ui/ControlPill";
import { ListSection } from "../../components/ui/ListSection";
>>>>>>> theirs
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
  /** Moves to the next question, or sends the answers after the last one. */
  readonly onAdvance: () => void;
  readonly onDismiss: () => void;
}

/** The survey as the web composer draws it at phone width: a drawer attached to the top of the composer. */
export function PendingUserInputCard(props: PendingUserInputCardProps) {
  const gt = useGT();
<<<<<<< ours
  const { pendingUserInput, hidden, responding } = props;
  const questionCount = pendingUserInput.questions.length;
  const question = pendingUserInput.questions[props.questionIndex] ?? null;
  const canRespond = pendingUserInput.responseCapability !== "not_resumable";
  const disabled = responding || !canRespond;
  const [wide, setWide] = useState(false);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const advance = useEffectEvent(props.onAdvance);
  const clearAdvanceTimer = () => {
    if (advanceTimer.current === null) return;
    clearTimeout(advanceTimer.current);
    advanceTimer.current = null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync, react/exhaustive-effect-dependencies -- cancels the pending auto-advance when the question changes, the survey hides or the card unmounts
  useEffect(() => clearAdvanceTimer, [question?.id, hidden]);
  if (question === null) return null;

  const direction = markdownProseDirection(
    pendingUserInput.questions
      .flatMap((entry) => [
        entry.header,
        entry.question,
        ...entry.options.flatMap((option) => [option.label, option.description ?? ""]),
||||||| base
  const questionCount = props.pendingUserInput.questions.length;
  const canRespond = props.pendingUserInput.responseCapability !== "not_resumable";
  const isResponding = props.respondingUserInputId === props.pendingUserInput.requestId;
  const responseDisabled = !canRespond || isResponding;
  const setDirection = markdownProseDirection(
    props.pendingUserInput.questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
=======
  const { colorScheme } = useControlTheme();
  const count = props.pendingUserInput.questions.length;
  const canRespond = props.pendingUserInput.responseCapability !== "not_resumable";
  const isResponding = props.respondingUserInputId === props.pendingUserInput.requestId;
  const responseDisabled = !canRespond || isResponding;
  const setDirection = markdownProseDirection(
    props.pendingUserInput.questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
>>>>>>> theirs
      ])
      .join(" "),
  );
  const draft = props.drafts[question.id];
  // A typed note travels with the picked options, so the user may still be editing it.
  const hasNote = (draft?.customAnswer ?? "").trim().length > 0;

  const selectOption = (optionValue: string) => {
    if (disabled) return;
    const wasSelected = isPendingUserInputOptionSelected(question, draft, optionValue);
    props.onSelectOption(pendingUserInput.requestId, question, optionValue);
    clearAdvanceTimer();
    if (question.multiSelect || wasSelected || hasNote) return;
    advanceTimer.current = setTimeout(() => {
      advanceTimer.current = null;
      advance();
    }, AUTO_ADVANCE_DELAY_MS);
  };

<<<<<<< ours
  return (
    // Web's attached drawer: rounded on top only, drawn in the composer's colors, with no bottom
    // edge so it sits straight on the composer pill below it.
||||||| base
  const stopButton = props.onStopThread ? (
    <ControlPill
      accessibilityLabel={gt({ context: "verb, stops the thread" })`Stop`}
      icon="stop.fill"
      variant="danger"
      className="h-9 w-9"
      disabled={!props.canOperateThread}
      onPress={props.onStopThread}
    />
  ) : null;
  const bar = (
=======
  const stopButton = (compact: boolean) =>
    props.onStopThread ? (
      <ControlPill
        accessibilityLabel={gt({ context: "verb, stops the thread" })`Stop`}
        icon="stop.fill"
        iconNode={
          compact ? (
            <SymbolView name="stop.fill" size={13} tintColorClassName="accent-danger-foreground" />
          ) : undefined
        }
        variant="danger"
        className={compact ? "bg-transparent" : undefined}
        disabled={!props.canOperateThread}
        onPress={props.onStopThread}
      />
    ) : null;
  const bar = (
>>>>>>> theirs
    <View
<<<<<<< ours
      className="overflow-hidden rounded-t-2xl border border-b-0 border-composer-border bg-composer-surface px-1 pb-1 pt-1"
      onLayout={(event) => setWide(event.nativeEvent.layout.width >= QUESTION_PREVIEW_MIN_WIDTH)}
||||||| base
      onLayout={handleBarLayout}
      pointerEvents={props.collapsed ? "auto" : "none"}
      accessibilityElementsHidden={!props.collapsed}
      importantForAccessibility={props.collapsed ? "auto" : "no-hide-descendants"}
      className="flex-row items-center gap-2 rounded-full border border-border bg-card-alt py-1.5 pl-4 pr-1.5"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`${plural(
          { count: questionCount },
          {
            one: part`Expand user input, ${{ count: questionCount }} question`,
            other: part`Expand user input, ${{ count: questionCount }} questions`,
          },
        )}`}
        onPress={props.onToggleCollapsed}
        className="min-h-10 flex-1 flex-row items-center gap-2 active:opacity-70"
      >
        <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
          <T>User input needed</T>
        </Text>
        <Text className="font-sans text-xs text-foreground-muted">
          <T>
            <Plural
              n={questionCount}
              one={
                <>
                  <Var>{questionCount}</Var> question
                </>
              }
            >
              <Var>{questionCount}</Var> questions
            </Plural>
          </T>
        </Text>
        <View className="flex-1" />
        <SymbolView
          name="chevron.up"
          size={12}
          tintColorClassName={"accent-icon-subtle"}
          type="monochrome"
        />
      </Pressable>
      {stopButton}
    </View>
  );
  const card = (
    <Animated.View
      onLayout={handleCardLayout}
      pointerEvents={props.collapsed ? "none" : "auto"}
      accessibilityElementsHidden={props.collapsed}
      importantForAccessibility={props.collapsed ? "no-hide-descendants" : "auto"}
      className="overflow-hidden gap-2.5 rounded-[20px] border border-border bg-card-alt p-4"
      style={cardAnimatedStyle}
=======
      onLayout={handleBarLayout}
      pointerEvents={props.collapsed ? "auto" : "none"}
      accessibilityElementsHidden={!props.collapsed}
      importantForAccessibility={props.collapsed ? "auto" : "no-hide-descendants"}
      className="flex-row items-center justify-center gap-2"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`${plural(
          { count },
          {
            one: part`Expand user input, ${{ count }} question`,
            other: part`Expand user input, ${{ count }} questions`,
          },
        )}`}
        onPress={props.onToggleCollapsed}
        className="min-h-[44px] shrink justify-center active:opacity-70"
      >
        <Chip
          glass
          colorScheme={colorScheme}
          label={gt`${plural({ count }, { one: part`${{ count }} question`, other: part`${{ count }} questions` })}`}
          trailingIcon="chevron.up"
        />
      </Pressable>
      {stopButton(true)}
    </View>
  );
  const card = (
    <Animated.View
      onLayout={handleCardLayout}
      pointerEvents={props.collapsed ? "none" : "auto"}
      accessibilityElementsHidden={props.collapsed}
      importantForAccessibility={props.collapsed ? "no-hide-descendants" : "auto"}
      className="overflow-hidden gap-2.5 rounded-[20px] border border-border bg-card-alt p-4"
      style={cardAnimatedStyle}
>>>>>>> theirs
    >
<<<<<<< ours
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
            className="size-7 items-center justify-center active:opacity-70"
          >
            <SymbolView
              name="xmark"
              size={14}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
          </Pressable>
||||||| base
      <View className="flex-row items-start gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Collapse user input`}
          onPress={props.onToggleCollapsed}
          className="flex-1 flex-row items-start gap-2"
        >
          <View className="flex-1 gap-2.5">
            <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
              <T>User input needed</T>
            </Text>
            <Text className="font-t3-bold text-lg text-foreground">
              <T>Fill in the pending answers</T>
            </Text>
          </View>
          <View className="h-8 w-8 items-center justify-center rounded-full bg-subtle-strong">
            <SymbolView
              name="chevron.down"
              size={13}
              tintColorClassName={"accent-icon-subtle"}
              type="monochrome"
            />
          </View>
        </Pressable>
        {stopButton}
      </View>
      <ScrollView
        bounces={false}
        className="min-h-0"
        contentContainerClassName="gap-2.5 pb-1"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator
        style={{ flexShrink: 1 }}
      >
        {!canRespond ? (
          <Text className="font-sans text-sm leading-5 text-foreground-muted">
            <T>
              The provider process for this request is no longer available. Interrupt or restart the
              run to continue.
            </T>
          </Text>
=======
      <ScrollView
        bounces={false}
        className="min-h-0"
        contentContainerClassName="gap-2.5 pb-1"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator
        style={{ flexShrink: 1 }}
      >
        {!canRespond ? (
          <Text className="font-sans text-sm leading-5 text-foreground-muted">
            <T>
              The provider process for this request is no longer available. Interrupt or restart the
              run to continue.
            </T>
          </Text>
>>>>>>> theirs
        ) : null}
<<<<<<< ours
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
||||||| base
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
=======
        {props.pendingUserInput.questions.map((question) => {
          const draft = props.drafts[question.id];
          return (
            <View key={question.id} className="gap-2 pt-1">
>>>>>>> theirs
              <QuestionText
                markdown={question.question}
                environmentId={props.environmentId}
                threadId={props.threadId}
                workspaceRoot={props.workspaceRoot}
                setDirection={direction}
                preserveSoftBreaks
              />
<<<<<<< ours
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
||||||| base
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
                          "min-h-12 w-full rounded-2xl border px-3.5 py-3",
                          selected ? "border-primary bg-primary/10" : "border-border bg-input",
                        )}
                        onPress={() =>
                          props.onSelectOption(
                            props.pendingUserInput.requestId,
                            question,
                            optionValue,
                          )
                        }
                      >
                        <View className="min-w-0 flex-1 gap-0.5">
=======
              {question.header.trim() && question.header.trim() !== question.question.trim() ? (
                <Text
                  textRole="footnote"
                  className="font-t3-medium text-foreground-secondary"
                  style={proseDirectionStyle(question.header, setDirection)}
                >
                  {question.header}
                </Text>
              ) : null}
              {question.multiSelect ? (
                <Text textRole="footnote" className="text-foreground-secondary">
                  <T>Select all that apply</T>
                </Text>
              ) : null}
              <ListSection>
                {question.options.map((option, index) => {
                  const optionValue = option.value ?? option.label.trim();
                  const selected = isPendingUserInputOptionSelected(question, draft, optionValue);
                  const description =
                    option.description !== option.label ? option.description : undefined;
                  return (
                    <View
                      key={optionValue}
                      className={index > 0 ? "border-t border-border-subtle" : undefined}
                    >
                      <Pressable
                        accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                        accessibilityState={{ checked: selected, disabled: responseDisabled }}
                        disabled={responseDisabled}
                        className={cn(
                          "min-h-14 flex-row items-center gap-3 px-4 py-3 active:bg-subtle",
                          responseDisabled && "opacity-45",
                        )}
                        onPress={() =>
                          props.onSelectOption(
                            props.pendingUserInput.requestId,
                            question,
                            optionValue,
                          )
                        }
                      >
                        <View className="min-w-0 flex-1 gap-0.5">
>>>>>>> theirs
                          <Text
<<<<<<< ours
                            className="text-3xs leading-4 text-foreground-muted"
                            style={proseDirectionStyle(description, direction)}
||||||| base
                            className={cn(
                              "font-t3-bold text-sm",
                              selected ? "text-foreground" : "text-foreground-secondary",
                            )}
                            style={proseDirectionStyle(option.label, setDirection)}
=======
                            textRole="body"
                            style={proseDirectionStyle(option.label, setDirection)}
>>>>>>> theirs
                          >
                            {description}
                          </Text>
<<<<<<< ours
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
||||||| base
                          {description ? (
                            <Text
                              className="font-sans text-sm leading-5 text-foreground-muted"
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
                  onChangeText={(value) =>
                    props.onChangeCustomAnswer(props.pendingUserInput.requestId, question.id, value)
                  }
                  onInputFocusChange={props.onInputFocusChange}
                />
              ) : null}
=======
                          {description ? (
                            <Text
                              textRole="footnote"
                              className="text-foreground-secondary"
                              style={proseDirectionStyle(description, setDirection)}
                            >
                              {description}
                            </Text>
                          ) : null}
                        </View>
                        <View
                          accessibilityElementsHidden
                          importantForAccessibility="no-hide-descendants"
                          className="size-6 items-center justify-center"
                        >
                          {selected ? (
                            <SymbolView
                              name="checkmark"
                              size={18}
                              tintColorClassName="accent-primary-text"
                              type="monochrome"
                              weight="semibold"
                            />
                          ) : null}
                        </View>
                      </Pressable>
                      {option.preview ? (
                        <View className="px-4 pb-3">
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
              </ListSection>
              {question.allowCustomAnswer !== false ? (
                <QuestionAttachments
                  key={`${props.pendingUserInput.requestId}:${question.id}`}
                  requestId={props.pendingUserInput.requestId}
                  question={question}
                  questions={props.pendingUserInput.questions}
                  disabled={responseDisabled}
                  value={draft?.customAnswer ?? ""}
                  onChangeText={(value) =>
                    props.onChangeCustomAnswer(props.pendingUserInput.requestId, question.id, value)
                  }
                  onInputFocusChange={props.onInputFocusChange}
                />
              ) : null}
>>>>>>> theirs
            </View>
<<<<<<< ours
          </View>
        </Animated.ScrollView>
      )}
    </View>
||||||| base
          );
        })}
      </ScrollView>
      <Button
        label={gt`Submit answers`}
        fullWidth
        tone={props.answers ? "primary" : "secondary"}
        disabled={!props.canOperateThread || responseDisabled || props.answers === null}
        onPress={() => void props.onSubmit()}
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
    </Animated.View>
=======
          );
        })}
      </ScrollView>
      <View className="flex-row items-center gap-3">
        <ControlPill
          accessibilityLabel={gt`Collapse user input`}
          icon="chevron.down"
          onPress={props.onToggleCollapsed}
        />
        <View className="min-w-0 flex-1">
          <Button
            label={gt`Submit answers`}
            fullWidth
            tone={props.answers ? "primary" : "secondary"}
            disabled={!props.canOperateThread || responseDisabled || props.answers === null}
            onPress={() => void props.onSubmit()}
          />
        </View>
        {stopButton(false)}
      </View>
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
    </Animated.View>
>>>>>>> theirs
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
