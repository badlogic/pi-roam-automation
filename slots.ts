// When a schedule runs: its interval as the agents write it ("90m", "13h", "1d") and back, and the next slot after a
// time. A schedule's slots are its next run's time plus whole intervals: a run late by several intervals (Pi was down,
// the schedule waited behind a busy one) runs once, and the next one is the first slot after it. Pure: every facet and
// the tests import it.

/** The shortest interval, in minutes: a schedule wakes a model at most four times an hour. */
export const EVERY_MIN = 15;

/** The longest interval, in minutes: a year. */
export const EVERY_MAX = 365 * 24 * 60;

/** How far ahead a schedule's first or next run may be set, in milliseconds: a year. */
export const AHEAD_MAX_MS = 365 * 24 * 60 * 60_000;

/** An interval's minutes per unit as the agents write it. */
const UNITS: Readonly<Record<string, number>> = { m: 1, h: 60, d: 24 * 60 };

/** What `parseEvery` answers: the interval's minutes, or why the text is none. */
export type Every =
	| { readonly kind: "every"; readonly minutes: number }
	| { readonly kind: "refused"; readonly why: string };

/** Interval `text` ("90m", "13h", "1d", whole numbers of one unit) in minutes, within `EVERY_MIN` and `EVERY_MAX`. */
export function parseEvery(text: string): Every {
	const match = /^\s*(\d+)\s*([mhd])\s*$/i.exec(text);
	if (match === null)
		return {
			kind: "refused",
			why: `"${text}" is no interval: write a whole number and m, h or d ("90m", "13h", "1d")`,
		};
	const minutes = Number(match[1]) * UNITS[match[2]!.toLowerCase()]!;
	if (minutes < EVERY_MIN) return { kind: "refused", why: `the shortest interval is ${EVERY_MIN}m` };
	if (minutes > EVERY_MAX) return { kind: "refused", why: "the longest interval is 365d" };
	return { kind: "every", minutes };
}

/** Interval `minutes` in its largest whole unit, as `parseEvery` reads it ("90m", "13h", "1d"). */
export function everyText(minutes: number): string {
	if (minutes % UNITS.d! === 0) return `${minutes / UNITS.d!}d`;
	if (minutes % UNITS.h! === 0) return `${minutes / UNITS.h!}h`;
	return `${minutes}m`;
}

/**
 * The slot after `now` of a schedule whose next run was due at `due`, every `minutes`: `due` plus the fewest whole
 * intervals that pass `now` (at least one).
 */
export function nextSlot(due: number, minutes: number, now: number): number {
	const every = minutes * 60_000;
	const behind = now < due ? 0 : Math.floor((now - due) / every);
	return due + (behind + 1) * every;
}

/** What `parseTime` answers: the time in milliseconds, or why the text is none. */
export type Time = { readonly kind: "time"; readonly at: number } | { readonly kind: "refused"; readonly why: string };

/** ISO date-time `text` ("2027-01-05T09:00:00Z", or with an offset) as a time, at most `AHEAD_MAX_MS` after `now`. */
export function parseTime(text: string, now: number): Time {
	// Only a full date-time with its zone: a date alone or a local time would be the server's zone's, a guess.
	if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/i.test(text.trim()))
		return { kind: "refused", why: `"${text}" is no ISO date-time with a zone ("2027-01-05T09:00:00Z")` };
	const at = Date.parse(text.trim());
	if (Number.isNaN(at)) return { kind: "refused", why: `"${text}" is no date-time` };
	if (at - now > AHEAD_MAX_MS) return { kind: "refused", why: "a run may be set at most a year ahead" };
	return { kind: "time", at };
}
