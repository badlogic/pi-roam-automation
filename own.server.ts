// The automation plugin's server object its own server files share: the store, which keeps what an automation is beyond
// its thing (its task and timing) and runs it (`store.ts`).

import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	nul,
	obj,
	opt,
	queries,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { AutomationId } from "./contract.ts";
import { automationPlugin } from "./plugin.ts";

/**
 * An automation as the store keeps it: its thing, the id its runs' request ids carry (`origin`: its thing's, or the id
 * it had before automations were things, so a run sent before the move is placed once), its task and interval in
 * minutes (`ONCE`, 0: a one-off), whether it is paused, its next run (`NO_RUN`, 0: none, a one-off that is done), its
 * last run (0: never), how many runs it made, why its last run failed (`""`: it didn't) and when it was made. Its name
 * and the session it wakes are its thing's.
 */
export const AutomationRow = obj({
	automation: AutomationId,
	origin: str(),
	task: str(),
	every: int(),
	paused: bool(),
	nextAt: EpochMs,
	lastAt: EpochMs,
	runs: int(),
	lastError: str(),
	madeAt: EpochMs,
});

/** An automation as the store keeps it (see `AutomationRow`). */
export type AutomationRow = Static<typeof AutomationRow>;

/** One automation. */
const One = obj({ automation: AutomationId });

/**
 * The automations, one store per Pi (empty params: it lives as long as the server), and their runs: each due one's task
 * is sent to the main conversation of the session its thing lives in. `rows` reads one live, `ofThings` several.
 * `prepare` writes a new thing's row before the commit that makes it (refused where no session is, past
 * `SCHEDULES_MAX` there, or for a time it can't run at), `stands` marks it made (only then it runs) and `clear` removes
 * it: the kind's hooks. `change`, `pause`, `resume` and `run` are the kind's methods. It checks no caller: the things
 * layer admits them.
 */
export const AutomationStore = automationPlugin.local("store", {
	version: 3,
	params: {},
	members: {
		rows: queries(AutomationRow, { one: One }),
		ofThings: method(obj({ automations: arr(AutomationId) }), arr(AutomationRow)),
		prepare: method(
			obj({ automation: AutomationId, workspace: WorkspaceId, task: str(), every: int(), first: opt(EpochMs) }),
			nul(),
		),
		stands: method(One, nul()),
		clear: method(One, nul()),
		change: method(obj({ automation: AutomationId, task: opt(str()), every: opt(int()), next: opt(EpochMs) }), nul()),
		pause: method(One, nul()),
		resume: method(One, nul()),
		run: method(One, nul()),
	},
});
