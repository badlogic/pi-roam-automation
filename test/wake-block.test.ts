// Scheduled runs can't schedule: a run with an automation input and no person's input refuses writes; otherwise the
// walk skips agent/subagent and authorless entries to the newest other input. Tests cover direct scheduled runs,
// person inputs, handoff/compaction/restart, subagent reports, ask+withdraw, other plugins and people asking.

import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	epochOf,
	type PersonId,
	type PluginName,
	type SessionId,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	type InputAuthor,
	inputAuthor,
} from "@earendil-works/pi-roam/v1/harness";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner as machineOwner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { type AutomationId, AutomationKind } from "../contract.ts";
import {
	as,
	entriesOf,
	listed,
	MINUTE,
	named,
	newSession,
	piOf,
	placeOf,
	pluginCopy,
	runsOf,
	say,
	script,
	sessionsAnswer,
	TOOLS,
	timing,
	type World,
} from "./world.ts";

const AUTHOR = { kind: "plugin" as const, plugin: "badlogic.automation" as PluginName, name: "Schedule: Test" };
const REPORT = {
	kind: "subagent" as const,
	conversation: "19" as ConversationKey,
	name: "Worker",
	outcome: "answered" as const,
};
const PLUGINS = new URL("../node_modules/@earendil-works/pi-roam/plugins/", import.meta.url);
const CONTEXT_PLUGIN = fileURLToPath(new URL("context/", PLUGINS));
const SUBAGENTS_PLUGIN = fileURLToPath(new URL("subagents/", PLUGINS));

let world: World;
let plugin: string;

beforeEach(async () => {
	plugin = await pluginCopy();
	const t = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	world = { t, owner: await machineOwner(t, context), pi: await piOf(t) };
});

afterEach(async () => {
	const errors = world.t.errors;
	await world.t.close(context);
	await rm(plugin, { recursive: true, force: true });
	assert.deepEqual(errors, []);
});

/** Makes an automation in `session` as the owner. */
async function make(
	session: SessionId,
	name: string,
	input: { task: string; every: number; first?: EpochMs },
): Promise<AutomationId> {
	const made = await as(world, world.owner, async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: placeOf(session) }), "make")!;
		return place.makeThing({ kind: AutomationKind.name, name, input }, ctx);
	});
	return made.thing as unknown as AutomationId;
}

/** An input author a test can send as: an automation plugin, another agent or the owner (a subagent report is not sent here). */
type Author =
	| { kind: "plugin"; plugin: PluginName; name: string }
	| { kind: "agent"; session: SessionId; name: string }
	| { kind: "person"; person: PersonId; name: string };

/** Sends `text` as `author` in `session` through SessionControl. */
async function sendAs(
	session: SessionId,
	author: Author,
	text: string,
	requestId: string,
	whenBusy: "steer" | "followUp" = "followUp",
): Promise<void> {
	await world.t.host.root(async (ctx) => {
		await (await ctx.get(SessionControl, { session })).send(
			{ text, author: author as never, requestId, whenBusy },
			ctx,
		);
	}, context);
}

/** Waits until `h.results()` has a tool result for which `test` holds. */
async function waitResult(h: TestHarness, test: (text: string) => boolean): Promise<readonly { text: string }[]> {
	const deadline = Date.now() + 5000;
	for (;;) {
		const results = h.results();
		if (results.some((result) => test(result.text))) return results;
		if (Date.now() >= deadline) throw new Error("the result did not arrive");
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}

/** Submits one input to `h`'s main conversation and waits for its run to settle. */
async function submit(h: TestHarness, input: { text: string; requestId: string; author: InputAuthor }): Promise<void> {
	const harness = await h.harness(context);
	const id = await harness.submit(undefined, input, context);
	await (await harness.durable.submission(id, context))!.wait(context);
}

/** All entries of root conversation "1" in `h`. */
async function harnessEntries(h: TestHarness): Promise<readonly { kind: string }[]> {
	const open = await h.harness(context);
	const conversation = await open.durable.conversation(conversationId("1" as ConversationKey), context);
	return (await conversation!.entries({ order: "descending" }, 100, undefined, context)).items;
}

/** A model answer making one codemode call. */
function codeCall(code: string) {
	return fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
}

/** A model answer with words. */
function sayText(text: string) {
	return fauxAssistantMessage([fauxText(text)]);
}

/** The text of `entries`, unescaped. */
function textOf(entries: readonly unknown[]): string {
	return JSON.stringify(entries).replaceAll("\\", "");
}

/** Code for a script trying one schedule tool call, returning what it answered or the refusal. */
const TRY_CODE =
	`try { await ${TOOLS}schedule({ name: 'Joined', prompt: 'x', every: '1d' }); return 'allowed'; } ` +
	"catch (error) { return 'refused: ' + error.message; }";

/** A script answer trying one schedule tool call. */
const TRY_SCHEDULE = script(TRY_CODE);

it("refuses schedule, change, resume and run in a scheduled run, while list, pause and remove still work", async () => {
	const actions = script(
		`const all = (await ${TOOLS}list({})).schedules;\n` +
			"const main = all.find((s) => s.name === 'Main'); const other = all.find((s) => s.name === 'Other');\n" +
			"const out = [];\n" +
			`const attempt = async (label, fn) => { try { await fn(); out.push(label + ': ok'); } catch (e) { out.push(label + ': ' + e.message); } };\n` +
			`await attempt('schedule', () => ${TOOLS}schedule({ name: 'Nope', prompt: 'x', every: '1d' }));\n` +
			`await attempt('change', () => ${TOOLS}change({ schedule: main.schedule, next: new Date(Date.now() + 120000).toISOString() }));\n` +
			`await attempt('resume', () => ${TOOLS}resume({ schedule: main.schedule }));\n` +
			`await attempt('run', () => ${TOOLS}run({ schedule: other.schedule }));\n` +
			`await attempt('list', () => ${TOOLS}list({}));\n` +
			`await attempt('pause', () => ${TOOLS}pause({ schedule: main.schedule }));\n` +
			`await attempt('remove', () => ${TOOLS}remove({ schedule: other.schedule }));\n` +
			"return out.join('\\n');",
	);
	await sessionsAnswer(world, [actions, "Done."]);
	const session = await newSession(world, "Scheduled desk");
	await make(session, "Other", { task: "Other", every: 60, first: epochOf(Date.now() + 60 * MINUTE) });
	await make(session, "Main", { task: "Main", every: 15, first: epochOf(Date.now() - 1000) });
	await runsOf(world, session, 1);
	const entries = await entriesOf(world, session, (all) => JSON.stringify(all).includes("Done."), "the answer");
	const text = textOf(entries);
	for (const label of ["schedule", "change", "resume", "run"])
		assert.match(text, new RegExp(`${label}: automation: this run comes from a schedule`));
	assert.match(text, /no person has asked since/);
	for (const label of ["list", "pause", "remove"]) assert.match(text, new RegExp(`${label}: ok`));
	const rows = await listed(world, (all) => all.length === 1, "only Main left");
	assert.equal(rows[0]!.name, "Main");
	const main = await timing(world, rows[0]!, () => true, "Main timing");
	assert.deepEqual([main.paused, main.runs, main.lastError], [true, 1, ""]);
});

it("allows a scheduled input joined into a person's queued run, even when the person's input is first", async () => {
	const loop = script("await tools.bash({ command: 'sleep 0.6' }); return 'waited';");
	await sessionsAnswer(world, [loop, "Person done.", TRY_SCHEDULE, "Joined done."]);
	const session = await newSession(world, "Join desk");
	await say(world, session, "start");
	// Queue a person follow-up first, then the scheduled input behind the live person run.
	await say(world, session, "person follow up");
	await sendAs(session, { kind: "plugin", plugin: AUTHOR.plugin, name: AUTHOR.name }, "Scheduled task", "join-1");
	const entries = await entriesOf(world, session, (all) => JSON.stringify(all).includes("Joined done."), "the answer");
	assert.match(textOf(entries), /allowed/);
	const authors = entries.flatMap((entry) => {
		const author = inputAuthor(entry);
		return author === undefined ? [] : [author];
	});
	assert.deepEqual(
		authors.map((author) => author.kind),
		["person", "person", "plugin"],
	);
	const rows = await listed(world, (all) => all.length === 1, "the joined schedule");
	assert.equal(rows[0]!.name, "Joined");
});

it("allows a person's steered input in a running scheduled run", async () => {
	const loop = script("await tools.bash({ command: 'sleep 1' }); return 'waited';");
	await sessionsAnswer(world, [loop, TRY_SCHEDULE, "Steered done."]);
	const session = await newSession(world, "Steer desk");
	await sendAs(session, { kind: "plugin", plugin: AUTHOR.plugin, name: AUTHOR.name }, "Scheduled task", "steer-1");
	await entriesOf(world, session, (all) => JSON.stringify(all).includes("sleep 1"), "the tool call");
	await sendAs(
		session,
		{ kind: "person", person: world.owner.person, name: world.owner.name },
		"person steers",
		"steer-person",
		"steer",
	);
	const entries = await entriesOf(
		world,
		session,
		(all) => JSON.stringify(all).includes("Steered done."),
		"the answer",
	);
	assert.match(textOf(entries), /allowed/);
	const kinds = entries.flatMap((entry) => {
		const author = inputAuthor(entry);
		return author === undefined ? [] : [author.kind];
	});
	assert.deepEqual(kinds.sort(), ["person", "plugin"]);
	assert.equal((await named(world, "Joined")).place, session);
});

it("still refuses a scheduled run joined by agent and plugin inputs", async () => {
	const loop = script("await tools.bash({ command: 'sleep 1' }); return 'waited';");
	await sessionsAnswer(world, [loop, TRY_SCHEDULE, "Mixed done."]);
	const other = await newSession(world, "Other desk");
	const session = await newSession(world, "Mixed desk");
	await sendAs(session, { kind: "plugin", plugin: AUTHOR.plugin, name: AUTHOR.name }, "Scheduled task", "mixed-1");
	await entriesOf(world, session, (all) => JSON.stringify(all).includes("sleep 1"), "the tool call");
	await sendAs(session, { kind: "agent", session: other, name: "Other" }, "agent steers", "mixed-agent", "steer");
	await sendAs(
		session,
		{ kind: "plugin", plugin: "other.plugin" as PluginName, name: "Webhook" },
		"plugin steers",
		"mixed-plugin",
		"steer",
	);
	const entries = await entriesOf(world, session, (all) => JSON.stringify(all).includes("Mixed done."), "the answer");
	assert.match(textOf(entries), /refused: automation: this run comes from a schedule/);
	const kinds = entries.flatMap((entry) => {
		const author = inputAuthor(entry);
		return author === undefined ? [] : [author.kind];
	});
	assert.deepEqual(kinds.sort(), ["agent", "plugin", "plugin"]);
	assert.equal((await listed(world, () => true, "no schedule")).length, 0);
});

it("refuses a subagent's report after a scheduled run, and allows it after a person's input", async () => {
	const spawnCode = "return await tools.pi__subagents__tools__spawn({ name: 'Worker', task: 'Do the work' });";
	const model = async (ctx: { messages: readonly { role: string }[] }) => {
		const text = JSON.stringify(ctx.messages);
		if (text.includes("Do the work") && !text.includes("Scheduled task")) {
			// Let the scheduled run finish before the subagent reports back.
			await new Promise((resolve) => setTimeout(resolve, 800));
			return sayText("Subagent done.");
		}
		if (!text.includes("Subagent done.")) {
			const assistants = ctx.messages.filter(({ role }) => role === "assistant").length;
			return assistants === 0 ? codeCall(spawnCode) : sayText("Scheduled done.");
		}
		const tried = ctx.messages.some(
			(message) => message.role === "assistant" && JSON.stringify(message).includes("Joined"),
		);
		return tried ? sayText("Report done.") : codeCall(TRY_CODE);
	};
	const harnessRun = async (run: (h: TestHarness) => Promise<void>) => {
		const h = await testHarness(world.t, { plugins: [plugin, SUBAGENTS_PLUGIN], settings: "agent thing" }, context);
		try {
			h.respond(Array.from({ length: 10 }, () => model));
			await run(h);
		} finally {
			await h.close(context);
		}
	};
	// After the scheduled run ended: the walk skips the subagent's report and finds the schedule -> refused.
	await harnessRun(async (h) => {
		await submit(h, { text: "Scheduled task", requestId: "sub-1", author: AUTHOR });
		const results = await waitResult(h, (text) =>
			text.includes("refused: automation: this run comes from a schedule"),
		);
		assert.match(
			results.map((result) => result.text).join("\n"),
			/refused: automation: this run comes from a schedule/,
		);
		assert.equal((await listed(world, () => true, "no schedule")).length, 0);
	});
	// After a person's input: the walk skips the report and stops at the person -> allowed.
	await harnessRun(async (h) => {
		await submit(h, { text: "Scheduled task", requestId: "sub-2", author: AUTHOR });
		await submit(h, {
			text: "person in between",
			requestId: "sub-person",
			author: { kind: "person", person: world.owner.person, name: world.owner.name },
		});
		await waitResult(h, (text) => text.includes("allowed"));
		assert.equal((await named(world, "Joined")).place, h.session);
	});
});

it("keeps a scheduled origin through handoff, compaction and restart before a subagent report", async () => {
	// Handoff: the reset entry is skipped by the walk; the agent's input is skipped as an agent.
	{
		const h = await testHarness(world.t, { plugins: [plugin, CONTEXT_PLUGIN] }, context);
		try {
			h.respond([
				sayText("Scheduled done."),
				fauxAssistantMessage([fauxToolCall("handoff", { text: "fresh context" })], { stopReason: "toolUse" }),
				sayText("Handed off."),
				codeCall(TRY_CODE),
				sayText("Report done."),
			]);
			await submit(h, { text: "Scheduled task", requestId: "handoff-sched", author: AUTHOR });
			await submit(h, {
				text: "agent note",
				requestId: "handoff-agent",
				author: { kind: "agent", session: h.session, name: "Other" },
			});
			assert.ok((await harnessEntries(h)).some((entry) => entry.kind === "pi.reset"));
			await submit(h, { text: "Subagent report", requestId: "handoff-report", author: REPORT });
			assert.match(
				h
					.results()
					.map((result) => result.text)
					.join("\n"),
				/refused: automation: this run comes from a schedule/,
			);
			assert.equal((await listed(world, () => true, "no schedule")).length, 0);
		} finally {
			await h.close(context);
		}
	}
	// Compaction: the summary entry is skipped by the walk, even though it is a user message.
	{
		const h = await testHarness(world.t, { plugins: [plugin] }, context);
		try {
			h.respond([
				sayText("Scheduled done."),
				sayText("Big done."),
				sayText("Earlier summary."),
				codeCall(TRY_CODE),
				sayText("Report done."),
			]);
			await submit(h, { text: "Scheduled task", requestId: "compact-sched", author: AUTHOR });
			await submit(h, {
				text: "x".repeat(90_000),
				requestId: "compact-agent",
				author: { kind: "agent", session: h.session, name: "Other" },
			});
			const open = await h.harness(context);
			const conversation = await open.durable.conversation(conversationId("1" as ConversationKey), context);
			const task = await conversation!.compact(undefined, context);
			const { state } = await open.durable.waitForTask(task, context);
			assert.equal(state.outcome.status, "completed");
			assert.ok((await harnessEntries(h)).some((entry) => entry.kind === "pi.compaction"));
			await submit(h, { text: "Subagent report", requestId: "compact-report", author: REPORT });
			assert.match(
				h
					.results()
					.map((result) => result.text)
					.join("\n"),
				/refused: automation: this run comes from a schedule/,
			);
			assert.equal((await listed(world, () => true, "no schedule")).length, 0);
		} finally {
			await h.close(context);
		}
	}
	// Restart: the transcript and its scheduled input persisted across the worker restart.
	{
		const h = await testHarness(world.t, { plugins: [plugin] }, context);
		try {
			h.respond([sayText("Scheduled done."), codeCall(TRY_CODE), sayText("Report done.")]);
			await submit(h, { text: "Scheduled task", requestId: "restart-sched", author: AUTHOR });
			await h.restart(context);
			await submit(h, { text: "Subagent report", requestId: "restart-report", author: REPORT });
			assert.match(
				h
					.results()
					.map((result) => result.text)
					.join("\n"),
				/refused: automation: this run comes from a schedule/,
			);
			assert.equal((await listed(world, () => true, "no schedule")).length, 0);
		} finally {
			await h.close(context);
		}
	}
});

it("allows another plugin's run with no schedule before it", async () => {
	await sessionsAnswer(world, [TRY_SCHEDULE, "Plugin done."]);
	const session = await newSession(world, "Webhook desk");
	await sendAs(
		session,
		{ kind: "plugin", plugin: "discord.plugin" as PluginName, name: "Discord" },
		"news",
		"other-plugin-1",
	);
	const entries = await entriesOf(world, session, (all) => JSON.stringify(all).includes("Plugin done."), "the answer");
	assert.match(textOf(entries), /allowed/);
	assert.equal((await named(world, "Joined")).place, session);
});

it("refuses schedule writes after ask then withdraw in a scheduled run", async () => {
	const asked = script(
		"const asked = await tools.pi__things__workspace__ask({ question: 'Proceed?', why: 'check' });\n" +
			"await tools.pi__things__workspace__withdraw({ request: asked.request });\n" +
			"return asked.request;",
	);
	await sessionsAnswer(world, [asked, "Scheduled done.", TRY_SCHEDULE, "Notice done."]);
	const session = await newSession(world, "Ask desk");
	await sendAs(session, { kind: "plugin", plugin: AUTHOR.plugin, name: AUTHOR.name }, "Scheduled task", "ask-1");
	const entries = await entriesOf(
		world,
		session,
		(all) => JSON.stringify(all).includes("Notice done."),
		"the notice answer",
	);
	assert.match(textOf(entries), /refused: automation: this run comes from a schedule/);
	assert.equal((await listed(world, () => true, "no schedule")).length, 0);
});
