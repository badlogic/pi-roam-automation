// The store of 0.2.0 as the test writes it: its local object under its own name, so its table is the same one, with one
// method that puts rows as they were.

import { arr, bool, EpochMs, int, method, nul, obj, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { automationPlugin } from "./plugin.ts";

/** A schedule as 0.2.0 kept it. */
export const OldScheduleRow = obj({
	schedule: str(),
	session: SessionId,
	name: str(),
	prompt: str(),
	every: int(),
	paused: bool(),
	nextAt: EpochMs,
	lastAt: EpochMs,
	runs: int(),
	lastError: str(),
	madeAt: EpochMs,
});

/** A schedule as 0.2.0 kept it (see `OldScheduleRow`). */
export type OldScheduleRow = Static<typeof OldScheduleRow>;

/** The store of 0.2.0, writing rows. */
export const OldStore = automationPlugin.local("store", {
	version: 2,
	params: {},
	members: { put: method(obj({ rows: arr(OldScheduleRow) }), nul()) },
});
