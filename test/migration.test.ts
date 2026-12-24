// The move of the schedules the plugin kept before automations were things (0.2.0's table, `test/old-version`): each
// becomes one thing in its session, with everything it had, and none of its runs is lost or doubled; also when the
// server is killed anywhere in between. Each case writes a store with the old version, stops it, and opens it with
// this one. The kills are real: the server runs in a process of its own (`migrate-child.ts`) that dies by SIGKILL as
// soon as the store file shows the state the case waits for.

import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, epochOf, type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner as machineOwner,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { AutomationKind } from "../contract.ts";
import { automationPlugin } from "../plugin.ts";
import { type OldScheduleRow, OldStore } from "./old-version/contract.ts";
import {
	editing,
	entriesOf,
	listed,
	MINUTE,
	named,
	newSession,
	piOf,
	placeOf,
	pluginCopy,
	runsIn,
	say,
	script,
	sessionsAnswer,
	TOOLS,
	timing,
	type World,
} from "./world.ts";

const OLD = fileURLToPath(new URL("./old-version", import.meta.url));

const CHILD = fileURLToPath(new URL("./migrate-child.ts", import.meta.url));

const HOUR = 60 * MINUTE;

let plugin: string;
/** The old version's folder outside this repository (see `pluginCopy`). */
let old: string;
let world: World;

/** The Pi `t` serves. */
async function worldOf(t: TestServer): Promise<World> {
	return { t, owner: await machineOwner(t, context), pi: await piOf(t) };
}

/** Stops the old version and opens its store with this one. */
async function upgrade(): Promise<void> {
	await world.t.stop(context);
	world = await worldOf(
		await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER], dataDir: world.t.dataDir }, context),
	);
}

/** Writes `rows` as the old version kept them. */
async function put(rows: readonly OldScheduleRow[]): Promise<void> {
	await world.t.host.root(async (ctx) => (await ctx.get(OldStore, {})).put({ rows: [...rows] }, ctx), context);
}

/** A schedule of session `session` as the old version kept it: hourly, never run, its next run in 40 minutes. */
function oldRow(session: SessionId, fields: Partial<OldScheduleRow>): OldScheduleRow {
	const now = Date.now();
	return {
		schedule: uuidv7(),
		session,
		name: "Job",
		prompt: "Do it",
		every: 60,
		paused: false,
		nextAt: epochOf(now + 40 * MINUTE),
		lastAt: epochOf(0),
		runs: 0,
		lastError: "",
		madeAt: epochOf(now - 10 * HOUR),
		...fields,
	};
}

/** What the store file of a server holds: the rows left in the old table, those in the new one, and those standing. */
type Stored = { readonly old: number; readonly rows: number; readonly standing: number };

/** Reads `Stored` from the store file in `dataDir`, beside the server that has it open or after it. */
function stored(dataDir: string): Stored {
	const db = new DatabaseSync(join(dataDir, "server", "store.sqlite"), { readOnly: true });
	try {
		const tables = db.prepare("select name from sqlite_master where type = 'table'").all();
		const table = (end: string) =>
			tables.map(({ name }) => `${name}`).find((name) => /badlogic.automation/.test(name) && name.endsWith(end));
		const count = (name: string | undefined, where = "") =>
			name === undefined ? 0 : Number(db.prepare(`select count(*) as n from "${name}" ${where}`).get()!.n);
		return {
			old: count(table("schedules")),
			rows: count(table("automations")),
			standing: count(table("automations"), "where stands = 1"),
		};
	} finally {
		db.close();
	}
}

/** The two automations of a Pi as 0.2.0 left it, one of them due while the server was down, and their session. */
async function twoSchedules() {
	await sessionsAnswer(world, ["Report.", "Report.", "Report."]);
	const session = await newSession(world, "Pi Roam feedback dashboard");
	const other = await newSession(world, "News desk");
	const now = Date.now();
	const hourly = oldRow(session, {
		name: "Update the feedback dashboard",
		prompt: "Read the new feedback and update the dashboard.\nSay what changed.",
		// Due 25 minutes ago, its hour before that run on time.
		nextAt: epochOf(now - 25 * MINUTE),
		lastAt: epochOf(now - 85 * MINUTE),
		runs: 12,
	});
	const daily = oldRow(other, {
		name: "Morning news",
		prompt: "Summarize the morning news.",
		every: 24 * 60,
		nextAt: epochOf(now + 9 * HOUR),
		lastAt: epochOf(now - 15 * HOUR),
		runs: 3,
		lastError: "no model",
	});
	await put([hourly, daily]);
	return { session, other, hourly, daily };
}

/**
 * Checks that both schedules of `twoSchedules` are things of their sessions, each once and as they were, and that the
 * hourly one's missed run was sent exactly once and moved it to its next slot.
 */
async function checkMoved({ session, other, hourly, daily }: Awaited<ReturnType<typeof twoSchedules>>): Promise<void> {
	const rows = await listed(world, (rows) => rows.length === 2, "both automations");
	const dashboard = rows.find((row) => row.name === hourly.name)!;
	const news = rows.find((row) => row.name === daily.name)!;
	assert.deepEqual([dashboard.place, news.place], [session, other]);
	const ran = await timing(world, dashboard, ({ runs }) => runs === 13, "the missed run");
	assert.equal(ran.every, 60);
	assert.equal(ran.nextAt, hourly.nextAt + HOUR);
	assert.ok(ran.lastAt > hourly.lastAt);
	assert.deepEqual([ran.lastError, ran.paused, ran.done], ["", false, false]);
	assert.equal(await editing(world, dashboard, async (ref) => ref.task.value), hourly.prompt);
	assert.deepEqual(await timing(world, news, () => true, "the daily one"), {
		every: daily.every,
		nextAt: daily.nextAt,
		paused: false,
		done: false,
		lastAt: daily.lastAt,
		runs: 3,
		lastError: "no model",
	});
	assert.equal(await editing(world, news, async (ref) => ref.task.value), daily.prompt);
	const inputs = await entriesOf(world, session, (all) => runsIn(all).length > 0, "the run");
	assert.equal(runsIn(inputs).length, 1);
	assert.match(JSON.stringify(runsIn(inputs)[0]!.model), /run 13, previous run 20/);
	assert.equal(runsIn(await entriesOf(world, other, () => true, "the other session")).length, 0);
	for (const [place, count] of [
		[session, 1],
		[other, 1],
	] as const) {
		const places = await (await thingsStore(world.t.host, context)).placesIn(placeOf(place), context);
		assert.equal(places.filter(({ kind }) => kind === AutomationKind.name).length, count);
	}
}

beforeEach(async () => {
	plugin = await pluginCopy();
	old = await mkdtemp(join(tmpdir(), "automation-old-"));
	await cp(OLD, old, { recursive: true });
	world = await worldOf(await testServer({ plugins: [old, TEST_MODEL_PROVIDER] }, context));
});

afterEach(async () => {
	const errors = world.t.errors;
	await world.t.close(context);
	await rm(plugin, { recursive: true, force: true });
	await rm(old, { recursive: true, force: true });
	assert.deepEqual(errors, []);
});

/**
 * Starts this version on `dataDir` in a process of its own and kills it (SIGKILL) as soon as its store file shows
 * `test`, asked without a pause; answers what the file holds then.
 */
async function killedAt(dataDir: string, test: (now: Stored) => boolean): Promise<Stored> {
	const child = fork(CHILD, [dataDir, plugin], { stdio: "ignore" });
	const exited = new Promise((resolve) => child.once("exit", resolve));
	while (child.exitCode === null && !test(stored(dataDir))) await new Promise((resolve) => setImmediate(resolve));
	child.kill("SIGKILL");
	await exited;
	return stored(dataDir);
}

describe("the move of the old schedules", () => {
	it("makes each a thing of its session, as it was, and sends the run missed while the server was down once", async () => {
		const two = await twoSchedules();
		await upgrade();
		await checkMoved(two);
		// Another start moves nothing and runs nothing again.
		await upgrade();
		await checkMoved(two);
		await world.t.stop(context);
		assert.deepEqual(stored(world.t.dataDir), { old: 0, rows: 2, standing: 2 });
	});

	for (const [what, test] of [
		["before the first thing is made", ({ rows, standing }: Stored) => rows === 1 && standing === 0],
		[
			"with one thing made and the other's row still to move",
			({ old, standing }: Stored) => standing === 1 && old === 1,
		],
		["once both stand, the missed run on its way", ({ standing }: Stored) => standing === 2],
	] as const)
		it(`loses and doubles nothing when the server is killed ${what}`, async (t) => {
			const two = await twoSchedules();
			await world.t.stop(context);
			t.diagnostic(`killed with ${JSON.stringify(await killedAt(world.t.dataDir, test))}`);
			await upgrade();
			await checkMoved(two);
		});

	it("finishes a move cut off between a thing's make and the end of its old row, making no second thing", async () => {
		const two = await twoSchedules();
		await upgrade();
		await checkMoved(two);
		// The old row is back beside its thing, as a stop between the two commits leaves it: nothing of it is taken.
		await world.t.stop(context);
		const { dataDir } = world.t;
		world = await worldOf(await testServer({ plugins: [old, TEST_MODEL_PROVIDER], dataDir }, context));
		await put([two.hourly, two.daily]);
		await upgrade();
		await checkMoved(two);
		await world.t.stop(context);
		assert.deepEqual(stored(dataDir), { old: 0, rows: 2, standing: 2 });
	});

	it("places a run the old version sent and didn't write down once: the same request", async () => {
		const two = await twoSchedules();
		const { hourly, session } = two;
		const text = `Scheduled task (run 13, previous run ${new Date(hourly.lastAt).toISOString()})`;
		await world.t.host.root(async (ctx) => {
			await (await ctx.get(SessionControl, { session })).send(
				{
					text,
					author: { kind: "plugin", plugin: automationPlugin.name, name: `Schedule: ${hourly.name}` },
					requestId: `automation:${hourly.schedule}:${hourly.nextAt}`,
					whenBusy: "followUp",
				},
				ctx,
			);
		}, context);
		await upgrade();
		await checkMoved(two);
	});

	it("keeps a one-off waiting, one done and a paused schedule as they were", async () => {
		await sessionsAnswer(world, ["Report."]);
		const session = await newSession(world, "Reminders");
		const now = Date.now();
		const waiting = oldRow(session, { name: "Waiting", every: 0 });
		const done = oldRow(session, {
			name: "Done",
			every: 0,
			nextAt: epochOf(0),
			lastAt: epochOf(now - HOUR),
			runs: 1,
		});
		// Paused, its time long past: it stays, and runs nothing.
		const paused = oldRow(session, { name: "Paused", paused: true, nextAt: epochOf(now - 5 * HOUR), runs: 2 });
		await put([waiting, done, paused]);
		await upgrade();
		await listed(world, (rows) => rows.length === 3, "the three");
		for (const row of [waiting, done, paused]) {
			const kept = await timing(world, await named(world, row.name), () => true, row.name);
			assert.deepEqual(kept, {
				every: row.every,
				nextAt: row.nextAt,
				paused: row.paused,
				done: row === done,
				lastAt: row.lastAt,
				runs: row.runs,
				lastError: "",
			});
		}
		assert.equal(runsIn(await entriesOf(world, session, () => true, "the session")).length, 0);
	});

	it("moves an archived session's once it is back, its missed run skipped, and drops a removed session's", async () => {
		await sessionsAnswer(world, ["Report."]);
		const [away, gone] = [await newSession(world, "Away"), await newSession(world, "Gone")];
		const missed = oldRow(away, { name: "Missed", nextAt: epochOf(Date.now() - 5 * MINUTE), runs: 4 });
		await put([missed, oldRow(gone, { name: "Nobody's" })]);
		const things = await thingsStore(world.t.host, context);
		await things.setArchived({ parent: world.pi, workspace: placeOf(away), archived: true }, context);
		await things.removeWorkspace({ workspace: placeOf(gone) }, context);
		await upgrade();
		await listed(world, (rows) => rows.length === 0, "none yet");
		const back = await thingsStore(world.t.host, context);
		await back.setArchived({ parent: world.pi, workspace: placeOf(away), archived: false }, context);
		const row = await named(world, "Missed");
		assert.equal(row.place, away);
		const kept = await timing(world, row, () => true, "its timing");
		assert.equal(kept.nextAt, missed.nextAt + HOUR);
		assert.deepEqual([kept.runs, kept.lastError], [5, "the session is archived"]);
		assert.equal(runsIn(await entriesOf(world, away, () => true, "the session")).length, 0);
		await world.t.stop(context);
		assert.deepEqual(stored(world.t.dataDir), { old: 0, rows: 1, standing: 1 });
	});

	it("takes the id an old conversation names a schedule by", async () => {
		const schedule = uuidv7();
		await sessionsAnswer(world, [script(`return await ${TOOLS}pause({ schedule: '${schedule}' });`), "Done."]);
		const session = await newSession(world, "News desk");
		await put([oldRow(session, { schedule, name: "News" })]);
		await upgrade();
		const news = await named(world, "News");
		assert.notEqual(news.automation, schedule);
		await say(world, session, "Pause the news");
		await timing(world, news, ({ paused }) => paused, "paused");
	});
});
