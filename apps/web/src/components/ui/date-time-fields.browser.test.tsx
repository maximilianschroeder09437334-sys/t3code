import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { render } from "../../../test/render";
import { DateTimeFields } from "./date-time-fields";
import { TimeField } from "./time-picker";

function DateTimeHarness(props: { readonly initial: string }) {
  const [value, setValue] = useState(props.initial);
  return (
    <>
      <DateTimeFields value={value} onChange={setValue} timeLabel="Pick time" />
      <output data-testid="value">{value}</output>
    </>
  );
}

function TimeHarness(props: { readonly initial: string }) {
  const [value, setValue] = useState(props.initial);
  return (
    <>
      <TimeField value={value} onChange={setValue} aria-label="Pick time" />
      <output data-testid="value">{value}</output>
    </>
  );
}

const openClock = () => page.getByRole("button", { name: "Pick time" }).click();
const chip = (label: string) => page.getByRole("button", { name: label, exact: true });

describe("clock face time picker", () => {
  it.each([
    { timestampFormat: "12-hour", label: "7:15 PM" },
    { timestampFormat: "24-hour", label: "19:15" },
  ] as const)(
    "uses the $timestampFormat preference on the time field",
    async ({ timestampFormat, label }) => {
      const previous = getClientSettings();
      __setClientSettingsForTests({ ...previous, timestampFormat });
      try {
        await using screen = await render(<TimeHarness initial="19:15" />);
        await expect
          .element(screen.getByRole("button", { name: "Pick time" }))
          .toHaveTextContent(label);
      } finally {
        __setClientSettingsForTests(previous);
      }
    },
  );

  it("offers exactly three quick chips under the dial", async () => {
    await using _screen = await render(<TimeHarness initial="09:00" />);
    await openClock();
    await expect.element(chip("+15 min")).toBeVisible();
    await expect.element(chip("+1 h")).toBeVisible();
    await expect.element(chip("+8 h")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Done" })).not.toBeInTheDocument();
  });

  it("adds to the selected time each press and wraps past midnight", async () => {
    await using _screen = await render(<TimeHarness initial="21:30" />);
    await openClock();
    await chip("+1 h").click();
    await chip("+1 h").click();
    await expect.element(page.getByTestId("value")).toHaveTextContent("23:30");
    await chip("+1 h").click();
    await expect.element(page.getByTestId("value")).toHaveTextContent("00:30");
  });

  it("types the hour, flips AM/PM and closes on Escape", async () => {
    await using _screen = await render(<TimeHarness initial="09:15" />);
    await openClock();
    const hour = page.getByRole("textbox", { name: "Hour" });
    await hour.fill("7");
    await expect.element(page.getByTestId("value")).toHaveTextContent("07:15");
    await page.getByRole("button", { name: "PM" }).click();
    await expect.element(page.getByTestId("value")).toHaveTextContent("19:15");
    await userEvent.keyboard("{Escape}");
    await expect.element(chip("+1 h")).not.toBeInTheDocument();
  });

  it("steps the field with the arrow keys", async () => {
    await using _screen = await render(<TimeHarness initial="09:15" />);
    page.getByRole("button", { name: "Pick time" }).element().focus();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(page.getByTestId("value")).toHaveTextContent("09:16");
  });
});

describe("date and time fields", () => {
  it("keeps date and time as separate fields", async () => {
    await using _screen = await render(<DateTimeHarness initial="2026-12-06T18:06" />);
    await expect.element(page.getByRole("button", { name: "Pick time" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /2026/ })).toBeVisible();
    await openClock();
    await expect.element(chip("+8 h")).toBeVisible();
    await expect.element(page.getByRole("grid")).not.toBeInTheDocument();
  });

  it("steps the selected date with the keyboard across midnight in both directions", async () => {
    await using _screen = await render(<DateTimeHarness initial="2026-12-31T23:59" />);
    page.getByRole("button", { name: "Pick time" }).element().focus();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(page.getByTestId("value")).toHaveTextContent("2027-01-01T00:00");
    await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
    await expect.element(page.getByTestId("value")).toHaveTextContent("2026-12-31T23:00");
  });

  it("moves chips from the selected date and rolls it over midnight", async () => {
    await using _screen = await render(<DateTimeHarness initial="2026-12-31T20:00" />);
    await openClock();
    await chip("+8 h").click();
    await expect.element(page.getByTestId("value")).toHaveTextContent("2027-01-01T04:00");
    await chip("+15 min").click();
    await expect.element(page.getByTestId("value")).toHaveTextContent("2027-01-01T04:15");
  });
});
