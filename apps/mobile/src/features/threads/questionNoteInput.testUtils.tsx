import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { vi } from "vite-plus/test";

// Model the native field, not the survey component. It takes defaultValue only on mount.
type Field = {
  element: HTMLTextAreaElement;
  count: number;
};

export const setTextAndSelection = vi.fn(
  (field: Field, count: number, text: string, start: number, end: number) => {
    if (count !== field.count) return;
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
  onChange?: (event: { nativeEvent: { text: string; eventCount: number } }) => void;
  onChangeText?: (text: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const [initial] = useState(props.defaultValue);
  const element = useRef<HTMLTextAreaElement>(null);
  const count = useRef(0);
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
      data-multiline={String(props.multiline)}
      placeholder={props.placeholder}
      className={props.className}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
      onChange={(event) => {
        const text = event.target.value;
        props.onChange?.({ nativeEvent: { text, eventCount: ++count.current } });
        props.onChangeText?.(text);
      }}
    />
  );
}

export function typeNote(field: HTMLTextAreaElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
