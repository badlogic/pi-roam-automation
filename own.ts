// What the automation plugin's own facets share and nobody else uses: the server object the agents' tools call
// (`AutomationAgents`), and an automation as they see it.

import {
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { TASK_MAX } from "./contract.ts";
import { automationPlugin } from "./plugin.ts";

/** The longest name the tools give a schedule. */
export const NAME_MAX = 100;

/** The most automations one session has. */
export const SCHEDULES_MAX = 20;

/**
 * A schedule's id as the agents write it: its thing's, or the one it had before schedules were things (an old
 * conversation still names it).
 */
export const ScheduleId = str({ min: 1, max: 64 });

/**
 * A schedule as the agents see it: when it runs in words (`when`: "every 13h", "once at <time>", "ran once at <time>"),
 * its times as ISO date-times (`next` null: none, a one-off that is done; `last` null: never run), its interval as they
 * write it ("13h"; null: a one-off), whether it is a one-off that ran (`done`), its last failure (null: none).
 */
export const AgentSchedule = obj({
	schedule: ScheduleId,
	name: str(),
	prompt: str(),
	when: str(),
	every: union([str(), nul()]),
	paused: bool(),
	done: bool(),
	next: union([str(), nul()]),
	last: union([str(), nul()]),
	runs: int(),
	lastError: union([str(), nul()]),
});

/** A schedule as the agents see it (see `AgentSchedule`). */
export type AgentSchedule = Static<typeof AgentSchedule>;

/** A name as the tools take it. */
const Name = str({ min: 1, max: NAME_MAX });

/** A task as the tools take it. */
const Prompt = str({ min: 1, max: TASK_MAX });

/** An interval as the agents write it ("90m", "13h", "1d"; checked by the server). */
const EveryText = str({ min: 1, max: 20 });

/** An ISO date-time as the agents write it (checked by the server). */
const TimeText = str({ min: 1, max: 40 });

/** One schedule of the calling session, by id. */
const OneSchedule = obj({ schedule: ScheduleId });

/**
 * The automations living in the calling session, for its own worker alone (the agents' tools; admitted with the
 * session), each act done as those agents: `schedule` makes one (with `every` its first run at `first`, else one
 * interval from now; without, a one-off at `first`), `list` answers them, `change` sets what it is given, `pause`,
 * `resume` and `run` (now, once, its next run kept) act on one, `remove` deletes one. Another session's is refused as
 * unknown.
 */
export const AutomationAgents = automationPlugin.remote("agents", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		schedule: method(obj({ name: Name, prompt: Prompt, every: opt(EveryText), first: opt(TimeText) }), AgentSchedule),
		list: method(obj({}), obj({ schedules: arr(AgentSchedule) })),
		change: method(
			obj({
				schedule: ScheduleId,
				name: opt(Name),
				prompt: opt(Prompt),
				every: opt(EveryText),
				next: opt(TimeText),
			}),
			AgentSchedule,
		),
		pause: method(OneSchedule, AgentSchedule),
		resume: method(OneSchedule, AgentSchedule),
		run: method(OneSchedule, AgentSchedule),
		remove: method(OneSchedule, nul()),
	},
});
