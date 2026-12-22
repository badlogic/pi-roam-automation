// `AutomationAgents` on the server: the agents' tools' object, admitted for a session's own worker alone, with that
// session as its scope. It reads the agents' words (an interval, an ISO time) and answers schedules in theirs; the
// store does the rest. A one-off's run is at least `ONCE_LEAD_MS` ahead; the end-to-end tests set it shorter through
// the environment (`AUTOMATION_ONCE_LEAD_MS`, read per call: the tests run the server in their own process).

import {
	type Admission,
	allow,
	constant,
	deny,
	type EpochMs,
	epochNow,
	epochOf,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { AutomationStore } from "./own.server.ts";
import { type AgentSchedule, AutomationAgents, type ScheduleRow } from "./own.ts";
import { everyText, isDone, ONCE, ONCE_LEAD_MS, parseEvery, parseTime, whenText } from "./slots.ts";

const NOT_WORKER: Admission<never> = deny("automation: a session's agents only");

const NO_WHEN = invalid(
	"args",
	"automation: give `first` alone for a one-off (it runs once then), or `every` for a schedule that repeats",
);

/** Serves `AutomationAgents` on `host`. */
export function serveAgents(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		AutomationAgents,
		(_params, _principal, { session }, self) => {
			const store = self.get(AutomationStore, {});
			const scope = { kind: "session", session } as const;
			return {
				schedule: async ({ name, prompt, every, first }, ctx) => {
					const now = epochNow();
					if (every === undefined && first === undefined) throw NO_WHEN;
					const minutes = every === undefined ? ONCE : minutesOf(every);
					const at = first === undefined ? epochOf(now + minutes * 60_000) : timeOf(first, now);
					return agentSchedule(
						await store.make({ session, name, prompt, every: minutes, first: at, soonest: soonest(now) }, ctx),
					);
				},
				list: async (_args, ctx) => ({
					schedules: (await store.ofSession({ session }, ctx)).map(agentSchedule),
				}),
				change: async ({ schedule, name, prompt, every, next }, ctx) =>
					agentSchedule(
						await store.change(
							{
								schedule,
								scope,
								soonest: soonest(epochNow()),
								...(name === undefined ? {} : { name }),
								...(prompt === undefined ? {} : { prompt }),
								...(every === undefined ? {} : { every: minutesOf(every) }),
								...(next === undefined ? {} : { next: timeOf(next, epochNow()) }),
							},
							ctx,
						),
					),
				pause: async ({ schedule }, ctx) => agentSchedule(await store.pause({ schedule, scope }, ctx)),
				resume: async ({ schedule }, ctx) => agentSchedule(await store.resume({ schedule, scope }, ctx)),
				run: async ({ schedule }, ctx) => agentSchedule(await store.run({ schedule, scope }, ctx)),
				remove: async ({ schedule }, ctx) => store.remove({ schedule, scope }, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "worker" ? allow({ session: principal.session }) : NOT_WORKER),
		},
	);
}

/** The soonest a one-off made or moved at `now` may run: `ONCE_LEAD_MS` later, or the tests' lead. */
function soonest(now: EpochMs): EpochMs {
	const lead = process.env.AUTOMATION_ONCE_LEAD_MS;
	return epochOf(now + (lead === undefined ? ONCE_LEAD_MS : Number(lead)));
}

/** Interval `text` in minutes, or the refusal saying how to write one. */
function minutesOf(text: string): number {
	const every = parseEvery(text);
	if (every.kind === "refused") throw invalid("args", `automation: ${every.why}`);
	return every.minutes;
}

/** ISO date-time `text` as a time, or the refusal saying how to write one. */
function timeOf(text: string, now: number): EpochMs {
	const time = parseTime(text, now);
	if (time.kind === "refused") throw invalid("args", `automation: ${time.why}`);
	return epochOf(time.at);
}

/** Schedule `row` as the agents see it (see `AgentSchedule`). */
function agentSchedule(row: ScheduleRow): AgentSchedule {
	return {
		schedule: row.schedule,
		name: row.name,
		prompt: row.prompt,
		when: whenText(row),
		every: row.every === ONCE ? null : everyText(row.every),
		paused: row.paused,
		done: isDone(row.nextAt),
		next: isDone(row.nextAt) ? null : new Date(row.nextAt).toISOString(),
		last: row.lastAt === 0 ? null : new Date(row.lastAt).toISOString(),
		runs: row.runs,
		lastError: row.lastError === "" ? null : row.lastError,
	};
}
