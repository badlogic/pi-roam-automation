// The automations' store on the server (`AutomationStore`, one per Pi: empty params, so it lives as long as the server)
// and their runs. One table keeps what an automation is beyond its thing (its task and timing); its name and the
// session it wakes are the thing's, read at each run, so a rename and a move need nothing here. A live query of the
// earliest due ones arms one timer, and each due runs (`runs.ts`). The store checks no caller: the things layer admits
// whoever calls an automation's methods.
//
// A row is written before the commit that makes its thing (`prepare`) and runs only once that stood (`stands`); a make
// that failed clears it (`clear`), as a delete does. The schedules made before automations were things are moved at the
// start (`old-schedules.ts`). What lists show of an automation (its summary) is published after each write.
//
// A one-off needs no column of its own: its interval is `ONCE` (0, which no repeating one has: they run every 15
// minutes at least), and once its slot ran its next run is `NO_RUN` (0, no time one is set to): done is "no next run",
// kept out of the due queries by `nextAt > NO_RUN`.

import {
	and,
	bool,
	type Ctx,
	EpochMs,
	epochNow,
	epochOf,
	eq,
	type FacetHost,
	gt,
	inArray,
	int,
	invalid,
	lte,
	type PiRoamPrincipal,
	query,
	reportError,
	str,
	ThingsList,
	type Tx,
	until,
	untilAborted,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, setRowFacts, ThingKinds, Things, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { AutomationId, AutomationKind, type AutomationSummary } from "./contract.ts";
import { messages } from "./messages.ts";
import { moveOldSchedules, OldSchedules, oldRowOf } from "./old-schedules.ts";
import { type AutomationRow, AutomationStore } from "./own.server.ts";
import { SCHEDULES_MAX } from "./own.ts";
import { automationPlugin } from "./plugin.ts";
import { type RunKind, type RunOutcome, runAutomation } from "./runs.ts";
import { afterRun, isDone, NO_RUN, nextSlot, ONCE, ONCE_LEAD_MS, timingRefusal } from "./slots.ts";

/**
 * One row per automation (see `AutomationRow`): whether its thing stands (`stands`: false between `prepare` and the
 * commit that makes it) and the workspace it was made in (`madeIn`: what the makes under way there count by, never
 * where it lives now).
 */
const Rows = automationPlugin.table("automations", {
	version: 1,
	columns: {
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
		stands: bool(),
		madeIn: WorkspaceId,
	},
	key: ["automation"],
	indexes: { by_due: ["stands", "paused", "nextAt"], by_making: ["stands", "madeIn"] },
});

/** How many of the earliest due automations the timer looks at: one more than may be running at once is enough. */
const DUE_WINDOW = 50;

/** How many due automations one wake runs at most; the rest at the next wake, right after. */
const DUE_PAGE = 100;

/** A timer's longest delay: `setTimeout` takes at most a signed 32-bit number of milliseconds. */
const TIMER_MAX_MS = 2 ** 31 - 1;

/** Serves `AutomationStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(AutomationStore, (_params, self) => {
		const rows = self.table(Rows);
		const old = self.table(OldSchedules);
		const things = self.get(Things, {});
		const kinds = self.registry(ThingKinds);
		const runtime = self.registry(ServerRuntime);
		// Index `by_due`: standing, not paused and not done, the earliest first.
		const due = self.query(
			rows,
			query(Rows)
				.where((row) => and(eq(row.stands, true), eq(row.paused, false), gt(row.nextAt, epochOf(NO_RUN))))
				.orderBy((row) => row.nextAt, "asc"),
			DUE_WINDOW,
		);
		/** The automations running now: one runs once at a time. */
		const running = new Set<AutomationId>();
		const timer = self.open(
			async () => ({ handle: undefined as ReturnType<typeof setTimeout> | undefined }),
			(slot) => clearTimeout(slot.handle),
		);
		/** The attempt's context, for work no call carries (a timer's wake, a summary), once live. */
		const live = new Promise<Ctx<PiRoamPrincipal>>((resolve) =>
			self.onLive(async (ctx) => {
				resolve(ctx);
				await untilAborted(ctx);
			}),
		);

		/** Arms the timer for the earliest of `rows` not running now (none: no timer). */
		const arm = (rows: readonly AutomationRow[]) => {
			const slot = timer.value;
			clearTimeout(slot.handle);
			slot.handle = undefined;
			const next = rows.find((row) => !running.has(row.automation));
			if (next === undefined) return;
			const delay = Math.min(Math.max(next.nextAt - Date.now(), 0), TIMER_MAX_MS);
			slot.handle = setTimeout(() => void wake(), delay);
		};

		/** Runs every automation due now that isn't running, each on its own; the timer follows the due rows again. */
		const wake = async () => {
			const ctx = await live;
			if (ctx.abortSignal?.aborted === true) return;
			const now = epochNow();
			const page = await self.tx(
				(tx) =>
					tx.page(
						rows,
						query(Rows).where((row) =>
							and(
								eq(row.stands, true),
								eq(row.paused, false),
								gt(row.nextAt, epochOf(NO_RUN)),
								lte(row.nextAt, now),
							),
						),
						DUE_PAGE,
					),
				ctx,
			);
			for (const row of page.items) start(row, { kind: "slot", due: row.nextAt }, ctx);
			arm(due.value);
		};

		/** Runs `row` once (`kind`), unless it runs now; the timer is armed again when it ends. */
		const start = (row: AutomationRow, kind: RunKind, ctx: Ctx<PiRoamPrincipal>) => {
			if (running.has(row.automation)) return;
			running.add(row.automation);
			void runAutomation(row, kind, { runtime: runtime.value, ran }, ctx).finally(() => {
				running.delete(row.automation);
				// An attempt that ended (a reload) closed its timer: its successor arms its own.
				if (ctx.abortSignal?.aborted !== true) arm(due.value);
			});
		};

		/**
		 * Writes how run `kind` of `automation` went: its count, time and failure, and for a slot's run the next slot after
		 * it (a one-off: none, it is done), unless its next run changed meanwhile (a change, a resume). One whose thing is
		 * gone runs no more; its kind's `deleted` clears its row.
		 */
		const ran = async (
			automation: AutomationId,
			kind: RunKind,
			outcome: RunOutcome,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<void> => {
			await self.tx(async (tx) => {
				const row = await tx.get(rows, { automation });
				if (row === undefined) return;
				if (outcome.kind === "gone") {
					tx.update(rows, { automation }, { stands: false });
					return;
				}
				const at = epochNow();
				const moved = kind.kind === "slot" && row.nextAt === kind.due;
				tx.update(
					rows,
					{ automation },
					{
						lastAt: at,
						runs: row.runs + 1,
						lastError: outcome.kind === "failed" ? outcome.error : "",
						...(moved ? { nextAt: epochOf(afterRun(kind.due, row.every, at)) } : {}),
					},
				);
			}, ctx);
			await publish(automation);
		};

		// Its current rows first, then each change: an automation made, changed, paused or run moves the timer.
		self.on(due, ({ value }) => arm(value));

		/** The summaries' line: one publication at a time, each of the row as committed, so the last one is the newest. */
		let publishing: Promise<void> = Promise.resolve();

		/** Publishes `automation`'s summary, read from its row at its turn; a failure is reported, the row stands. */
		const publish = (automation: AutomationId): Promise<void> => {
			publishing = publishing.then(async () => {
				const ctx = await live;
				try {
					const row = await self.tx((tx) => tx.get(rows, { automation }), ctx);
					if (row === undefined || !row.stands) return;
					await setRowFacts(things, AutomationKind, { row: automation, summary: summaryOf(row) }, ctx);
				} catch (error) {
					// A stop or a delete meanwhile: the next start publishes it, or it is gone.
					if (ctx.abortSignal?.aborted === true || (await gone(automation, ctx))) return;
					reportError(`automation: ${automation}'s summary`, error, ctx);
				}
			});
			return publishing;
		};

		/** Whether thing `automation` is gone. */
		const gone = async (automation: AutomationId, ctx: Ctx<PiRoamPrincipal>) =>
			(await things.kindOf({ thing: automation }, ctx)) === null;

		// At a start: the summaries a stop kept from being published, then the old schedules left to move. Both write
		// things of the kind, so they wait until it is registered.
		self.onLive(async (ctx) => {
			await until(kinds, (known) => known.has(AutomationKind.name), ctx);
			const standing = await self.tx(async (tx) => {
				const found: AutomationRow[] = [];
				for await (const row of tx.rows(
					rows,
					query(Rows).where((row) => eq(row.stands, true)),
				))
					found.push(row);
				return found;
			}, ctx);
			const facts = await things.factsOf({ rows: standing.map(({ automation }) => automation) }, ctx);
			// Cast: the things layer checks an automation's summary against its kind's.
			const shown = new Map(facts.map(({ row, summary }) => [row, summary as AutomationSummary | null]));
			for (const row of standing) {
				const summary = shown.get(row.automation);
				// One in an archived session has no facts to compare: published again.
				if (summary == null || !sameSummary(summary, summaryOf(row))) await publish(row.automation);
			}
		});
		self.onLive(async (ctx) => {
			await until(kinds, (known) => known.has(AutomationKind.name), ctx);
			await moveOldSchedules({ self, old, things, stands }, ctx);
		});

		/** Marks `automation` made: it runs from now on, and the old schedule it was, if any, goes in the same commit. */
		const stands = async (automation: AutomationId, ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			await self.tx(async (tx) => {
				const row = await tx.get(rows, { automation });
				if (row === undefined) return;
				if (!row.stands) tx.update(rows, { automation }, { stands: true });
				tx.delete(old, { schedule: row.origin });
			}, ctx);
			await publish(automation);
		};

		/** Sets the fields `fields` answers for `automation`'s row; one deleted meanwhile is left. */
		const update = async (
			automation: AutomationId,
			fields: (row: AutomationRow, now: EpochMs) => Partial<AutomationRow>,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<null> => {
			await self.tx(async (tx) => {
				const row = await tx.get(rows, { automation });
				if (row !== undefined) tx.update(rows, { automation }, fields(row, epochNow()));
			}, ctx);
			await publish(automation);
			return null;
		};

		return {
			rows: self.queries(
				rows,
				{ map: rowOf },
				{ one: ({ automation }) => query(Rows).where((row) => eq(row.automation, automation)) },
			),
			ofThings: ({ automations }, ctx) =>
				self.tx(async (tx) => {
					const found: AutomationRow[] = [];
					for await (const row of tx.rows(
						rows,
						query(Rows).where((row) => inArray(row.automation, automations)),
					))
						found.push(rowOf(row));
					return found;
				}, ctx),
			prepare: async ({ automation, workspace, task, every, first }, ctx) => {
				if ((await ctx.get(WorkspaceKindOf, { workspace })).kind.value !== SessionWorkspace.name)
					throw NOT_A_SESSION;
				const pi = await things.pi({}, ctx);
				const making = await self.tx(async (tx): Promise<ReadonlySet<string> | undefined> => {
					const was = await oldRowOf(tx, old, pi, automation);
					if (was !== undefined) {
						const { schedule, session: _session, name: _name, prompt, ...kept } = was;
						tx.put(rows, {
							...kept,
							automation,
							origin: schedule,
							task: prompt,
							stands: false,
							madeIn: workspace,
						});
						return undefined;
					}
					const now = epochNow();
					refuseTiming(every, first, now);
					const others = await makingIn(tx, workspace);
					tx.put(rows, {
						automation,
						origin: automation,
						task,
						every,
						paused: false,
						nextAt: first ?? epochOf(now + every * 60_000),
						lastAt: epochOf(0),
						runs: 0,
						lastError: "",
						madeAt: now,
						stands: false,
						madeIn: workspace,
					});
					return others;
				}, ctx);
				// An old schedule is moved whatever its session holds.
				if (making === undefined) return null;
				// Those living there, read after the makes under way were: one that stood meanwhile is in either.
				const list = await ctx.get(ThingsList, { workspace, kind: AutomationKind.name, from: "here" });
				const { rows: living } = await until(list.list, () => true, ctx);
				if (new Set([...making, ...living.map(({ thing }) => thing)]).size >= SCHEDULES_MAX) throw TOO_MANY;
				return null;
			},
			stands: async ({ automation }, ctx) => {
				await stands(automation, ctx);
				return null;
			},
			clear: ({ automation }, ctx) =>
				self.tx((tx) => {
					tx.delete(rows, { automation });
					return null;
				}, ctx),
			change: ({ automation, task, every, next }, ctx) =>
				update(
					automation,
					(row, now) => {
						const interval = every ?? row.every;
						if (every !== undefined || next !== undefined)
							// Made a one-off without a new time, it keeps the run it has.
							refuseTiming(interval, next ?? (every === ONCE ? row.nextAt : undefined), now, next === undefined);
						return {
							...(task === undefined ? {} : { task }),
							...(every === undefined ? {} : { every }),
							...(next !== undefined
								? { nextAt: next }
								: every !== undefined && every !== ONCE
									? { nextAt: epochOf(now + every * 60_000) }
									: {}),
						};
					},
					ctx,
				),
			pause: ({ automation }, ctx) =>
				update(
					automation,
					(row) => {
						if (isDone(row.nextAt)) throw done(automation, "pause");
						return { paused: true };
					},
					ctx,
				),
			// Its runs missed while paused aren't caught up: the next one is the first slot after now. A one-off whose time
			// passed meanwhile runs at once: its one run never happened.
			resume: ({ automation }, ctx) =>
				update(
					automation,
					(row, now) => {
						if (isDone(row.nextAt)) throw done(automation, "resume");
						const missed = row.nextAt <= now && row.every !== ONCE;
						return {
							paused: false,
							...(missed ? { nextAt: epochOf(nextSlot(row.nextAt, row.every, now)) } : {}),
						};
					},
					ctx,
				),
			run: async ({ automation }, ctx) => {
				const row = await self.tx((tx) => tx.get(rows, { automation }), ctx);
				// Not waited for: the agents asking run in the session it wakes, and their run must not wait on its next.
				if (row !== undefined) start(row, { kind: "now", at: epochNow() }, await live);
				return null;
			},
		};

		/** The automations being made in `workspace` now: prepared, their things not there yet. */
		async function makingIn(tx: Tx, workspace: WorkspaceId): Promise<ReadonlySet<string>> {
			const found = new Set<string>();
			// Index `by_making`.
			const making = query(Rows).where((row) => and(eq(row.stands, false), eq(row.madeIn, workspace)));
			for await (const { automation } of tx.rows(rows, making)) found.add(automation);
			return found;
		}
	});
}

/** A stored row as the store's readers get it: without its make's own fields. */
function rowOf(row: AutomationRow): AutomationRow {
	const { automation, origin, task, every, paused, nextAt, lastAt, runs, lastError, madeAt } = row;
	return { automation, origin, task, every, paused, nextAt, lastAt, runs, lastError, madeAt };
}

/** What lists show of `row`. */
function summaryOf(row: AutomationRow): AutomationSummary {
	const shared = { once: row.every === ONCE, failed: row.lastError !== "" };
	if (isDone(row.nextAt)) return { phase: "done", rank: 2, ...shared };
	if (row.paused) return { phase: "paused", rank: 1, ...shared };
	return { phase: "waiting", rank: 0, nextAt: row.nextAt, ...shared };
}

/** Whether two summaries say the same. */
function sameSummary(a: AutomationSummary, b: AutomationSummary): boolean {
	return a.phase === b.phase && a.nextAt === b.nextAt && a.once === b.once && a.failed === b.failed;
}

/**
 * The soonest a one-off made or moved at `now` may run: `ONCE_LEAD_MS` later. The end-to-end tests set it shorter
 * through the environment (`AUTOMATION_ONCE_LEAD_MS`, read per call: they run the server in their own process).
 */
function soonest(now: number): number {
	const lead = process.env.AUTOMATION_ONCE_LEAD_MS;
	return now + (lead === undefined ? ONCE_LEAD_MS : Number(lead));
}

/**
 * Throws unless an automation may run every `every` minutes with its next run at `at`, as of `now`; `keeps`: the time
 * is the one it has, so it may be close.
 */
function refuseTiming(every: number, at: EpochMs | undefined, now: EpochMs, keeps = false): void {
	const refused = timingRefusal({ every, at }, { now, soonest: keeps ? 0 : soonest(now) });
	if (refused !== undefined) throw REFUSALS[refused];
}

const REFUSALS = {
	tooOften: invalid("args", "automation: the shortest interval is 15m", { message: messages.message("tooOften") }),
	tooSoon: invalid("args", "automation: a one-off runs at least a minute from now: give it a later time", {
		message: messages.message("tooSoon"),
	}),
	tooFar: invalid("args", "automation: a run may be set at most a year ahead", {
		message: messages.message("tooFar"),
	}),
	noTime: invalid("args", "automation: a one-off needs the time it runs at", { message: messages.message("noTime") }),
};

const NOT_A_SESSION = invalid(
	"args",
	"automation: an automation lives in a session, whose agent it wakes: make it there",
	{
		message: messages.message("notASession"),
	},
);

const TOO_MANY = invalid(
	"args",
	`automation: this session has ${SCHEDULES_MAX} schedules already, the most it may have: remove one first`,
	{ message: messages.message("tooMany", SCHEDULES_MAX) },
);

/** The refusal to `verb` a one-off that is done: it runs no more by itself, so there is nothing to pause or resume. */
function done(automation: AutomationId, verb: "pause" | "resume") {
	return invalid(
		"args",
		`automation: can't ${verb} schedule ${automation}: it is a one-off that ran and is done. To run it again, change ` +
			"its next run (`next`) or give it an interval (`every`); run runs it once now.",
		{ message: messages.message("isDone") },
	);
}
