import { describe, expect, it } from "vitest";
import {
  addDays,
  formatDate,
  formatDuration,
  formatInstant,
  formatMinutes,
  formatRange,
  formatTimes,
  localDateOf,
  rangeDays,
  todayIn,
  utcOfLocal,
} from "./time";

// T36, R2: times as in the worker's emails (worker/src/time.ts, decided 2026-11-24): a 24-hour range with the date,
// the IANA name and the UTC offset, and the elapsed duration. The cases are the worker's own (worker/src/time.test.ts).
describe("time formatting (R2)", () => {
  it("formats a same-day range with the zone and its offset", () => {
    expect(formatRange("2026-11-23T19:00:00Z", "2026-11-23T20:00:00Z", "America/New_York")).toBe(
      "Monday 23 November 2026, 14:00-15:00 America/New_York (UTC-05:00)",
    );
  });

  it("formats a zone at UTC and a zone with a half-hour offset", () => {
    expect(formatRange("2026-11-23T19:00:00Z", "2026-11-23T20:00:00Z", "Europe/London")).toBe(
      "Monday 23 November 2026, 19:00-20:00 Europe/London (UTC+00:00)",
    );
    expect(formatRange("2026-11-23T19:00:00Z", "2026-11-23T20:00:00Z", "Asia/Kolkata")).toBe(
      "Tuesday 24 November 2026, 00:30-01:30 Asia/Kolkata (UTC+05:30)",
    );
  });

  it("names both dates when the range ends on another local date", () => {
    expect(formatRange("2026-11-24T03:00:00Z", "2026-11-24T06:00:00Z", "America/New_York")).toBe(
      "Monday 23 November 2026, 22:00 - Tuesday 24 November 2026, 01:00 America/New_York (UTC-05:00)",
    );
  });

  it("R2: a 2-hour booking at 01:00 on a spring-forward night ends at 04:00 local and lasts 2 hours", () => {
    const start = "2026-03-08T06:00:00Z";
    const end = "2026-03-08T08:00:00Z";
    expect(formatRange(start, end, "America/New_York")).toBe(
      "Sunday 8 March 2026, 01:00 (UTC-05:00) - 04:00 (UTC-04:00) America/New_York",
    );
    expect(formatDuration(start, end)).toBe("2 hours");
  });

  it("R2: the offset tells apart the two 01:30s of a fall-back night", () => {
    expect(formatRange("2026-11-01T05:30:00Z", "2026-11-01T06:00:00Z", "America/New_York")).toBe(
      "Sunday 1 November 2026, 01:30 (UTC-04:00) - 01:00 (UTC-05:00) America/New_York",
    );
    expect(formatRange("2026-11-01T05:30:00Z", "2026-11-01T05:45:00Z", "America/New_York")).toBe(
      "Sunday 1 November 2026, 01:30-01:45 America/New_York (UTC-04:00)",
    );
    expect(formatRange("2026-11-01T06:30:00Z", "2026-11-01T06:45:00Z", "America/New_York")).toBe(
      "Sunday 1 November 2026, 01:30-01:45 America/New_York (UTC-05:00)",
    );
  });

  it("formats durations as elapsed hours and minutes", () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 10, 23, 9) + minutes * 60000).toISOString();
    expect(formatDuration(at(0), at(1))).toBe("1 minute");
    expect(formatDuration(at(0), at(45))).toBe("45 minutes");
    expect(formatDuration(at(0), at(60))).toBe("1 hour");
    expect(formatDuration(at(0), at(90))).toBe("1 hour 30 minutes");
    expect(formatDuration(at(0), at(121))).toBe("2 hours 1 minute");
    expect(formatDuration(at(0), at(1440))).toBe("24 hours");
    expect(formatMinutes(150)).toBe("2 hours 30 minutes");
  });
});

describe("instants (T38: time zone history)", () => {
  it("formats an instant with its zone and offset", () => {
    expect(formatInstant("2026-12-01T15:00:00.000Z", "America/New_York")).toBe(
      "Tuesday 1 December 2026, 10:00 America/New_York (UTC-05:00)",
    );
  });
});

describe("slot list helpers (T36)", () => {
  it("formats a slot's times within its date, falling back to the full range across a date or offset change", () => {
    expect(formatTimes("2026-11-23T19:00:00Z", "2026-11-23T20:00:00Z", "America/New_York")).toBe("14:00-15:00");
    expect(formatTimes("2026-11-24T03:00:00Z", "2026-11-24T06:00:00Z", "America/New_York")).toBe(
      "Monday 23 November 2026, 22:00 - Tuesday 24 November 2026, 01:00 America/New_York (UTC-05:00)",
    );
    expect(formatTimes("2026-03-08T06:00:00Z", "2026-03-08T08:00:00Z", "America/New_York")).toBe(
      "Sunday 8 March 2026, 01:00 (UTC-05:00) - 04:00 (UTC-04:00) America/New_York",
    );
  });

  it("gives an instant's local date in a zone", () => {
    expect(localDateOf("2026-11-24T03:00:00Z", "America/New_York")).toBe("2026-11-23");
    expect(localDateOf("2026-11-24T03:00:00Z", "Europe/London")).toBe("2026-11-24");
    expect(todayIn("Asia/Kolkata", new Date("2026-11-23T19:00:00Z"))).toBe("2026-11-24");
  });

  it("formats a local date", () => {
    expect(formatDate("2026-11-30")).toBe("Monday 30 November 2026");
  });

  it("adds days to a local date, across months and DST changes", () => {
    expect(addDays("2026-11-30", 6)).toBe("2026-12-06");
    expect(addDays("2026-03-07", 1)).toBe("2026-03-08");
    expect(addDays("2026-12-07", -7)).toBe("2026-11-30");
  });

  it("counts the dates in an inclusive range", () => {
    expect(rangeDays("2026-11-30", "2026-12-06")).toBe(7);
    expect(rangeDays("2026-11-30", "2026-11-30")).toBe(1);
  });
});

// T40: time off is entered as local dates and times in the business's zone (R2).
describe("local date and time to UTC (R2)", () => {
  it("converts a local time in winter and in summer", () => {
    expect(utcOfLocal("2026-12-01", "09:00", "America/New_York")).toBe("2026-12-01T14:00:00.000Z");
    expect(utcOfLocal("2027-06-01", "09:00", "America/New_York")).toBe("2027-06-01T13:00:00.000Z");
    expect(utcOfLocal("2026-12-01", "09:00", "Europe/London")).toBe("2026-12-01T09:00:00.000Z");
  });

  it("converts across a date line from UTC", () => {
    expect(utcOfLocal("2026-12-01", "23:30", "America/New_York")).toBe("2026-12-02T04:30:00.000Z");
    expect(utcOfLocal("2026-12-01", "00:15", "Asia/Tokyo")).toBe("2026-11-30T15:15:00.000Z");
  });

  it("has no answer for a time skipped by spring-forward", () => {
    expect(utcOfLocal("2027-03-14", "02:30", "America/New_York")).toBeNull();
    expect(utcOfLocal("2027-03-14", "03:00", "America/New_York")).toBe("2027-03-14T07:00:00.000Z");
    expect(utcOfLocal("2027-03-14", "01:59", "America/New_York")).toBe("2027-03-14T06:59:00.000Z");
  });

  it("takes the first occurrence of a time repeated by fall-back", () => {
    expect(utcOfLocal("2027-11-07", "01:30", "America/New_York")).toBe("2027-11-07T05:30:00.000Z");
    expect(utcOfLocal("2027-11-07", "02:00", "America/New_York")).toBe("2027-11-07T07:00:00.000Z");
  });

  it("handles a zone with a half-hour change (Lord Howe)", () => {
    expect(utcOfLocal("2027-04-04", "01:45", "Australia/Lord_Howe")).toBe("2027-04-03T14:45:00.000Z");
  });
});
