// The plugin end to end: a real Pi Roam server with this plugin and a faux model. A session's agent schedules a task
// due at once with its tools; an automation stands in its session, the server sends the task to the session as the
// plugin's input, the agent answers it, and the automation moves to its next slot. A one-off runs once at its time and
// stays done; run now runs it again, a resume is refused, and the agent's change moves it or makes it repeat. The owner
// runs, pauses, resumes and deletes it through the thing; another session's agent can't touch it. One server per case.

import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, epochOf, sleep, until, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import {
	ids,
	owner as machineOwner,
	person,
	TEST_MODEL_PROVIDER,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { AutomationKind } from "../contract.ts";
import { AutomationStore } from "../own.server.ts";
import {
	as,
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
	runsOf,
	say,
	script,
	sessionsAnswer,
	TOOLS,
	timing,
	type World,
} from "./world.ts";

/** The first session's agent: schedules "News" every hour, due a minute ago, then answers each run. */
const FIRST_SCRIPT = [
	script(
		`return await ${TOOLS}schedule({ name: 'News', prompt: 'Check the news', ` +
			"every: '1h', first: new Date(Date.now() - 60000).toISOString() });",
	),
	"Scheduled.",
	"Report: nothing new.",
];

let world: World;
let plugin: string;

beforeEach(async () => {
	plugin = await pluginCopy();
	const t = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	world = { t, owner: await machineOwner(t, context), pi: await piOf(t) };
});

afterEach(async () => {
	delete process.env.AUTOMATION_ONCE_LEAD_MS;
	const errors = world.t.errors;
	await world.t.close(context);
	await rm(plugin, { recursive: true, force: true });
	assert.deepEqual(errors, []);
});

it("runs a schedule the agent made: its task reaches the session as the plugin's input, then its next slot", async () => {
	await sessionsAnswer(world, FIRST_SCRIPT);
	const session = await newSession(world, "News desk");
	const before = Date.now();
	await say(world, session, "Check the news every hour");
	const [input] = await runsOf(world, session, 1);
	const news = await named(world, "News");
	assert.equal(news.place, session);
	const text = JSON.stringify(input!.model);
	assert.ok(text.includes(`Scheduled task \\"News\\" (schedule ${news.automation}, every 1h; run 1`), text);
	assert.match(text, /Check the news/);
	assert.match(text, /previous run none/);
	assert.match(text, /nothing worth reporting, answer with exactly NO_REPLY/);
	const { nextAt, lastError } = await timing(world, news, ({ runs }) => runs === 1, "the run written");
	assert.equal(lastError, "");
	// Due a minute before it was made: the next slot is that slot plus one hour.
	assert.ok(nextAt > before + 58 * MINUTE && nextAt < Date.now() + 60 * MINUTE, `nextAt ${nextAt}`);
});

it("runs, pauses, resumes and deletes through the thing; its name is the thing's", async () => {
	await sessionsAnswer(world, FIRST_SCRIPT);
	const session = await newSession(world, "News desk");
	await say(world, session, "Check the news every hour");
	const news = await named(world, "News");
	const first = await timing(world, news, ({ runs }) => runs === 1, "the first run");
	const inSession = <T>(fn: (ctx: Parameters<Parameters<typeof as>[2]>[0]) => Promise<T>) =>
		as(world, world.owner, fn);
	await inSession(async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: placeOf(session) }), "rename")!;
		await place.renameThing({ thing: news.automation, name: "Morning news" }, ctx);
	});
	await editing(world, news, (ref, ctx) => ref.runNow({}, ctx));
	const inputs = await runsOf(world, session, 2);
	assert.match(JSON.stringify(inputs[1]!.model), /Scheduled task \\"Morning news\\"/);
	// Run now keeps the next slot.
	const ran = await timing(world, news, ({ runs }) => runs === 2, "the second run");
	assert.equal(ran.nextAt, first.nextAt);
	await editing(world, news, (ref, ctx) => ref.pause({}, ctx));
	await timing(world, news, ({ paused }) => paused, "paused");
	await editing(world, news, (ref, ctx) => ref.resume({}, ctx));
	const resumed = await timing(world, news, ({ paused }) => !paused, "resumed");
	assert.equal(resumed.nextAt, first.nextAt);
	await inSession(async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: placeOf(session) }), "move")!;
		await place.removeThing({ thing: news.automation }, ctx);
	});
	await listed(world, (rows) => rows.length === 0, "deleted");
});

/** A code mode answer making the one-off "Reminder", due 1.5 s from when it runs. */
const REMINDER = script(
	`return await ${TOOLS}schedule({ name: 'Reminder', prompt: 'Remind me to call Ann', ` +
		"first: new Date(Date.now() + 1500).toISOString() });",
);

it("runs a one-off once at its time and keeps it done: run now runs it again, resume is refused", async () => {
	// The tests' lead: a one-off may be set half a second ahead (else a minute).
	process.env.AUTOMATION_ONCE_LEAD_MS = "500";
	await sessionsAnswer(world, [REMINDER, "Scheduled.", "Reminder: call Ann.", "Reminder again: call Ann."]);
	const session = await newSession(world, "Reminders");
	const before = Date.now();
	await say(world, session, "Remind me in a bit to call Ann");
	const [input] = await runsOf(world, session, 1);
	const text = JSON.stringify(input!.model);
	assert.match(text, /Scheduled task \\"Reminder\\"/);
	assert.match(text, /one-off task, previous run none/);
	assert.doesNotMatch(text, /every|run 1/);
	const reminder = await named(world, "Reminder");
	const ran = await timing(world, reminder, ({ runs }) => runs === 1, "the one-off's run");
	// Done: no next run, and it ran at its time, not when it was made.
	assert.equal(ran.done, true);
	assert.equal(ran.nextAt, 0);
	assert.equal(ran.lastError, "");
	assert.ok(ran.lastAt >= before + 1500, `ran ${ran.lastAt - before} ms after it was asked for`);
	// The schedule tool's answer said when it runs.
	const entries = await entriesOf(world, session, (all) => all.length > 0, "the schedule tool's answer");
	assert.match(JSON.stringify(entries), /once at 20\d\d-/);
	await editing(world, reminder, (ref, ctx) => ref.runNow({}, ctx));
	await runsOf(world, session, 2);
	const again = await timing(world, reminder, ({ runs }) => runs === 2, "run now on the done one-off");
	assert.equal(again.nextAt, 0);
	await assert.rejects(
		editing(world, reminder, (ref, ctx) => ref.resume({}, ctx)),
		/one-off that ran and is done/,
	);
	await assert.rejects(
		editing(world, reminder, (ref, ctx) => ref.pause({}, ctx)),
		/one-off that ran and is done/,
	);
	// Still done, run twice: nothing ran it by itself.
	assert.equal((await runsOf(world, session, 2)).length, 2);
	const after = await timing(world, reminder, () => true, "the one-off kept");
	assert.deepEqual([after.runs, after.nextAt, after.paused], [2, 0, false]);
});

it("moves a done one-off to a new time, where it runs again, and makes it repeat with an interval", async () => {
	process.env.AUTOMATION_ONCE_LEAD_MS = "500";
	const mine = `(await ${TOOLS}list({})).schedules[0].schedule`;
	// The scheduled runs only report; a person's turns move the one-off and then make it repeat.
	await sessionsAnswer(world, [
		REMINDER,
		"Scheduled.",
		"Reminder: call Ann.",
		script(`return await ${TOOLS}change({ schedule: ${mine}, next: new Date(Date.now() + 1500).toISOString() });`),
		"Moved.",
		"Reminder again: call Ann.",
		script(`return await ${TOOLS}change({ schedule: ${mine}, every: '1h', name: 'Call Ann' });`),
		"Repeats now.",
	]);
	const session = await newSession(world, "Reminders");
	await say(world, session, "Remind me in a bit to call Ann");
	await runsOf(world, session, 1);
	await say(world, session, "Move it a little later");
	await entriesOf(world, session, (all) => JSON.stringify(all).includes("Moved."), "the move");
	await runsOf(world, session, 2);
	const before = Date.now();
	await say(world, session, "Make it hourly and call it Call Ann");
	const entries = await entriesOf(
		world,
		session,
		(all) => JSON.stringify(all).includes("Repeats now."),
		"the agent's last answer",
	);
	const call = await named(world, "Call Ann");
	const repeating = await timing(world, call, ({ every }) => every === 60, "the one-off repeating");
	assert.equal(repeating.runs, 2);
	assert.ok(repeating.nextAt > before + 58 * MINUTE, `nextAt ${repeating.nextAt}`);
	assert.match(JSON.stringify(entries), /every 1h/);
});

it("answers every tool as before: pause, resume, run, list and remove on the session's own", async () => {
	await sessionsAnswer(world, [
		script(
			`const made = await ${TOOLS}schedule({ name: 'Audit', prompt: 'Audit it', every: '1d' });\n` +
				`const one = { schedule: made.schedule };\n` +
				`const paused = await ${TOOLS}pause(one);\nconst resumed = await ${TOOLS}resume(one);\n` +
				`const listed = await ${TOOLS}list({});\nawait ${TOOLS}remove(one);\n` +
				`const left = await ${TOOLS}list({});\n` +
				"return JSON.stringify([made.when, made.prompt, paused.paused, resumed.paused, listed.schedules.length, " +
				"listed.schedules[0].name, left.schedules.length]);",
		),
		"Done.",
	]);
	const session = await newSession(world, "Audits");
	await say(world, session, "Try the tools");
	const entries = await entriesOf(world, session, (all) => JSON.stringify(all).includes("Done."), "the answer");
	const text = JSON.stringify(entries).replaceAll("\\", "");
	assert.ok(text.includes('["every 1d","Audit it",true,false,1,"Audit",0]'), text);
});

it("holds a session to 20 automations, also when a script makes more at once", async () => {
	await sessionsAnswer(world, [
		script(
			"const made = await Promise.allSettled(Array.from({ length: 25 }, (_, at) => " +
				`${TOOLS}schedule({ name: 'Job ' + at, prompt: 'Do it', every: '1d' })));\n` +
				"return made.filter((one) => one.status === 'fulfilled').length + ' made; ' + " +
				"made.find((one) => one.status === 'rejected').reason.message;",
		),
		"Done.",
	]);
	const session = await newSession(world, "Busy");
	await say(world, session, "Make many");
	const entries = await entriesOf(world, session, (all) => JSON.stringify(all).includes("Done."), "the answer");
	assert.match(JSON.stringify(entries), /20 made; [^"]*has 20 schedules already/);
	assert.equal((await listed(world, (rows) => rows.length === 20, "the 20")).length, 20);
});

it("wakes the session it lives in: moved to another, that one; in no session, none", async () => {
	await sessionsAnswer(world, ["Report."]);
	const first = await newSession(world, "First");
	const second = await newSession(world, "Second");
	const made = await as(world, world.owner, async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: placeOf(first) }), "make")!;
		const input = { task: "Look around", every: 60 };
		return place.makeThing({ kind: AutomationKind.name, name: "Look", input }, ctx);
	});
	await as(world, world.owner, async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: placeOf(second) }), "move")!;
		await place.moveThing({ thing: made.thing, from: placeOf(first) }, ctx);
	});
	const look = await named(world, "Look");
	assert.equal(look.place, second);
	await editing(world, look, (ref, ctx) => ref.runNow({}, ctx));
	await runsOf(world, second, 1);
	assert.equal(runsIn(await entriesOf(world, first, () => true, "the first session")).length, 0);
	// In a place that is no session it stays, runs nowhere and says why.
	await as(world, world.owner, async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: world.pi }), "move")!;
		await place.moveThing({ thing: made.thing, from: placeOf(second) }, ctx);
	});
	const out = await named(world, "Look");
	assert.equal(out.place, world.pi);
	await editing(world, out, async (ref, ctx) => {
		await until(ref.wakes, (wakes) => !wakes, within("wakes nobody", ctx));
		await ref.runNow({}, ctx);
	});
	const failed = await timing(world, out, ({ runs }) => runs === 2, "the run in no session");
	assert.match(failed.lastError, /no session/);
});

it("skips a run due while its session is archived, says so once it is back, and goes on", async () => {
	await sessionsAnswer(world, ["Report."]);
	const session = await newSession(world, "Away");
	const first = epochOf(Date.now() + 1_000);
	const { thing } = await as(world, world.owner, async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: placeOf(session) }), "make")!;
		const input = { task: "Look around", every: 60, first };
		return place.makeThing({ kind: AutomationKind.name, name: "Look", input }, ctx);
	});
	const things = await thingsStore(world.t.host, context);
	await things.setArchived({ parent: world.pi, workspace: placeOf(session), archived: true }, context);
	assert.equal((await listed(world, () => true, "the overview")).length, 0);
	// No holder sees an archived thing: the store alone tells that the slot passed.
	await world.t.host.root(async (ctx) => {
		const store = await ctx.get(AutomationStore, {});
		const automations = [ids.thing(thing, AutomationKind)];
		while ((await store.ofThings({ automations }, ctx))[0]!.runs === 0) await sleep(20, ctx);
	}, context);
	await things.setArchived({ parent: world.pi, workspace: placeOf(session), archived: false }, context);
	const look = await named(world, "Look");
	const skipped = await timing(world, look, () => true, "its timing");
	assert.deepEqual([skipped.runs, skipped.lastError], [1, "the session is archived"]);
	assert.equal(skipped.nextAt, first + 60 * MINUTE);
	assert.equal(runsIn(await entriesOf(world, session, () => true, "the session")).length, 0);
	await editing(world, look, (ref, ctx) => ref.runNow({}, ctx));
	await runsOf(world, session, 1);
	assert.equal((await timing(world, look, ({ runs }) => runs === 2, "a run now")).lastError, "");
});

it("is made in a session only, by an Editor; a Viewer sees it and changes nothing", async () => {
	await sessionsAnswer(world, ["Report."]);
	const session = await newSession(world, "Desk");
	const input = { task: "Look around", every: 60 };
	const make = (who: typeof world.owner, workspace: typeof world.pi) =>
		as(world, who, async (ctx) => {
			const place = await ctx.get(Workspace, { workspace });
			const making = withTicks(place, "make");
			if (making === undefined) throw new Error("makes nothing here");
			return making.makeThing({ kind: AutomationKind.name, name: "Look", input }, ctx);
		});
	await assert.rejects(make(world.owner, world.pi), /lives in a session/);
	const ann = await person(world.t, { name: "Ann", in: [placeOf(session)], role: "editor" }, context);
	const vic = await person(world.t, { name: "Vic", in: [placeOf(session)], role: "viewer" }, context);
	await assert.rejects(make(vic, placeOf(session)), /makes nothing here|things:/);
	await make(ann, placeOf(session));
	const look = await named(world, "Look");
	const at = { workspace: look.place, thing: look.automation };
	await as(world, vic, async (ctx) => {
		const ref = await ctx.get(AutomationKind.contract, at);
		assert.equal(withTicks(ref, "read")!.task.value, "Look around");
		assert.equal(withTicks(ref, "edit"), undefined);
	});
	// The overview over all sessions is the owners'.
	await assert.rejects(listed({ ...world, owner: ann }, () => true, "the overview"));
});

it("keeps another session's agent off a schedule: unknown to it, unchanged", async () => {
	await sessionsAnswer(world, FIRST_SCRIPT);
	const first = await newSession(world, "News desk");
	await say(world, first, "Check the news every hour");
	const news = await named(world, "News");
	await timing(world, news, ({ runs }) => runs === 1, "the first run");
	await sessionsAnswer(world, [
		script(
			`try { await ${TOOLS}pause({ schedule: ${JSON.stringify(news.automation)} }); return 'paused'; } ` +
				"catch (error) { return 'refused: ' + error.message; }",
		),
		"Done.",
	]);
	const second = await newSession(world, "Elsewhere");
	await say(world, second, "Pause the news");
	const entries = await entriesOf(
		world,
		second,
		(all) => all.some((entry) => entry.kind === "pi.assistant" && JSON.stringify(entry.model).includes("Done.")),
		"the second agent's answer",
	);
	assert.match(JSON.stringify(entries), /refused: [^"]*no schedule/);
	assert.equal((await timing(world, news, () => true, "the schedule")).paused, false);
});
