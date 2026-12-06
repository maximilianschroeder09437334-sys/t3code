import type { DateTimePicker } from "@expo/ui/jetpack-compose";
import type { ComponentProps } from "react";

import type { MobileThemeVariables } from "../../lib/mobileTheme";

/**
 * Colors for the themed Material date and clock pickers (Custom snooze, Scheduled tasks).
 * The dial face, AM/PM chip and time boxes use the grouped-card surface: the secondary and
 * card colors equal the dialog surface in the dark theme, which made them nearly invisible.
 */
export function pickerElementColors(
  colors: MobileThemeVariables,
): NonNullable<ComponentProps<typeof DateTimePicker>["elementColors"]> {
  return {
    containerColor: colors["--color-card-alt"],
    titleContentColor: colors["--color-foreground-secondary"],
    headlineContentColor: colors["--color-foreground"],
    weekdayContentColor: colors["--color-foreground-secondary"],
    subheadContentColor: colors["--color-foreground"],
    navigationContentColor: colors["--color-foreground"],
    yearContentColor: colors["--color-foreground"],
    dayContentColor: colors["--color-foreground"],
    currentYearContentColor: colors["--color-primary"],
    selectedYearContainerColor: colors["--color-primary"],
    selectedYearContentColor: colors["--color-primary-foreground"],
    selectedDayContainerColor: colors["--color-primary"],
    selectedDayContentColor: colors["--color-primary-foreground"],
    todayContentColor: colors["--color-primary"],
    todayDateBorderColor: colors["--color-primary"],
    dividerColor: colors["--color-border"],
    clockDialColor: colors["--color-grouped-card"],
    clockDialSelectedContentColor: colors["--color-primary-foreground"],
    clockDialUnselectedContentColor: colors["--color-foreground"],
    selectorColor: colors["--color-primary"],
    periodSelectorSelectedContainerColor: colors["--color-primary"],
    periodSelectorSelectedContentColor: colors["--color-primary-foreground"],
    periodSelectorUnselectedContentColor: colors["--color-foreground"],
    timeSelectorSelectedContainerColor: colors["--color-primary"],
    timeSelectorSelectedContentColor: colors["--color-primary-foreground"],
    timeSelectorUnselectedContainerColor: colors["--color-grouped-card"],
    timeSelectorUnselectedContentColor: colors["--color-foreground"],
  };
}
