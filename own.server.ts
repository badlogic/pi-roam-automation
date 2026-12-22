// The automation plugin's server object its own server files share: the store, which keeps the schedules and runs
// them (`store.ts`).

import {
	arr,
	EpochMs,
	int,
	lit,
	method,
	nul,
	obj,
	opt,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { Overview, ScheduleId, ScheduleRow } from "./own.ts";
import { automationPlugin } from "./plugin.ts";

/**
 * Whose schedules a call may act on: one session's (the agents' tools: another session's is refused as unknown) or
 * any (the owner's overview).
 */
export const Scope = union([obj({ kind: lit("session"), session: SessionId }), obj({ kind: lit("any") })]);

/** Whose schedules a call may act on (see `Scope`). */
export type Scope = Static<typeof Scope>;

/** One schedule within a scope. */
const InScope = obj({ schedule: ScheduleId, scope: Scope });

/**
 * The schedules, one store per Pi (empty params: it lives as long as the server), and their runs: each due schedule's
 * task is sent to its session's main conversation (`store.ts`). `all` lists every schedule live; `make` makes one in
 * a session (at most `SCHEDULES_MAX` each), `ofSession` answers a session's; `change` sets what it is given (a new
 * interval without a new next run: the next run one interval from now); `pause`, `resume` (its next run the first slot
 * after now), `run` (now, once, its next run kept) and `remove` act on one. It checks no caller: `AutomationAgents`
 * scopes the agents' calls to their session, `AutomationOverview` admits owners.
 */
export const AutomationStore = automationPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		all: Overview,
		make: method(obj({ session: SessionId, name: str(), prompt: str(), every: int(), first: EpochMs }), ScheduleRow),
		ofSession: method(obj({ session: SessionId }), arr(ScheduleRow)),
		change: method(
			obj({
				schedule: ScheduleId,
				scope: Scope,
				name: opt(str()),
				prompt: opt(str()),
				every: opt(int()),
				next: opt(EpochMs),
			}),
			ScheduleRow,
		),
		pause: method(InScope, ScheduleRow),
		resume: method(InScope, ScheduleRow),
		run: method(InScope, ScheduleRow),
		remove: method(InScope, nul()),
	},
});
