import type { Matcher } from "@daypicker/react";
import { T, useGT } from "gt-react";
import { CalendarIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import {
  addMinutesToLocalDateTime,
  formatTimeOfDay,
  parseLocalDateTime,
  withLocalDate,
  withLocalTime,
} from "~/lib/dateTimeFields";
import { cn } from "~/lib/utils";
import { weekStartsOn } from "~/timestampFormat";

import { Button } from "./button";
import { Calendar } from "./calendar";
import { Label } from "./label";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";
import { TimeField } from "./time-picker";

type FieldSize = "default" | "sm" | "xs";

/** Field that opens the calendar popover. */
export function DateField(props: {
  readonly id?: string;
  readonly value: Date | null;
  readonly onChange: (date: Date) => void;
  readonly min?: Date;
  readonly max?: Date;
  readonly size?: FieldSize;
  readonly "aria-label"?: string;
  readonly className?: string;
}) {
  const gt = useGT();
  const fallbackId = useId();
  const locale = useFormattingLocale();
  const [open, setOpen] = useState(false);
  const [startMonth] = useState(() => new Date());
  const { value, min, max } = props;
  const disabled: Matcher[] = [
    ...(min === undefined ? [] : [{ before: min }]),
    ...(max === undefined ? [] : [{ after: max }]),
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={props.id ?? fallbackId}
            type="button"
            variant="outline"
            size={props.size ?? "default"}
            aria-label={props["aria-label"]}
            className={cn("w-full justify-between", props.className)}
          />
        }
      >
        <span className={cn("truncate", value === null && "text-muted-foreground")}>
          {value === null ? (
            <T context="calendar date">Date</T>
          ) : (
            value.toLocaleDateString(locale, {
              month: "short",
              day: "numeric",
              year: "numeric",
            })
          )}
        </span>
        <CalendarIcon className="size-4 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverPopup align="start" aria-label={gt`Choose date`}>
        <Calendar
          mode="single"
          selected={value ?? undefined}
          defaultMonth={value ?? min ?? startMonth}
          {...(weekStartsOn === undefined ? {} : { weekStartsOn })}
          disabled={disabled}
          onSelect={(selected) => {
            // Clicking the selected day again would clear it; a picked date stays picked.
            if (selected) props.onChange(selected);
            setOpen(false);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}

/**
 * Date field and time field side by side. The value is "YYYY-MM-DDTHH:mm" in local time (what
 * datetime-local inputs used), or "" while unset. The quick chips in the clock popover add to
 * the selected date and time and roll the date over midnight.
 */
export function DateTimeFields(props: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly min?: Date;
  readonly max?: Date;
  /** Shows "Date" and "Time" labels above the fields. */
  readonly labels?: boolean;
  readonly size?: FieldSize;
  readonly idPrefix?: string;
  readonly dateLabel?: string;
  readonly timeLabel?: string;
  readonly className?: string;
}) {
  const generatedId = useId();
  const id = props.idPrefix ?? generatedId;
  const parsed = parseLocalDateTime(props.value);
  const timeValue = parsed === null ? "" : props.value.slice(11);
  const field = (label: ReactNode, htmlFor: string, control: ReactNode) =>
    props.labels === true ? (
      <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor={htmlFor}>{label}</Label>
        {control}
      </div>
    ) : (
      <div className="min-w-0 flex-1">{control}</div>
    );
  return (
    <div
      className={cn(
        props.labels === true ? "grid grid-cols-1 gap-3 sm:grid-cols-2" : "flex items-center gap-2",
        props.className,
      )}
    >
      {field(
        <T context="calendar date">Date</T>,
        `${id}-date`,
        <DateField
          id={`${id}-date`}
          value={parsed}
          {...(props.size === undefined ? {} : { size: props.size })}
          {...(props.dateLabel === undefined ? {} : { "aria-label": props.dateLabel })}
          {...(props.min === undefined ? {} : { min: props.min })}
          {...(props.max === undefined ? {} : { max: props.max })}
          onChange={(date) => {
            const now = new Date();
            props.onChange(
              withLocalDate(
                props.value,
                date,
                formatTimeOfDay(now.getHours() * 60 + now.getMinutes()),
              ),
            );
          }}
        />,
      )}
      {field(
        <T context="time of day">Time</T>,
        `${id}-time`,
        <TimeField
          id={`${id}-time`}
          value={timeValue}
          {...(props.size === undefined ? {} : { size: props.size })}
          {...(props.timeLabel === undefined ? {} : { "aria-label": props.timeLabel })}
          onChange={(time) => props.onChange(withLocalTime(props.value, time, new Date()))}
          onQuickAdd={(delta) =>
            props.onChange(addMinutesToLocalDateTime(props.value, delta, new Date()))
          }
        />,
      )}
    </div>
  );
}
