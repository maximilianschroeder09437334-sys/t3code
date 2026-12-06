import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { Platform } from "react-native";

import type { PickerDialogProps } from "./PickerDialog.types";

export function PickerDialog(props: PickerDialogProps) {
  return (
    <DateTimePicker
      value={props.value}
      mode={props.mode}
      display={Platform.OS === "ios" ? "spinner" : "default"}
      onDismiss={props.onDismiss}
      onValueChange={(_, selected) => props.onConfirm(selected)}
    />
  );
}
