// When a schedule runs (`slots.ts`): intervals as the agents write them, the next slot after a time (a late run runs
// once, never once per missed slot), and ISO times with their zone.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AHEAD_MAX_MS, everyText, nextSlot, parseEvery, parseTime } from "../slots.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("intervals", () => {
	it("reads minutes, hours and days, and writes them back in their largest unit", () => {
		assert.deepEqual(parseEvery("90m"), { kind: "every", minutes: 90 });
		assert.deepEqual(parseEvery("13h"), { kind: "every", minutes: 13 * 60 });
		assert.deepEqual(parseEvery(" 1D "), { kind: "every", minutes: 24 * 60 });
		assert.equal(everyText(90), "90m");
		assert.equal(everyText(13 * 60), "13h");
		assert.equal(everyText(2 * 24 * 60), "2d");
	});

	it("refuses less than 15 minutes, more than a year, and anything else", () => {
		assert.equal(parseEvery("14m").kind, "refused");
		assert.equal(parseEvery("366d").kind, "refused");
		assert.equal(parseEvery("1.5h").kind, "refused");
		assert.equal(parseEvery("every hour").kind, "refused");
		assert.equal(parseEvery("15m").kind, "every");
	});
});

describe("the next slot", () => {
	const due = 1_000 * HOUR;

	it("is one interval after the slot when the run is on time or early", () => {
		assert.equal(nextSlot(due, 60, due), due + HOUR);
		assert.equal(nextSlot(due, 60, due + 5 * MINUTE), due + HOUR);
		assert.equal(nextSlot(due, 60, due - 5 * MINUTE), due + HOUR);
	});

	it("is the first slot after now when the run is late by several intervals: missed slots run once", () => {
		assert.equal(nextSlot(due, 60, due + 3 * HOUR + MINUTE), due + 4 * HOUR);
		// Exactly on a later slot: that slot counts as run, the next one is after it.
		assert.equal(nextSlot(due, 60, due + 2 * HOUR), due + 3 * HOUR);
		assert.equal(nextSlot(due, 13 * 60, due + 40 * HOUR), due + 52 * HOUR);
	});
});

describe("times", () => {
	const now = Date.parse("2027-01-05T09:00:00Z");

	it("reads ISO date-times with a zone", () => {
		assert.deepEqual(parseTime("2027-01-05T10:00:00Z", now), { kind: "time", at: now + HOUR });
		assert.deepEqual(parseTime("2027-01-05T10:00+01:00", now), { kind: "time", at: now });
	});

	it("refuses a time without a zone, a date alone, and more than a year ahead", () => {
		assert.equal(parseTime("2027-01-05T10:00:00", now).kind, "refused");
		assert.equal(parseTime("2027-01-05", now).kind, "refused");
		assert.equal(parseTime(new Date(now + AHEAD_MAX_MS + HOUR).toISOString(), now).kind, "refused");
	});
});
