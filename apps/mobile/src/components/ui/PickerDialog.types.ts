export type PickerDialogProps = {
  readonly mode: "date" | "time";
  readonly value: Date;
  /** iOS reports each change as the wheel moves; Android reports once, on OK. */
  readonly onConfirm: (date: Date) => void;
  readonly onDismiss: () => void;
};
