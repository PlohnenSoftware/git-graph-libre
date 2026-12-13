// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from "node:fs";
import * as path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const bundlePath = path.resolve(process.cwd(), "l10n/bundle.l10n.json");
const bundleTranslations: Record<string, string> = JSON.parse(fs.readFileSync(bundlePath, "utf8"));

const vscodeMocks = vi.hoisted(() => ({
  showInformationMessage: vi.fn(
    async (
      _message: string,
      _options: { modal: boolean },
      ..._items: string[]
    ): Promise<string | undefined> => undefined
  )
}));

vi.mock("vscode", () => ({
  l10n: {
    t: (key: string) => bundleTranslations[key] ?? key,
    uri: undefined
  },
  window: {
    showInformationMessage: (message: string, options: { modal: boolean }, ...items: string[]) =>
      vscodeMocks.showInformationMessage(message, options, ...items)
  }
}));

import {
  activeHolidayPeriod,
  createHolidayGreeting,
  gregorianEasterSunday,
  HOLIDAY_EMOJI,
  HOLIDAY_SUPPRESSED_PERIOD_KEY,
  type HolidayGreetingStorage,
  seasonalTabIconHoliday
} from "@/extension/holidayGreeting";
import type { TelemetryConsent } from "@/types";

type ShownNotification = {
  message: string;
  options: { modal: boolean };
  items: string[];
};

function localDate(year: number, month: number, day: number, hour = 12): Date {
  return new Date(year, month - 1, day, hour, 0, 0, 0);
}

function createMemoryStorage(initial?: Record<string, unknown>): HolidayGreetingStorage & {
  values: Map<string, unknown>;
  updates: Array<{ key: string; value: unknown }>;
} {
  const values = new Map<string, unknown>(Object.entries(initial ?? {}));
  const updates: Array<{ key: string; value: unknown }> = [];
  return {
    values,
    updates,
    get<T>(key: string): T | undefined {
      return values.get(key) as T | undefined;
    },
    async update(key: string, value: unknown): Promise<void> {
      updates.push({ key, value });
      values.set(key, value);
    }
  };
}

function createWindowStub(answers: Array<string | undefined>) {
  const shown: ShownNotification[] = [];
  return {
    shown,
    api: {
      showInformationMessage(message: string, options: { modal: boolean }, ...items: string[]) {
        shown.push({ message, options, items });
        return Promise.resolve(answers.shift());
      }
    }
  };
}

describe("gregorianEasterSunday", () => {
  it.each([
    [2018, 4, 1],
    [2024, 3, 31],
    [2025, 4, 20],
    [2026, 4, 5],
    [2027, 3, 28],
    [2028, 4, 16]
  ])("computes Easter Sunday for %i as %i-%i", (year, month, day) => {
    expect(gregorianEasterSunday(year)).toEqual({ month, day });
  });
});

describe("activeHolidayPeriod", () => {
  it("returns null for non-holiday dates and invalid dates", () => {
    const ordinaryDates = [
      localDate(2026, 1, 2),
      localDate(2026, 2, 13),
      localDate(2026, 2, 15),
      localDate(2026, 3, 15),
      localDate(2026, 5, 1),
      localDate(2026, 7, 4),
      localDate(2026, 8, 20),
      localDate(2026, 10, 30),
      localDate(2026, 11, 1),
      localDate(2026, 12, 12),
      localDate(2026, 12, 23),
      localDate(2026, 12, 27),
      localDate(2026, 12, 30),
      localDate(2028, 2, 29),
      new Date(Number.NaN)
    ];

    for (const date of ordinaryDates) {
      expect(activeHolidayPeriod(date)).toBeNull();
    }
  });

  it("matches Christmas Dec 24–26 with exact boundaries", () => {
    expect(activeHolidayPeriod(localDate(2026, 12, 23))).toBeNull();
    for (const day of [24, 25, 26]) {
      expect(activeHolidayPeriod(localDate(2026, 12, day))).toEqual({
        id: "christmas",
        key: "christmas:2026",
        messageKey: "holiday.christmas.message"
      });
    }
    expect(activeHolidayPeriod(localDate(2026, 12, 27))).toBeNull();
  });

  it("maps Dec 31 of year Y and Jan 1 of year Y+1 to the same New Year period key", () => {
    expect(activeHolidayPeriod(localDate(2026, 12, 30))).toBeNull();
    expect(activeHolidayPeriod(localDate(2026, 12, 31))).toEqual({
      id: "new-year",
      key: "new-year:2027",
      messageKey: "holiday.newYear.message"
    });
    expect(activeHolidayPeriod(localDate(2027, 1, 1))).toEqual({
      id: "new-year",
      key: "new-year:2027",
      messageKey: "holiday.newYear.message"
    });
    expect(activeHolidayPeriod(localDate(2027, 1, 2))).toBeNull();

    expect(activeHolidayPeriod(localDate(2027, 12, 31))?.key).toBe("new-year:2028");
    expect(activeHolidayPeriod(localDate(2028, 1, 1))?.key).toBe("new-year:2028");
  });

  it("matches Valentine's Day Feb 14 with exact boundaries (including leap years)", () => {
    expect(activeHolidayPeriod(localDate(2026, 2, 13))).toBeNull();
    expect(activeHolidayPeriod(localDate(2026, 2, 14))).toEqual({
      id: "valentines",
      key: "valentines:2026",
      messageKey: "holiday.valentines.message"
    });
    expect(activeHolidayPeriod(localDate(2026, 2, 15))).toBeNull();
    expect(activeHolidayPeriod(localDate(2028, 2, 14))?.key).toBe("valentines:2028");
  });

  it("matches Halloween Oct 31 with exact boundaries", () => {
    expect(activeHolidayPeriod(localDate(2026, 10, 30))).toBeNull();
    expect(activeHolidayPeriod(localDate(2026, 10, 31))).toEqual({
      id: "halloween",
      key: "halloween:2026",
      messageKey: "holiday.halloween.message"
    });
    expect(activeHolidayPeriod(localDate(2026, 11, 1))).toBeNull();
  });

  it.each([
    // Easter Sunday 2018-04-01: Good Friday crosses back into March
    {
      year: 2018,
      before: [3, 29],
      inside: [
        [3, 30],
        [3, 31],
        [4, 1],
        [4, 2]
      ],
      after: [4, 3]
    },
    // Easter Sunday 2024-03-31 (leap year): Easter Monday crosses into April
    {
      year: 2024,
      before: [3, 28],
      inside: [
        [3, 29],
        [3, 30],
        [3, 31],
        [4, 1]
      ],
      after: [4, 2]
    },
    // Easter Sunday 2025-04-20
    {
      year: 2025,
      before: [4, 17],
      inside: [
        [4, 18],
        [4, 19],
        [4, 20],
        [4, 21]
      ],
      after: [4, 22]
    },
    // Easter Sunday 2026-04-05
    {
      year: 2026,
      before: [4, 2],
      inside: [
        [4, 3],
        [4, 4],
        [4, 5],
        [4, 6]
      ],
      after: [4, 7]
    },
    // Easter Sunday 2027-03-28
    {
      year: 2027,
      before: [3, 25],
      inside: [
        [3, 26],
        [3, 27],
        [3, 28],
        [3, 29]
      ],
      after: [3, 30]
    },
    // Easter Sunday 2028-04-16 (leap year)
    {
      year: 2028,
      before: [4, 13],
      inside: [
        [4, 14],
        [4, 15],
        [4, 16],
        [4, 17]
      ],
      after: [4, 18]
    }
  ])("matches Good Friday through Easter Monday for $year", ({ year, before, inside, after }) => {
    expect(activeHolidayPeriod(localDate(year, before[0], before[1]))).toBeNull();
    for (const [month, day] of inside) {
      expect(activeHolidayPeriod(localDate(year, month, day))).toEqual({
        id: "easter",
        key: `easter:${year}`,
        messageKey: "holiday.easter.message"
      });
    }
    expect(activeHolidayPeriod(localDate(year, after[0], after[1]))).toBeNull();
  });

  it.each([
    [2026, 365],
    [2028, 366]
  ])("activates on exactly 11 days across all %i days of %i", (year, daysInYear) => {
    const activeKeys: string[] = [];
    let totalDays = 0;
    for (let cursor = localDate(year, 1, 1); cursor.getFullYear() === year; ) {
      totalDays += 1;
      const period = activeHolidayPeriod(cursor);
      if (period) activeKeys.push(period.key);
      cursor = new Date(year, cursor.getMonth(), cursor.getDate() + 1, 12);
    }

    expect(totalDays).toBe(daysInYear);
    expect(activeKeys).toHaveLength(11);
  });
});

describe("createHolidayGreeting", () => {
  beforeEach(() => {
    vscodeMocks.showInformationMessage.mockReset();
    vscodeMocks.showInformationMessage.mockResolvedValue(undefined);
  });

  function createHarness(options: {
    date: Date;
    consent?: TelemetryConsent;
    answers?: Array<string | undefined>;
    storage?: ReturnType<typeof createMemoryStorage>;
    telemetryEndpoint?: string;
    logger?: { log: (message: string) => void };
    onSuppressed?: () => void;
  }) {
    let currentDate = options.date;
    let currentConsent: TelemetryConsent = options.consent ?? "disabled";
    const storage = options.storage ?? createMemoryStorage();
    const window = createWindowStub(options.answers ?? [undefined]);
    const greeting = createHolidayGreeting({
      config: { telemetryConsent: () => currentConsent },
      storage,
      window: window.api,
      now: () => currentDate,
      telemetryEndpoint: options.telemetryEndpoint,
      logger: options.logger,
      onSuppressed: options.onSuppressed
    });
    return {
      greeting,
      storage,
      window,
      setDate: (next: Date) => {
        currentDate = next;
      },
      setConsent: (next: TelemetryConsent) => {
        currentConsent = next;
      }
    };
  }

  it("shows nothing on non-holiday dates", async () => {
    const { greeting, window, storage } = createHarness({ date: localDate(2026, 6, 15) });

    await greeting.maybeShow();

    expect(window.shown).toEqual([]);
    expect(storage.updates).toEqual([]);
  });

  it.each([
    {
      name: "Christmas",
      date: localDate(2026, 12, 25),
      messageKey: "holiday.christmas.message",
      emoji: "🎄"
    },
    {
      name: "New Year's",
      date: localDate(2026, 12, 31),
      messageKey: "holiday.newYear.message",
      emoji: "🎆"
    },
    {
      name: "Valentine's Day",
      date: localDate(2026, 2, 14),
      messageKey: "holiday.valentines.message",
      emoji: "💘"
    },
    {
      name: "Easter",
      date: localDate(2026, 4, 5),
      messageKey: "holiday.easter.message",
      emoji: "🥚"
    },
    {
      name: "Halloween",
      date: localDate(2026, 10, 31),
      messageKey: "holiday.halloween.message",
      emoji: "🎃"
    }
  ])(
    "shows a non-modal notification with primary dismiss and secondary Never Show Again on $name",
    async ({ date, messageKey, emoji }) => {
      const { greeting, window } = createHarness({ date, consent: "enabled" });

      await greeting.maybeShow();

      expect(window.shown).toEqual([
        {
          message: `${emoji} ${bundleTranslations[messageKey]}`,
          options: { modal: false },
          items: [
            bundleTranslations["holiday.action.dismiss"],
            bundleTranslations["holiday.action.neverShowAgain"]
          ]
        }
      ]);
    }
  );

  it("uses vscode.window.showInformationMessage when no custom window API is injected", async () => {
    const storage = createMemoryStorage();
    const greeting = createHolidayGreeting({
      config: { telemetryConsent: () => "disabled" },
      storage,
      now: () => localDate(2026, 12, 25)
    });

    await greeting.maybeShow();

    expect(vscodeMocks.showInformationMessage).toHaveBeenCalledWith(
      `🎄 ${bundleTranslations["holiday.christmas.message"]}`,
      { modal: false },
      bundleTranslations["holiday.action.dismiss"],
      bundleTranslations["holiday.action.neverShowAgain"]
    );
  });

  it("suppresses the rest of the current holiday period when Never Show Again is clicked, then shows again on the next holiday period", async () => {
    const storage = createMemoryStorage();

    // Dec 24: user clicks "Never Show Again"
    const dec24 = createHarness({
      date: localDate(2026, 12, 24),
      storage,
      answers: [bundleTranslations["holiday.action.neverShowAgain"]]
    });
    await dec24.greeting.maybeShow();
    expect(dec24.window.shown).toHaveLength(1);
    expect(storage.get<string>(HOLIDAY_SUPPRESSED_PERIOD_KEY)).toBe("christmas:2026");

    // Dec 25 & Dec 26 in fresh sessions: still suppressed for christmas:2026
    const dec25 = createHarness({ date: localDate(2026, 12, 25), storage });
    await dec25.greeting.maybeShow();
    expect(dec25.window.shown).toEqual([]);

    const dec26 = createHarness({ date: localDate(2026, 12, 26), storage });
    await dec26.greeting.maybeShow();
    expect(dec26.window.shown).toEqual([]);

    // Dec 31 (next holiday period, new-year:2027): shows again automatically
    const dec31 = createHarness({
      date: localDate(2026, 12, 31),
      storage,
      answers: [bundleTranslations["holiday.action.neverShowAgain"]]
    });
    await dec31.greeting.maybeShow();
    expect(dec31.window.shown).toHaveLength(1);
    expect(storage.get<string>(HOLIDAY_SUPPRESSED_PERIOD_KEY)).toBe("new-year:2027");

    // Jan 1, 2027 in a fresh session: suppressed because Dec 31 & Jan 1 share new-year:2027
    const jan1 = createHarness({ date: localDate(2027, 1, 1), storage });
    await jan1.greeting.maybeShow();
    expect(jan1.window.shown).toEqual([]);

    // Christmas 2027: shows again automatically
    const nextChristmas = createHarness({ date: localDate(2027, 12, 24), storage });
    await nextChristmas.greeting.maybeShow();
    expect(nextChristmas.window.shown).toHaveLength(1);
  });

  it("calls onSuppressed only when Never Show Again is clicked", async () => {
    const onSuppressed = vi.fn();
    const dismissed = createHarness({
      date: localDate(2026, 12, 25),
      answers: [bundleTranslations["holiday.action.dismiss"]],
      onSuppressed
    });
    await dismissed.greeting.maybeShow();
    expect(onSuppressed).not.toHaveBeenCalled();

    const suppressed = createHarness({
      date: localDate(2026, 12, 25),
      answers: [bundleTranslations["holiday.action.neverShowAgain"]],
      onSuppressed
    });
    await suppressed.greeting.maybeShow();
    expect(onSuppressed).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["closing the toast", undefined],
    ["clicking the positive dismiss button", bundleTranslations["holiday.action.dismiss"]]
  ])(
    "does not persist suppression when %s, yet does not spam again in the same session",
    async (_label, answer) => {
      const storage = createMemoryStorage();
      const firstSession = createHarness({
        date: localDate(2026, 12, 24),
        storage,
        answers: [answer, answer]
      });

      await firstSession.greeting.maybeShow();
      await firstSession.greeting.maybeShow();

      expect(firstSession.window.shown).toHaveLength(1);
      expect(storage.updates).toEqual([]);
      expect(storage.get<string>(HOLIDAY_SUPPRESSED_PERIOD_KEY)).toBeUndefined();

      // A subsequent session still shows because the user did not suppress the period
      const nextSession = createHarness({ date: localDate(2026, 12, 25), storage });
      await nextSession.greeting.maybeShow();
      expect(nextSession.window.shown).toHaveLength(1);
    }
  );

  it("shows at most once when triggered concurrently in the same tick", async () => {
    const { greeting, window } = createHarness({
      date: localDate(2026, 12, 25),
      answers: [undefined, undefined]
    });

    await Promise.all([greeting.maybeShow(), greeting.maybeShow()]);

    expect(window.shown).toHaveLength(1);
  });

  it("does not deadlock future holiday periods when an earlier info toast promise never resolves", async () => {
    let currentDate = localDate(2026, 12, 25);
    const shown: string[] = [];
    const storage = createMemoryStorage();
    const greeting = createHolidayGreeting({
      config: { telemetryConsent: () => "disabled" },
      storage,
      now: () => currentDate,
      window: {
        showInformationMessage(message: string) {
          shown.push(message);
          // Simulates VS Code's 10s PURGE_TIMEOUT[Info] dropping the toast
          // without ever resolving the promise.
          return new Promise<string | undefined>(() => {});
        }
      }
    });

    void greeting.maybeShow();
    void greeting.maybeShow();
    await Promise.resolve();
    expect(shown).toEqual([`🎄 ${bundleTranslations["holiday.christmas.message"]}`]);

    // Window stays open into New Year's: the unresolved Christmas promise must
    // not latch and block the next holiday period.
    currentDate = localDate(2026, 12, 31);
    void greeting.maybeShow();
    await Promise.resolve();
    expect(shown).toEqual([
      `🎄 ${bundleTranslations["holiday.christmas.message"]}`,
      `🎆 ${bundleTranslations["holiday.newYear.message"]}`
    ]);
  });

  it("skips showing while telemetry consent is pending, then shows once consent is answered", async () => {
    const { greeting, window, setConsent } = createHarness({
      date: localDate(2026, 12, 25),
      consent: "unset",
      telemetryEndpoint: "https://example.invalid/v1/events"
    });

    await greeting.maybeShow();
    expect(window.shown).toEqual([]);

    setConsent("disabled");
    await greeting.maybeShow();
    expect(window.shown).toHaveLength(1);
  });

  it("shows even when consent is unset if telemetry is compiled off (empty endpoint)", async () => {
    const { greeting, window } = createHarness({
      date: localDate(2026, 12, 25),
      consent: "unset",
      telemetryEndpoint: ""
    });

    await greeting.maybeShow();

    expect(window.shown).toHaveLength(1);
  });

  it("catches storage read, storage write, and notification errors without throwing", async () => {
    const logged: string[] = [];
    const logger = { log: (message: string) => logged.push(message) };

    const brokenRead = createHolidayGreeting({
      config: { telemetryConsent: () => "disabled" },
      storage: {
        get: () => {
          throw new Error("storage read failed");
        },
        update: async () => {}
      },
      now: () => localDate(2026, 12, 25),
      logger
    });
    await expect(brokenRead.maybeShow()).resolves.toBeUndefined();

    const brokenWindow = createHolidayGreeting({
      config: { telemetryConsent: () => "disabled" },
      storage: createMemoryStorage(),
      window: {
        showInformationMessage: () => Promise.reject(new Error("window unavailable"))
      },
      now: () => localDate(2026, 12, 25),
      logger
    });
    await expect(brokenWindow.maybeShow()).resolves.toBeUndefined();

    const brokenWrite = createHolidayGreeting({
      config: { telemetryConsent: () => "disabled" },
      storage: {
        get: () => undefined,
        update: () => Promise.reject(new Error("storage write failed"))
      },
      window: createWindowStub([bundleTranslations["holiday.action.neverShowAgain"]]).api,
      now: () => localDate(2026, 12, 25),
      logger
    });
    await expect(brokenWrite.maybeShow()).resolves.toBeUndefined();

    expect(logged.join("\n")).toContain("storage read failed");
    expect(logged.join("\n")).toContain("window unavailable");
    expect(logged.join("\n")).toContain("storage write failed");
  });
});

describe("seasonalTabIconHoliday", () => {
  it("returns the active holiday during its window", () => {
    const storage = createMemoryStorage();
    expect(seasonalTabIconHoliday(storage, localDate(2026, 12, 25))).toBe("christmas");
    expect(seasonalTabIconHoliday(storage, localDate(2026, 12, 31))).toBe("new-year");
    expect(seasonalTabIconHoliday(storage, localDate(2026, 2, 14))).toBe("valentines");
    expect(seasonalTabIconHoliday(storage, localDate(2026, 4, 5))).toBe("easter");
    expect(seasonalTabIconHoliday(storage, localDate(2026, 10, 31))).toBe("halloween");
  });

  it("returns null on non-holiday dates", () => {
    const storage = createMemoryStorage();
    expect(seasonalTabIconHoliday(storage, localDate(2026, 6, 15))).toBeNull();
    expect(seasonalTabIconHoliday(storage, new Date(Number.NaN))).toBeNull();
  });

  it("returns null for a suppressed period but not for other holidays", async () => {
    const storage = createMemoryStorage();
    await storage.update(HOLIDAY_SUPPRESSED_PERIOD_KEY, "christmas:2026");
    expect(seasonalTabIconHoliday(storage, localDate(2026, 12, 25))).toBeNull();
    expect(seasonalTabIconHoliday(storage, localDate(2026, 12, 31))).toBe("new-year");
    expect(seasonalTabIconHoliday(storage, localDate(2027, 12, 25))).toBe("christmas");
  });

  it("has one distinct emoji per holiday", () => {
    const emojis = Object.values(HOLIDAY_EMOJI);
    expect(emojis).toHaveLength(5);
    expect(new Set(emojis).size).toBe(5);
    for (const emoji of emojis) expect(emoji.length).toBeGreaterThan(0);
  });
});
