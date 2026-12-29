import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { useResolveClassNames } from "uniwind";
import { vi } from "vite-plus/test";

const android = Platform.OS === "android";
const delayed = new WeakMap<HTMLTextAreaElement, () => void>();

type Field = {
  element: HTMLTextAreaElement;
  count: number;
};

// RCTTextInputComponentView.updateState / setTextAndSelection and ReactEditText.canUpdateWithEventCount.
function accepts(count: number, nativeCount: number) {
  return android ? count >= nativeCount : count === nativeCount;
}

export const setTextAndSelection = vi.fn(
  (field: Field, count: number, text: string, start: number, end: number) => {
    if (!accepts(count, field.count)) return;
    field.element.value = text;
    field.element.setSelectionRange(start, end);
  },
);

export function AppTextInput(props: {
  ref?: Ref<Field & { clear: () => void }>;
  defaultValue?: string;
  multiline?: boolean;
  placeholder?: string;
  className?: string;
  style?: { color?: unknown; fontSize?: number };
  onChange?: (event: {
    nativeEvent: { text: string; eventCount: number };
    timeStamp: number;
  }) => void;
  onChangeText?: (text: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  // TextInput.js passes defaultValue as native text on every render, including after edits.
  const text = props.defaultValue ?? "";
  const [initial] = useState(text);
  const element = useRef<HTMLTextAreaElement>(null);
  const count = useRef(0);
  const stateCount = useRef(0);
  const [acknowledged, setAcknowledged] = useState(0);
  const { fontScale, width } = useWindowDimensions();
  const resolved = useResolveClassNames("text-base text-foreground");
  const { color, fontSize } = props.style ?? resolved;
  const tree = { text, color, fontSize, fontScale, width, className: props.className };
  const previous = useRef(tree);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- simulate Fabric rebuilding the native attributed string before parent layout effects
  useLayoutEffect(() => {
    const old = previous.current;
    const attributes =
      old.color !== color || old.fontScale !== fontScale || old.fontSize !== fontSize;
    // AttributedString drops empty fragments. iOS compares content only. Android also
    // compares base attributes and nonempty fragment frames, sending count zero for layout.
    const content = old.text !== text || (text !== "" && attributes);
    const resized = old.width !== width || old.className !== props.className;
    if (!content && !(android && (attributes || (text !== "" && resized)))) return;
    // AndroidTextInputShadowNode can reject the tree before Java ever sees it.
    if (android && acknowledged < stateCount.current) return;
    previous.current = tree;
    stateCount.current = content ? acknowledged : 0;
    const field = element.current!;
    if (!accepts(stateCount.current, count.current)) return;
    // Both managers preserve an insertion point relative to the end of the old text.
    const caret = Math.max(0, text.length - (field.value.length - field.selectionStart));
    field.value = text;
    field.setSelectionRange(caret, caret);
  });
  useImperativeHandle(props.ref, () => ({
    element: element.current!,
    get count() {
      return count.current;
    },
    clear: () => {
      element.current!.value = "";
    },
  }));
  return (
    <textarea
      ref={element}
      defaultValue={initial}
      data-base={text}
      data-multiline={String(props.multiline)}
      placeholder={props.placeholder}
      className={props.className}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
      onChange={(event) => {
        const text = event.target.value;
        // ReactTextInputTextWatcher increments for both Fabric state and the JS event.
        if (android) stateCount.current = ++count.current;
        const eventCount = ++count.current;
        const timeStamp = performance.now();
        const deliver = () => {
          props.onChange?.({ nativeEvent: { text, eventCount }, timeStamp });
          props.onChangeText?.(text);
          setAcknowledged(eventCount);
        };
        if (delayed.has(event.target)) delayed.set(event.target, deliver);
        else deliver();
      }}
    />
  );
}

export function typeNote(field: HTMLTextAreaElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

export function holdNoteChange(field: HTMLTextAreaElement, text: string) {
  delayed.set(field, () => {
    throw new Error("Missing native edit");
  });
  typeNote(field, text);
  const deliver = delayed.get(field)!;
  delayed.delete(field);
  return deliver;
}
