// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Non-invasive holiday greetings.
 *
 * During a few well-known holiday periods each year, shows a gentle, non-modal
 * reminder to take a break from coding and spend time with family and friends.
 * Outside those windows (354–355 days of the year) this module does nothing.
 *
 * **Session guard without a `finally` latch:** VS Code treats Info
 * notifications with buttons as non-sticky (`PURGE_TIMEOUT[Info]` = 10s), so
 * the toast can disappear without resolving `showInformationMessage`'s promise
 * (see `src/telemetry/consentPrompt.ts`). We therefore record the shown period
 * key *before* awaiting `showInformationMessage` and never depend on a
 * `finally` block to clear state. Each window shows the greeting at most once
 * per holiday period, and an unresolved purged toast never blocks a future
 * holiday period in a long-lived session.
 *
 * **Per-period suppression ("Never Show Again"):** Clicking "Never Show Again"
 * persists the active period key (for example `"christmas:2026"` or
 * `"new-year:2027"`) in `context.globalState`. Because the stored key matches
 * only that specific holiday occurrence, suppression lasts until the end of
 * that holiday period and resets automatically when the next holiday arrives.
 */

import * as vscode from "vscode";

import type { Config } from "@/config";
import * as l10n from "@/l10n";
import { TELEMETRY_ENDPOINT } from "@/telemetry/endpoint";
import type { TelemetryConsent } from "@/types";

/** Global state key storing the period key the user chose not to see again. */
export const HOLIDAY_SUPPRESSED_PERIOD_KEY = "holidayGreeting.suppressedPeriod";

const GREETING_MODAL = false;
const MS_PER_DAY = 86_400_000;

export type HolidayId = "christmas" | "new-year" | "valentines" | "easter" | "halloween";

/**
 * One festive emoji per holiday, prefixed to the greeting message. Kept in
 * code rather than in the localized strings so every locale gets the same
 * glyph and a translation can never drop or mangle it. Plain emoji is also
 * the only artwork a native VS Code notification can render — the matching
 * seasonal tab icons under `resources/holidays/` carry the drawn version.
 */
export const HOLIDAY_EMOJI: Readonly<Record<HolidayId, string>> = {
  christmas: "🎄",
  "new-year": "🎆",
  valentines: "💘",
  easter: "🥚",
  halloween: "🎃"
};

export type HolidayMessageKey =
  | "holiday.christmas.message"
  | "holiday.newYear.message"
  | "holiday.valentines.message"
  | "holiday.easter.message"
  | "holiday.halloween.message";

export type HolidayPeriod = {
  /** Which holiday this period belongs to. */
  id: HolidayId;
  /**
   * Stable identifier for this specific occurrence of the holiday
   * (e.g. `"christmas:2026"`, `"new-year:2027"`).
   */
  key: string;
  /** Localization bundle key for the greeting message. */
  messageKey: HolidayMessageKey;
};

export type HolidayGreetingStorage = {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
};

export type HolidayGreetingWindowApi = {
  showInformationMessage(
    message: string,
    options: { modal: boolean },
    ...items: string[]
  ): Thenable<string | undefined>;
};

export type HolidayGreetingDeps = {
  config: Pick<Config, "telemetryConsent">;
  storage: HolidayGreetingStorage;
  window?: HolidayGreetingWindowApi;
  /** Local clock source; defaults to `() => new Date()`. */
  now?: () => Date;
  /**
   * Telemetry ingest endpoint used to mirror `isConsentPending`. Defaults to
   * `TELEMETRY_ENDPOINT`; pass `""` when testing telemetry-off builds.
   */
  telemetryEndpoint?: string;
  logger?: { log: (message: string) => void };
  /**
   * Called after the user suppresses the current holiday period with
   * "Never Show Again", so the caller can drop the matching seasonal
   * decoration (the tab icon) for tabs opened afterwards.
   */
  onSuppressed?: () => void;
};

export type HolidayGreeting = {
  /**
   * Shows the active holiday greeting at most once per session unless
   * telemetry consent is pending or the user suppressed the current holiday
   * period. Never throws so callers can fire-and-forget with `void`.
   */
  maybeShow: () => Promise<void>;
};

/**
 * Computes Gregorian Easter Sunday using the Anonymous / Meeus / Jones /
 * Butcher algorithm. Returns a 1-based month (`3` = March, `4` = April) and
 * 1-based day of month.
 */
export function gregorianEasterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

function utcDayNumber(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

function isWithinEasterWindow(year: number, month: number, day: number): boolean {
  if (month !== 3 && month !== 4) return false;
  const easter = gregorianEasterSunday(year);
  const offsetFromEaster =
    utcDayNumber(year, month, day) - utcDayNumber(year, easter.month, easter.day);
  return offsetFromEaster >= -2 && offsetFromEaster <= 1;
}

function holidayPeriod(id: HolidayId, year: number, messageKey: HolidayMessageKey): HolidayPeriod {
  return { id, key: `${id}:${year}`, messageKey };
}

/**
 * Returns the active holiday period for the local wall-clock date of `date`,
 * or `null` on all non-holiday days.
 *
 * Supported holiday windows:
 * - Christmas / Winter Holidays (`christmas`): Dec 24–26 -> `christmas:<year>`
 * - New Year's (`new-year`): Dec 31–Jan 1 -> `new-year:<newYear>` (Dec 31 of
 *   year Y and Jan 1 of year Y+1 share `new-year:<Y+1>`)
 * - Valentine's Day (`valentines`): Feb 14 -> `valentines:<year>`
 * - Easter (`easter`): Good Friday through Easter Monday -> `easter:<year>`
 * - Halloween (`halloween`): Oct 31 -> `halloween:<year>`
 */
export function activeHolidayPeriod(date: Date = new Date()): HolidayPeriod | null {
  if (Number.isNaN(date.getTime())) return null;

  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();

  if (month === 12 && day >= 24 && day <= 26) {
    return holidayPeriod("christmas", year, "holiday.christmas.message");
  }
  if (month === 12 && day === 31) {
    return holidayPeriod("new-year", year + 1, "holiday.newYear.message");
  }
  if (month === 1 && day === 1) {
    return holidayPeriod("new-year", year, "holiday.newYear.message");
  }
  if (month === 2 && day === 14) {
    return holidayPeriod("valentines", year, "holiday.valentines.message");
  }
  if (month === 10 && day === 31) {
    return holidayPeriod("halloween", year, "holiday.halloween.message");
  }
  if (isWithinEasterWindow(year, month, day)) {
    return holidayPeriod("easter", year, "holiday.easter.message");
  }
  return null;
}

/**
 * The holiday whose seasonal tab icon tabs should carry right now: the
 * active period's holiday, or `null` outside the holiday windows and for a
 * period the user suppressed with "Never Show Again" — opting out of the
 * greeting opts out of the festive tab icon too. Unlike the greeting this
 * ignores telemetry consent: the icon is passive decoration, not a second
 * notification competing with the consent question.
 */
export function seasonalTabIconHoliday(
  storage: Pick<HolidayGreetingStorage, "get">,
  date: Date = new Date()
): HolidayId | null {
  const period = activeHolidayPeriod(date);
  if (!period) return null;
  if (storage.get<string>(HOLIDAY_SUPPRESSED_PERIOD_KEY) === period.key) return null;
  return period.id;
}

function isTelemetryConsentPending(consent: TelemetryConsent, endpoint: string): boolean {
  // Mirrors `isConsentPending()` in `src/telemetry/consentPrompt.ts` using
  // `TELEMETRY_ENDPOINT` directly so unrelated activation tests that stub
  // `consentPrompt` with only `createConsentPrompt` keep working unchanged.
  return endpoint !== "" && consent === "unset";
}

export function createHolidayGreeting(deps: HolidayGreetingDeps): HolidayGreeting {
  const windowApi: HolidayGreetingWindowApi = deps.window ?? vscode.window;
  const now = deps.now ?? (() => new Date());
  const telemetryEndpoint = deps.telemetryEndpoint ?? TELEMETRY_ENDPOINT;
  let shownPeriodKey: string | null = null;

  return {
    async maybeShow() {
      try {
        const period = activeHolidayPeriod(now());
        if (!period) return;
        if (shownPeriodKey === period.key) return;
        if (isTelemetryConsentPending(deps.config.telemetryConsent(), telemetryEndpoint)) return;
        if (deps.storage.get<string>(HOLIDAY_SUPPRESSED_PERIOD_KEY) === period.key) return;

        // Mark this period as shown before awaiting the notification so a
        // purged toast (which never resolves the promise) neither deadlocks
        // future periods nor allows duplicate greetings in the same session.
        shownPeriodKey = period.key;

        const dismissAction = l10n.t("holiday.action.dismiss");
        const neverShowAgainAction = l10n.t("holiday.action.neverShowAgain");

        // Dismiss is passed first so it gets VS Code's primary accent while
        // "Never Show Again" renders as the secondary action.
        const choice = await windowApi.showInformationMessage(
          `${HOLIDAY_EMOJI[period.id]} ${l10n.t(period.messageKey)}`,
          { modal: GREETING_MODAL },
          dismissAction,
          neverShowAgainAction
        );

        if (choice === neverShowAgainAction) {
          await deps.storage.update(HOLIDAY_SUPPRESSED_PERIOD_KEY, period.key);
          deps.onSuppressed?.();
        }
      } catch (error: unknown) {
        deps.logger?.log(`[holiday] greeting failed: ${String(error)}`);
      }
    }
  };
}
