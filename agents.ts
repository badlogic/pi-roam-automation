// `AutomationAgents` on the server: the agents' tools' object, admitted for a session's own worker alone. It reads the
// agents' words (an interval, an ISO time) and answers automations in theirs; every act is done through the things
// themselves as those agents (the call's `ctx`), so what they may do is their role's in their session. A schedule is
// one living in that session, named by its thing's id or the id it had before schedules were things.

import {
	type Admission,
	allow,
	type Ctx,
	constant,
	deny,
	type EpochMs,
	epochNow,
	epochOf,
	type FacetHost,
	forbidden,
	idOf,
	invalid,
	type PiRoamPrincipal,
	ThingsList,
	type TickName,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type AutomationId, AutomationKind } from "./contract.ts";
import { type AutomationRow, AutomationStore } from "./own.server.ts";
import { type AgentSchedule, AutomationAgents } from "./own.ts";
import { everyText, isDone, ONCE, parseEvery, parseTime, whenText } from "./slots.ts";

const NOT_WORKER: Admission<never> = deny("automation: a session's agents only");

const NO_WHEN = invalid(
	"args",
	"automation: give `first` alone for a one-off (it runs once then), or `every` for a schedule that repeats",
);

/** A schedule of the calling session: its row and its thing's name. */
type Mine = { readonly row: AutomationRow; readonly name: string };

/** Serves `AutomationAgents` on `host`. */
export function serveAgents(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		AutomationAgents,
		(_params, _principal, { session }, self) => {
			const store = self.get(AutomationStore, {});
			// Cast: a session is a workspace, by the same id.
			const workspace = session as unknown as WorkspaceId;

			/** The session's schedules, the oldest first. */
			const mine = async (ctx: Ctx<PiRoamPrincipal>): Promise<readonly Mine[]> => {
				const list = await ctx.get(ThingsList, { workspace, kind: AutomationKind.name, from: "here" });
				const { rows } = await until(list.list, () => true, ctx);
				const names = new Map(rows.map((row) => [idOf(AutomationKind, row)!, row.name]));
				const found = await store.ofThings({ automations: [...names.keys()] }, ctx);
				return found
					.map((row) => ({ row, name: names.get(row.automation)! }))
					.sort((a, b) => a.row.madeAt - b.row.madeAt);
			};

			/** The session's schedule `schedule`; refused as unknown when it has none of that id. */
			const one = async (schedule: string, ctx: Ctx<PiRoamPrincipal>): Promise<Mine> => {
				const found = (await mine(ctx)).find(({ row }) => row.automation === schedule || row.origin === schedule);
				if (found === undefined)
					throw invalid("args", `automation: no schedule ${schedule} here (list shows this session's schedules)`);
				return found;
			};

			/** The session's workspace with tick `tick`, as its agents. */
			const place = async <T extends TickName<typeof Workspace>>(tick: T, ctx: Ctx<PiRoamPrincipal>) =>
				withTicks(await ctx.get(Workspace, { workspace }), tick) ?? mayNot();

			/** Automation `automation` as its Editor. */
			const edited = async (automation: AutomationId, ctx: Ctx<PiRoamPrincipal>) =>
				withTicks(await ctx.get(AutomationKind.contract, { workspace, thing: automation }), "edit") ?? mayNot();

			/** Does `act` on schedule `schedule`; answers it as it is then. */
			const acted = async (
				schedule: string,
				act: (automation: AutomationId, ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>,
				ctx: Ctx<PiRoamPrincipal>,
			): Promise<AgentSchedule> => {
				const { row } = await one(schedule, ctx);
				await act(row.automation, ctx);
				return agentSchedule(await one(row.automation, ctx));
			};

			return {
				schedule: async ({ name, prompt, every, first }, ctx) => {
					const now = epochNow();
					if (every === undefined && first === undefined) throw NO_WHEN;
					const { thing } = await (await place("make", ctx)).makeThing(
						{
							kind: AutomationKind.name,
							name,
							input: {
								task: prompt,
								every: every === undefined ? ONCE : minutesOf(every),
								...(first === undefined ? {} : { first: timeOf(first, now) }),
							},
						},
						ctx,
					);
					return agentSchedule(await one(thing, ctx));
				},
				list: async (_args, ctx) => ({ schedules: (await mine(ctx)).map(agentSchedule) }),
				change: ({ schedule, name, prompt, every, next }, ctx) => {
					const change = {
						...(prompt === undefined ? {} : { task: prompt }),
						...(every === undefined ? {} : { every: minutesOf(every) }),
						...(next === undefined ? {} : { next: timeOf(next, epochNow()) }),
					};
					return acted(
						schedule,
						async (automation, ctx) => {
							// First what may be refused.
							await (await edited(automation, ctx)).change(change, ctx);
							if (name !== undefined)
								await (await place("rename", ctx)).renameThing({ thing: automation, name }, ctx);
						},
						ctx,
					);
				},
				pause: ({ schedule }, ctx) =>
					acted(schedule, async (automation, ctx) => (await edited(automation, ctx)).pause({}, ctx), ctx),
				resume: ({ schedule }, ctx) =>
					acted(schedule, async (automation, ctx) => (await edited(automation, ctx)).resume({}, ctx), ctx),
				run: ({ schedule }, ctx) =>
					acted(schedule, async (automation, ctx) => (await edited(automation, ctx)).runNow({}, ctx), ctx),
				remove: async ({ schedule }, ctx) => {
					const { row } = await one(schedule, ctx);
					await (await place("move", ctx)).removeThing({ thing: row.automation }, ctx);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "worker" ? allow({ session: principal.session }) : NOT_WORKER),
		},
	);
}

/** Refuses agents their session gives no Editor's role. */
function mayNot(): never {
	throw forbidden("automation: this session's agents may not do this here: their role in it is below Editor");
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

/** An automation as the agents see it (see `AgentSchedule`). */
function agentSchedule({ row, name }: Mine): AgentSchedule {
	return {
		schedule: row.automation,
		name,
		prompt: row.task,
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
