import {
  BasicAlertDialog,
  Column,
  DateTimePicker,
  Host,
  Row,
  Shape,
  Surface,
  Text,
  TextButton,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth, padding, verticalScroll, width } from "@expo/ui/jetpack-compose/modifiers";
import { requireNativeModule } from "expo";
import { useEffect, useState } from "react";
import { AppState, useWindowDimensions } from "react-native";

import {
  applySnoozePickerDate,
  applySnoozePickerTime,
  snoozeDateToPickerDate,
} from "../../features/threads/customSnoozeDate";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { OverlayPortal } from "./OverlayPortal";
import type { PickerDialogProps } from "./PickerDialog.types";
import { pickerElementColors } from "./pickerColors";
import { T, useGT } from "gt-react-native";

const roundedCorner = Shape.RoundedCorner;

function systemUses24HourClock() {
  return requireNativeModule<{ is24HourFormat(): boolean }>("T3NativeControls").is24HourFormat();
}

/**
 * Themed Material date or clock picker in the app's own dialog, the same one Custom snooze
 * uses, instead of the unthemed system dialog.
 */
export function PickerDialog(props: PickerDialogProps) {
  const gt = useGT();
  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const [is24Hour, setIs24Hour] = useState(systemUses24HourClock);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState to re-read the native 24-hour clock setting when the app resumes
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setIs24Hour(systemUses24HourClock());
    });
    return () => subscription.remove();
  }, []);
  const titleTypography = useScaledTextRole("title");
  const bodyTypography = useScaledTextRole("footnote");
  const { width: windowWidth } = useWindowDimensions();
  const [picked, setPicked] = useState(props.value);
  // Changing initialDate resets Compose's picker state, so it is read once.
  const [initialDate] = useState(() =>
    props.mode === "date" ? snoozeDateToPickerDate(props.value) : props.value.toISOString(),
  );
  return (
    // Recycled rows can detach a zero-sized native dialog host.
    <OverlayPortal>
      <Host colorScheme={themeAppearance} style={{ height: 0, width: 0 }}>
        <BasicAlertDialog
          onDismissRequest={props.onDismiss}
          properties={{ usePlatformDefaultWidth: false }}
          modifiers={[width(Math.min(360, windowWidth - 32))]}
        >
          <Surface
            color={colors["--color-card-alt"]}
            contentColor={colors["--color-foreground"]}
            shape={roundedCorner({
              cornerRadii: { topStart: 28, topEnd: 28, bottomStart: 28, bottomEnd: 28 },
            })}
          >
            <Column modifiers={[fillMaxWidth(), verticalScroll()]}>
              <Column modifiers={[fillMaxWidth(), padding(24, 24, 24, 8)]}>
                <Text style={titleTypography}>
                  {props.mode === "date" ? gt`Select date` : gt`Select time`}
                </Text>
              </Column>
              <Column horizontalAlignment="center" modifiers={[fillMaxWidth()]}>
                <DateTimePicker
                  initialDate={initialDate}
                  displayedComponents={props.mode === "date" ? "date" : "hourAndMinute"}
                  is24Hour={is24Hour}
                  showVariantToggle={false}
                  elementColors={pickerElementColors(colors)}
                  // Null marks incomplete input; keep the last valid date.
                  onDateSelected={(date) => {
                    if (!date) return;
                    setPicked((current) =>
                      props.mode === "date"
                        ? applySnoozePickerDate(current, date)
                        : applySnoozePickerTime(current, date),
                    );
                  }}
                />
              </Column>
              <Row horizontalArrangement="end" modifiers={[fillMaxWidth(), padding(24, 8, 24, 24)]}>
                <TextButton
                  onClick={props.onDismiss}
                  colors={{ contentColor: colors["--color-foreground"] }}
                >
                  <Text style={bodyTypography}>
                    <T>Cancel</T>
                  </Text>
                </TextButton>
                <TextButton
                  onClick={() => {
                    props.onConfirm(picked);
                    props.onDismiss();
                  }}
                  colors={{ contentColor: colors["--color-foreground"] }}
                >
                  <Text style={bodyTypography}>
                    <T>OK</T>
                  </Text>
                </TextButton>
              </Row>
            </Column>
          </Surface>
        </BasicAlertDialog>
      </Host>
    </OverlayPortal>
  );
}
