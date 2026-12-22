// The plugin end to end: a real Pi Roam server with this plugin and a faux model. A session's agent schedules a task
// due at once with its tools; the server sends the task to the session as the plugin's input, the agent answers it,
// and the schedule moves to its next slot. The owners' overview lists it and runs, pauses, resumes and deletes it; a
// person who is no owner is refused; another session's agent can't touch it. One server per case.

import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { AutomationOverview, type ScheduleRow } from "../own.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const MINUTE = 60_000;

/**
 * The plugin's own files in a folder of their own: the repository can't be a test server's plugin, as Pi Roam's
 * built-in plugins under its `node_modules` would lie inside it.
 */
async function pluginCopy(): Promise<string> {
	const copy = await mkdtemp(join(tmpdir(), "automation-plugin-"));
	for (const name of await readdir(ROOT))
		if (/\.(ts|tsx|json|md)$/.test(name) && name !== "package-lock.json")
			await cp(join(ROOT, name), join(copy, name));
	return copy;
}

/** A code mode answer running `code`. */
function script(code: string): string {
	return callAnswer("codemode", { code });
}

/** The first session's agent: schedules "News" every hour, due a minute ago, then answers each run. */
const FIRST_SCRIPT = [
	script(
		"return await tools.badlogic__automation__tools__schedule({ name: 'News', prompt: 'Check the news', " +
			"every: '1h', first: new Date(Date.now() - 60000).toISOString() });",
	),
	"Scheduled.",
	"Report: nothing new.",
];

let t: TestServer;
let owner: PagePerson;
let pi: WorkspaceId;
let plugin: string;

/** Runs `fn` as `who`, over a link signed in as them. */
async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

/** New sessions in Pi start on a faux model answering `script`. */
async function sessionsAnswer(script: readonly string[]): Promise<void> {
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script }, context);
	const defaults = await until(
		(await t.host.get(OneThing, { kind: SessionDefaultsKind.name }, context)).thing,
		(id) => id !== "",
		within("Pi's session defaults", context),
	);
	await as(owner, async (ctx) => {
		const ref = await ctx.get(SessionDefaultsKind.contract, {
			workspace: pi,
			thing: ids.thing(defaults, SessionDefaultsKind),
		});
		await withTicks(ref, "edit")!.setFields(
			{ model: { provider, model: ids.model("faux-1"), thinking: "off" } },
			ctx,
		);
	});
}

/** A new session in Pi, made by the owner. */
function newSession(name: string): Promise<SessionId> {
	return t.host.root(async (ctx) => {
		const { workspace } = await makeWorkspace(
			await ctx.get(Things, {}),
			SessionWorkspace,
			{ workspace: pi, name, input: {}, by: { kind: "person", person: owner.person } },
			ctx,
		);
		return sessionOf(workspace);
	}, context);
}

/** Runs `fn` on session `session`'s main conversation, as the owner. */
function onMain<T>(
	session: SessionId,
	fn: (feed: Awaited<ReturnType<typeof mainFeed>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return as(owner, async (ctx) => fn(await mainFeed(session, ctx), ctx));
}

/** Session `session`'s main conversation. */
async function mainFeed(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("A's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("A's main", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** Sends `text` to session `session`'s agent as the owner. */
function say(session: SessionId, text: string): Promise<void> {
	return onMain(session, async (feed, ctx) => {
		await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
	});
}

/** Waits until session `session`'s main conversation holds `count` inputs from the plugin, each answered. */
function pluginInputs(session: SessionId, count: number): Promise<readonly EntryRecord[]> {
	return onMain(session, async (feed, ctx) => {
		const read = withTicks(feed, "read")!;
		const ofPlugin = (view: ConversationView | null) =>
			(view?.entries ?? []).filter((entry) => {
				const author = inputAuthor(entry);
				return author?.kind === "plugin" && author.plugin === "badlogic.automation";
			});
		const view = (await until(
			read.view,
			(value) => {
				const view = value as ConversationView | null;
				const inputs = ofPlugin(view);
				const last = view?.entries.at(-1);
				return inputs.length >= count && last?.kind === "pi.assistant";
			},
			within(`${count} runs`, ctx),
		)) as ConversationView | null;
		return ofPlugin(view);
	});
}

/** The owners' overview's rows, once `test` holds. */
function overview(test: (rows: readonly ScheduleRow[]) => boolean, what: string): Promise<readonly ScheduleRow[]> {
	return as(owner, async (ctx) => {
		const ref = await ctx.get(AutomationOverview, {});
		return (await until(ref.schedules, (value) => test(value.rows), within(what, ctx))).rows;
	});
}

beforeEach(async () => {
	plugin = await pluginCopy();
	t = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
});

afterEach(async () => {
	await t?.close(context);
	if (plugin !== undefined) await rm(plugin, { recursive: true, force: true });
});

it("runs a schedule the agent made: its task reaches the session as the plugin's input, then its next slot", async () => {
	await sessionsAnswer(FIRST_SCRIPT);
	const session = await newSession("News desk");
	const before = Date.now();
	await say(session, "Check the news every hour");
	const [input] = await pluginInputs(session, 1);
	const text = JSON.stringify(input!.model);
	assert.match(text, /Scheduled task \\"News\\"/);
	assert.match(text, /Check the news/);
	assert.match(text, /run 1, previous run none/);
	const [row] = await overview((rows) => rows[0]?.runs === 1, "the run written");
	assert.equal(row!.session, session);
	assert.equal(row!.lastError, "");
	// Due a minute before it was made: the next slot is that slot plus one hour.
	assert.ok(row!.nextAt > before + 58 * MINUTE && row!.nextAt < Date.now() + 60 * MINUTE, `nextAt ${row!.nextAt}`);
});

it("lets the owners run, pause, resume and delete any schedule", async () => {
	await sessionsAnswer(FIRST_SCRIPT);
	const session = await newSession("News desk");
	await say(session, "Check the news every hour");
	const [row] = await overview((rows) => rows[0]?.runs === 1, "the first run");
	const schedule = row!.schedule;
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).run({ schedule }, ctx));
	await pluginInputs(session, 2);
	// Run now keeps the next slot.
	const [ran] = await overview((rows) => rows[0]?.runs === 2, "the second run");
	assert.equal(ran!.nextAt, row!.nextAt);
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).pause({ schedule }, ctx));
	await overview((rows) => rows[0]?.paused === true, "paused");
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).resume({ schedule }, ctx));
	const [resumed] = await overview((rows) => rows[0]?.paused === false, "resumed");
	assert.equal(resumed!.nextAt, row!.nextAt);
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).remove({ schedule }, ctx));
	await overview((rows) => rows.length === 0, "deleted");
});

it("refuses the overview to a person who is no owner", async () => {
	const ann = await person(t, { name: "Ann", in: [pi], role: "admin" }, context);
	await assert.rejects(
		as(ann, async (ctx) => {
			const ref = await ctx.get(AutomationOverview, {});
			await until(ref.schedules, () => true, within("the overview", ctx));
		}),
	);
});

it("keeps another session's agent off a schedule: unknown to it, unchanged", async () => {
	await sessionsAnswer(FIRST_SCRIPT);
	const first = await newSession("News desk");
	await say(first, "Check the news every hour");
	const [row] = await overview((rows) => rows[0]?.runs === 1, "the first run");
	await sessionsAnswer([
		script(
			"try { await tools.badlogic__automation__tools__pause({ schedule: " +
				`${JSON.stringify(row!.schedule)} }); return 'paused'; } catch (error) { return 'refused: ' + error.message; }`,
		),
		"Done.",
	]);
	const second = await newSession("Elsewhere");
	await say(second, "Pause the news");
	const answered = await onMain(second, async (feed, ctx) => {
		const read = withTicks(feed, "read")!;
		return (await until(
			read.view,
			(value) =>
				(value as ConversationView | null)?.entries.some(
					(entry) => entry.kind === "pi.assistant" && JSON.stringify(entry.model).includes("Done."),
				) ?? false,
			within("the second agent's answer", ctx),
		)) as ConversationView | null;
	});
	assert.match(JSON.stringify(answered?.entries), /refused: [^"]*no schedule/);
	const [after] = await overview((rows) => rows.length === 1, "the schedule");
	assert.equal(after!.paused, false);
});
