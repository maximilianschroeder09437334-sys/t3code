import { ClockIcon } from "lucide-react";
import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";

import {
  QUICK_ADD_CHIPS,
  addMinutesToTimeOfDay,
  currentMinutesOfDay,
  dialValueFromAngle,
  formatTimeOfDay,
  fromClockTime,
  parseTimeOfDay,
  toClockTime,
  type ClockStep,
  type ClockTime,
} from "~/lib/dateTimeFields";
import { cn } from "~/lib/utils";

import { Button } from "./button";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";
import { Toggle } from "./toggle";
import { useGT, useMessages } from "gt-react";

const UNSET_CLOCK: ClockTime = { hour12: 12, minute: 0, pm: false };
const HOUR_LABELS = Array.from({ length: 12 }, (_, index) => (index === 0 ? 12 : index));
const MINUTE_LABELS = Array.from({ length: 12 }, (_, index) => index * 5);
const DIAL_RADIUS_PERCENT = 37;

const pad2 = (value: number) => String(value).padStart(2, "0");

function dialPosition(angleDegrees: number) {
  const radians = (angleDegrees * Math.PI) / 180;
  return {
    left: `${50 + DIAL_RADIUS_PERCENT * Math.sin(radians)}%`,
    top: `${50 - DIAL_RADIUS_PERCENT * Math.cos(radians)}%`,
  };
}

function ClockDial(props: {
  readonly clock: ClockTime;
  readonly isSet: boolean;
  readonly step: ClockStep;
  readonly onChange: (clock: ClockTime) => void;
  readonly onPicked: () => void;
}) {
  const gt = useGT();
  const { clock, step } = props;
  const [dragging, setDragging] = useState(false);
  const current = step === "hour" ? clock.hour12 : clock.minute;
  const angle = step === "hour" ? (clock.hour12 % 12) * 30 : clock.minute * 6;
  const setValue = (value: number) =>
    props.onChange(step === "hour" ? { ...clock, hour12: value } : { ...clock, minute: value });
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left - box.width / 2;
    const y = event.clientY - box.top - box.height / 2;
    setValue(dialValueFromAngle((Math.atan2(x, -y) * 180) / Math.PI, step));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const direction =
      event.key === "ArrowUp" || event.key === "ArrowRight"
        ? 1
        : event.key === "ArrowDown" || event.key === "ArrowLeft"
          ? -1
          : 0;
    if (direction === 0) return;
    event.preventDefault();
    const amount = step === "minute" && event.shiftKey ? 5 : 1;
    setValue(
      step === "hour"
        ? ((((clock.hour12 - 1 + direction * amount) % 12) + 12) % 12) + 1
        : (((clock.minute + direction * amount) % 60) + 60) % 60,
    );
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={step === "hour" ? gt`Hour` : gt`Minute`}
      aria-valuemin={step === "hour" ? 1 : 0}
      aria-valuemax={step === "hour" ? 12 : 59}
      aria-valuenow={current}
      aria-valuetext={`${clock.hour12}:${pad2(clock.minute)} ${clock.pm ? "PM" : "AM"}`}
      data-slot="time-picker-dial"
      className="relative mx-auto aspect-square w-[calc(var(--cell-size)*6)] cursor-pointer touch-none select-none rounded-full bg-input/40 outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
        pick(event);
      }}
      onPointerMove={(event) => {
        if (dragging) pick(event);
      }}
      onPointerUp={(event) => {
        if (!dragging) return;
        setDragging(false);
        pick(event);
        props.onPicked();
      }}
      onPointerCancel={() => setDragging(false)}
    >
      {(step === "hour" ? HOUR_LABELS : MINUTE_LABELS).map((label, index) => (
        <span
          key={label}
          className="pointer-events-none absolute grid size-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full text-base text-foreground tabular-nums sm:text-sm"
          style={dialPosition(index * 30)}
        >
          {step === "hour" ? label : pad2(label)}
        </span>
      ))}
      {props.isSet ? (
        <>
          <span
            className="pointer-events-none absolute left-1/2 -ml-px w-0.5 origin-bottom bg-primary"
            style={{
              bottom: "50%",
              height: `${DIAL_RADIUS_PERCENT}%`,
              transform: `rotate(${angle}deg)`,
            }}
          />
          <span className="pointer-events-none absolute top-1/2 left-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary" />
          <span
            className="pointer-events-none absolute grid size-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-primary font-medium text-base text-primary-foreground tabular-nums sm:text-sm"
            style={dialPosition(angle)}
          >
            {step === "hour" ? current : pad2(current)}
          </span>
        </>
      ) : null}
    </div>
  );
}

function ReadoutInput(props: {
  readonly label: string;
  readonly value: string;
  readonly active: boolean;
  readonly min: number;
  readonly max: number;
  readonly onActivate: () => void;
  readonly onCommit: (value: number, complete: boolean) => void;
  readonly onStep: (direction: 1 | -1) => void;
}) {
  // Typing stays local until it is a valid number, so a half-typed "1" never jumps the dial.
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      inputMode="numeric"
      autoComplete="off"
      aria-label={props.label}
      data-on={props.active ? "" : undefined}
      className={cn(
        "h-12 w-14 rounded-lg bg-input/40 text-center font-medium text-3xl tabular-nums outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50",
        props.active && "bg-primary text-primary-foreground hover:bg-primary",
      )}
      value={draft ?? props.value}
      onFocus={(event) => {
        event.currentTarget.select();
        props.onActivate();
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(event) => {
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          setDraft(null);
          props.onStep(event.key === "ArrowUp" ? 1 : -1);
        }
      }}
      onChange={(event) => {
        const digits = event.target.value.replace(/\D/g, "").slice(-2);
        setDraft(digits);
        if (digits === "") return;
        const number = Number(digits);
        if (number >= props.min && number <= props.max) {
          props.onCommit(number, digits.length === 2);
        }
      }}
    />
  );
}

/**
 * Clock-face time picker: tap an hour, the dial switches to minutes; AM/PM sits next to the
 * HH:MM readout. Values are "HH:mm" (24 h) strings, the same format the forms store.
 */
export function TimePicker(props: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Called by the quick chips; the default adds to the time and wraps at midnight. */
  readonly onQuickAdd?: (deltaMinutes: number) => void;
  readonly className?: string;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const minutes = parseTimeOfDay(props.value);
  const isSet = minutes !== null;
  const clock = minutes === null ? UNSET_CLOCK : toClockTime(minutes);
  const [step, setStep] = useState<ClockStep>("hour");
  const emit = (next: ClockTime) => props.onChange(formatTimeOfDay(fromClockTime(next)));
  const quickAdd =
    props.onQuickAdd ??
    ((delta: number) => {
      const base = minutes ?? currentMinutesOfDay();
      props.onChange(formatTimeOfDay(addMinutesToTimeOfDay(base, delta).minutes));
    });
  return (
    <div
      data-slot="time-picker"
      className={cn(
        "w-[calc(var(--cell-size)*7)] [--cell-size:--spacing(10)] sm:[--cell-size:--spacing(9)]",
        props.className,
      )}
    >
      <div className="flex items-center justify-center gap-1 pb-3">
        <ReadoutInput
          label={gt`Hour`}
          value={isSet ? pad2(clock.hour12) : "--"}
          active={step === "hour"}
          min={1}
          max={12}
          onActivate={() => setStep("hour")}
          onCommit={(hour12, complete) => {
            emit({ ...clock, hour12 });
            if (complete) setStep("minute");
          }}
          onStep={(direction) =>
            emit({ ...clock, hour12: ((clock.hour12 - 1 + direction + 12) % 12) + 1 })
          }
        />
        <span className="font-medium text-3xl text-muted-foreground leading-none">:</span>
        <ReadoutInput
          label={gt`Minute`}
          value={isSet ? pad2(clock.minute) : "--"}
          active={step === "minute"}
          min={0}
          max={59}
          onActivate={() => setStep("minute")}
          onCommit={(minute) => emit({ ...clock, minute })}
          onStep={(direction) => emit({ ...clock, minute: (clock.minute + direction + 60) % 60 })}
        />
        <div
          role="group"
          aria-label={gt`AM or PM`}
          className="ms-1.5 flex flex-col gap-0.5 rounded-lg bg-input/40 p-0.5"
        >
          {([false, true] as const).map((pm) => (
            <Toggle
              key={String(pm)}
              variant="segmented"
              size="segmented"
              className="h-6 px-3"
              pressed={isSet && clock.pm === pm}
              onPressedChange={() => emit({ ...clock, pm })}
            >
              {pm ? "PM" : "AM"}
            </Toggle>
          ))}
        </div>
      </div>
      <ClockDial
        clock={clock}
        isSet={isSet}
        step={step}
        onChange={emit}
        onPicked={() => setStep("minute")}
      />
      <div className="flex justify-center gap-1.5 pt-3" data-slot="time-picker-chips">
        {QUICK_ADD_CHIPS.map((chip) => (
          <Button
            key={chip.minutes}
            type="button"
            size="xs"
            variant="outline"
            onClick={() => quickAdd(chip.minutes)}
          >
            {resolveMessage(chip.label)}
          </Button>
        ))}
      </div>
    </div>
  );
}

export function formatTimeFieldLabel(value: string): string | null {
  const minutes = parseTimeOfDay(value);
  if (minutes === null) return null;
  return new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60).toLocaleTimeString(
    undefined,
    { hour: "numeric", minute: "2-digit" },
  );
}

/** Field that opens the clock popover: same trigger style as the date field next to it. */
export function TimeField(props: {
  readonly id?: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onQuickAdd?: (deltaMinutes: number) => void;
  readonly "aria-label"?: string;
  readonly "aria-describedby"?: string;
  readonly size?: "default" | "sm" | "xs";
  readonly className?: string;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const fallbackId = useId();
  const [open, setOpen] = useState(false);
  const label = formatTimeFieldLabel(props.value);
  const minutes = parseTimeOfDay(props.value);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const delta = (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 60 : 1);
    if (props.onQuickAdd) {
      props.onQuickAdd(delta);
      return;
    }
    const base = minutes ?? currentMinutesOfDay();
    props.onChange(formatTimeOfDay(addMinutesToTimeOfDay(base, delta).minutes));
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={props.id ?? fallbackId}
            type="button"
            variant="outline"
            size={props.size ?? "default"}
            disabled={props.disabled}
            aria-label={props["aria-label"]}
            aria-describedby={props["aria-describedby"]}
            className={cn("w-full justify-between", props.className)}
            onKeyDown={onKeyDown}
          />
        }
      >
        <span className={cn("truncate tabular-nums", label === null && "text-muted-foreground")}>
          {label ?? gt`Time`}
        </span>
        <ClockIcon className="size-4 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverPopup align="start" aria-label={gt`Choose time`}>
        <TimePicker
          value={props.value}
          onChange={props.onChange}
          {...(props.onQuickAdd === undefined ? {} : { onQuickAdd: props.onQuickAdd })}
        />
      </PopoverPopup>
    </Popover>
  );
}
