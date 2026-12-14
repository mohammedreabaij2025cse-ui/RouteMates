import assert from "node:assert/strict";
import test from "node:test";
import {
  dateTimeLocalToISOString,
  formatDateTimeInLocalTimezone,
  time12HourTo24Hour,
} from "./date-time.ts";

test("converts 12-hour times at AM/PM boundaries", () => {
  assert.equal(time12HourTo24Hour("12", "00", "AM"), "00:00");
  assert.equal(time12HourTo24Hour("5", "30", "PM"), "17:30");
  assert.equal(time12HourTo24Hour("12", "59", "PM"), "12:59");
});

test("rejects invalid 12-hour input", () => {
  assert.equal(time12HourTo24Hour("0", "00", "AM"), null);
  assert.equal(time12HourTo24Hour("13", "00", "PM"), null);
  assert.equal(time12HourTo24Hour("5", "60", "PM"), null);
  assert.equal(time12HourTo24Hour("5", "30", "evening"), null);
});

test("converts an explicitly selected local pickup date and time to UTC", () => {
  const localDateTime = new Date(2026, 11, 10, 17, 30);

  assert.equal(
    dateTimeLocalToISOString("2026-12-10T17:30"),
    localDateTime.toISOString()
  );
});

test("rejects invalid or incomplete local pickup date and times", () => {
  assert.equal(dateTimeLocalToISOString(""), null);
  assert.equal(dateTimeLocalToISOString("2026-02-30T17:30"), null);
  assert.equal(dateTimeLocalToISOString("2026-12-10T25:30"), null);
});

test("formats local departure times with an uppercase AM/PM marker", () => {
  const formatted = formatDateTimeInLocalTimezone("2026-12-09T17:30:00.000Z");
  const time = formatted.match(/(\d{1,2}):([0-5]\d)\s*(AM|PM)$/);

  assert.ok(time);
  assert.ok(Number(time[1]) >= 1 && Number(time[1]) <= 12);
});
