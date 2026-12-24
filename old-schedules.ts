// The schedules made before automations were things (up to 0.2.0): rows of a table of the store's, each naming its
// session. At every start the store moves those left: each becomes a thing in its session, with its name, task,
// interval, next and last run, count, last failure and pause as they were.
//
// Each row is moved exactly once, also when the server stops in between. Its thing is made under a key, the old id, so
// it has one id whatever happens (`thingIdFor`) and a make of one already there makes nothing; the thing's row is
// copied from the old one in one transaction before the commit that makes the thing (the kind's `making`) and never
// runs until that commit stood; then one transaction marks it standing and deletes the old row. A stop before the
// commit leaves the old row alone, one after it finds the thing there. Nothing else reads this table, so an old row
// never runs. The table stays declared at version 1 as 0.2.0 wrote it: an older store opens as it is.
//
// A session archived holds no new things: its rows wait here until it is back, a run due meanwhile skipped as an
// archived session's is. The rows of a session gone for good go.

import {
	and,
	bool,
	type ColumnsOf,
	type Ctx,
	EpochMs,
	epochNow,
	epochOf,
	eq,
	int,
	type PiRoamPrincipal,
	query,
	type Reference,
	type RowOf,
	reportError,
	SessionId,
	type StoreSelf,
	sleep,
	str,
	type TableOf,
	type Tx,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerKey, Gives, makeThing, type Things, thingIdFor } from "@earendil-works/pi-roam/v1/server";
import { type AutomationId, AutomationKind } from "./contract.ts";
import { automationPlugin } from "./plugin.ts";
import { ARCHIVED } from "./runs.ts";
import { afterRun, isDone } from "./slots.ts";

/** One row per schedule, as 0.1.0 and 0.2.0 wrote them (version 1: never changed, only emptied). */
export const OldSchedules = automationPlugin.table("schedules", {
	version: 1,
	columns: {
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
	},
	key: ["schedule"],
	indexes: { by_due: ["paused", "nextAt"], by_next: ["nextAt"], by_session: ["session", "madeAt"] },
});

/** The old table in the store. */
export type OldTable = TableOf<typeof OldSchedules>;

/** An old schedule. */
export type OldRow = RowOf<ColumnsOf<typeof OldSchedules>>;

/** What the move needs of the store. */
export type MoveDeps = {
	readonly self: StoreSelf<PiRoamPrincipal>;
	readonly old: OldTable;
	readonly things: Reference<typeof Things>;
	/** Marks the thing's row standing and deletes the old one, in one transaction. */
	readonly stands: (automation: AutomationId, ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>;
};

/** The first wait after a session's move failed, doubled each time up to `RETRY_MAX_MS`. */
const RETRY_MS = 1_000;

/** The longest wait between two tries of a session's move. */
const RETRY_MAX_MS = 60_000;

/** The old schedule that becomes thing `automation` of Pi `pi`, if one is left. */
export async function oldRowOf(
	tx: Tx,
	old: OldTable,
	pi: WorkspaceId,
	automation: AutomationId,
): Promise<OldRow | undefined> {
	for await (const row of tx.rows(old, query(OldSchedules)))
		if (thingIdFor(pi, AutomationKind, row.schedule) === automation) return row;
	return undefined;
}

/** Moves every old schedule left (see the file's head); ends once none is, those of archived sessions once back. */
export async function moveOldSchedules(deps: MoveDeps, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const sessions = await deps.self.tx(async (tx) => {
		const found = new Set<SessionId>();
		for await (const row of tx.rows(deps.old, query(OldSchedules))) found.add(row.session);
		return found;
	}, ctx);
	await Promise.all([...sessions].map((session) => moveSession(deps, session, ctx)));
}

/** Moves session `session`'s old schedules, trying again after a failure: one session's never keeps another's. */
async function moveSession(deps: MoveDeps, session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	for (let wait = RETRY_MS; ; wait = Math.min(wait * 2, RETRY_MAX_MS)) {
		try {
			await tryMove(deps, session, ctx);
			return;
		} catch (error) {
			if (ctx.abortSignal?.aborted === true) return;
			reportError(`automation: moving the schedules of session ${session}`, error, ctx);
			await sleep(wait, ctx);
		}
	}
}

/** Moves session `session`'s old schedules once, waiting while it is archived. */
async function tryMove({ self, old, things, stands }: MoveDeps, session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	// Cast: a session is a workspace, by the same id.
	const workspace = session as unknown as WorkspaceId;
	const [state] = await things.archivedOf({ workspaces: [workspace] }, ctx);
	if (state === undefined) {
		await self.tx((tx) => tx.deleteWhere(old, (row) => eq(row.session, session)), ctx);
		return;
	}
	if (state.archived) {
		await untilBack(workspace, ctx);
		await skipMissed(self, old, session, ctx);
	}
	for (const row of await rowsOf(self, old, session, ctx)) {
		// Its state is copied from the old row (`oldRowOf`), not taken from this input.
		const { thing } = await makeThing(
			things,
			AutomationKind,
			{
				workspace,
				name: row.name,
				input: { task: row.prompt, every: row.every },
				// Who made it: the session's agents, by their tools.
				by: { kind: "agent", session },
				key: row.schedule,
			},
			ctx,
		);
		// The kind's `made` does this too; done here, a session's move ends with its rows gone.
		await stands(thing, ctx);
	}
}

/** Session `session`'s old schedules, the oldest first. */
function rowsOf(self: StoreSelf<PiRoamPrincipal>, old: OldTable, session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	return self.tx(async (tx) => {
		const rows: OldRow[] = [];
		// Index `by_session`: the session fixed, then `madeAt`.
		const ofSession = query(OldSchedules)
			.where((row) => eq(row.session, session))
			.orderBy((row) => row.madeAt, "asc");
		for await (const row of tx.rows(old, ofSession)) rows.push(row);
		return rows;
	}, ctx);
}

/** Resolves once archived workspace `workspace` is back: the server gets an answer for it again. */
async function untilBack(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const { answers } = await ctx.get(Gives, { workspace, callerKey: callerKey({ kind: "server" }) });
	await until(answers, (given) => Object.hasOwn(given, workspace), ctx);
}

/** Skips the runs of session `session`'s old schedules that fell due while it was archived, as a run there is. */
function skipMissed(self: StoreSelf<PiRoamPrincipal>, old: OldTable, session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	return self.tx(async (tx) => {
		const now = epochNow();
		const awake = query(OldSchedules).where((row) => and(eq(row.session, session), eq(row.paused, false)));
		for await (const { schedule, every, nextAt, runs } of tx.rows(old, awake)) {
			if (isDone(nextAt) || nextAt > now) continue;
			tx.update(
				old,
				{ schedule },
				{ nextAt: epochOf(afterRun(nextAt, every, now)), lastAt: now, runs: runs + 1, lastError: ARCHIVED },
			);
		}
	}, ctx);
}
