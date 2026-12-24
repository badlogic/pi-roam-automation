// What the plugin's end-to-end tests share: a copy of the plugin a test server loads, sessions whose agents answer a
// script on a faux model, and the automations and a session's transcript read as the owner.

import { cp, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	SelectionList,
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
	type PagePerson,
	type TestServer,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { type AutomationId, AutomationKind, Automations, type Timing } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

export const MINUTE = 60_000;

/** The tools' names in a script, up to their verb. */
export const TOOLS = "tools.badlogic__automation__tools__";

/**
 * The plugin's own files in a folder of their own: the repository can't be a test server's plugin, as Pi Roam's
 * built-in plugins under its `node_modules` would lie inside it.
 */
export async function pluginCopy(): Promise<string> {
	const copy = await mkdtemp(join(tmpdir(), "automation-plugin-"));
	for (const name of await readdir(ROOT))
		if (/\.(ts|tsx|css|json|md)$/.test(name) && name !== "package-lock.json")
			await cp(join(ROOT, name), join(copy, name));
	return copy;
}

/** A code mode answer running `code`. */
export function script(code: string): string {
	return callAnswer("codemode", { code });
}

/** A test's server, its owner and its Pi. */
export type World = { readonly t: TestServer; readonly owner: PagePerson; readonly pi: WorkspaceId };

/** The Pi's root place. */
export function piOf(t: TestServer): Promise<WorkspaceId> {
	return t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
}

/** Runs `fn` as `who`, over a link signed in as them. */
export async function as<T>({ t }: World, who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

/** New sessions in Pi start on a faux model answering `answers`. */
export async function sessionsAnswer(world: World, answers: readonly string[]): Promise<void> {
	const { t, owner, pi } = world;
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: answers }, context);
	const defaults = await until(
		(await t.host.get(OneThing, { kind: SessionDefaultsKind.name }, context)).thing,
		(id) => id !== "",
		within("Pi's session defaults", context),
	);
	await as(world, owner, async (ctx) => {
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
export function newSession({ t, owner, pi }: World, name: string): Promise<SessionId> {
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

/** Session `session` as the workspace it is, by the same id. */
export function placeOf(session: SessionId): WorkspaceId {
	return session as unknown as WorkspaceId;
}

/** Runs `fn` on session `session`'s main conversation, as the owner. */
function onMain<T>(
	world: World,
	session: SessionId,
	fn: (feed: Awaited<ReturnType<typeof mainFeed>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return as(world, world.owner, async (ctx) => fn(await mainFeed(session, ctx), ctx));
}

/** Session `session`'s main conversation. */
async function mainFeed(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: placeOf(session), kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: placeOf(session), thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the agent's main", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** Sends `text` to session `session`'s agent as the owner. */
export function say(world: World, session: SessionId, text: string): Promise<void> {
	return onMain(world, session, async (feed, ctx) => {
		await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
	});
}

/** Session `session`'s main conversation once `test` holds of its entries. */
export function entriesOf(
	world: World,
	session: SessionId,
	test: (entries: readonly EntryRecord[]) => boolean,
	what: string,
): Promise<readonly EntryRecord[]> {
	return onMain(world, session, async (feed, ctx) => {
		const view = (await until(
			withTicks(feed, "read")!.view,
			(value) => test((value as ConversationView | null)?.entries ?? []),
			within(what, ctx),
		)) as ConversationView | null;
		return view?.entries ?? [];
	});
}

/** The inputs among `entries` this plugin sent. */
export function runsIn(entries: readonly EntryRecord[]): readonly EntryRecord[] {
	return entries.filter((entry) => {
		const author = inputAuthor(entry);
		return author?.kind === "plugin" && author.plugin === "badlogic.automation";
	});
}

/** Waits until session `session`'s main conversation holds `count` inputs from the plugin, each answered. */
export async function runsOf(world: World, session: SessionId, count: number): Promise<readonly EntryRecord[]> {
	const entries = await entriesOf(
		world,
		session,
		(all) => runsIn(all).length >= count && all.at(-1)?.kind === "pi.assistant",
		`${count} runs`,
	);
	return runsIn(entries);
}

/** An automation as its row in the owners' overview names it: its thing, its name and where it lives. */
export type Listed = { readonly automation: AutomationId; readonly name: string; readonly place: WorkspaceId };

/** The owners' overview's rows (the Selection the rail lists), once `test` holds of them. */
export function listed(
	world: World,
	test: (rows: readonly Listed[]) => boolean,
	what: string,
): Promise<readonly Listed[]> {
	return as(world, world.owner, async (ctx) => {
		const list = await ctx.get(SelectionList, {
			screen: "test",
			selection: Automations.name,
			workspace: PI_WORKSPACE,
		});
		// The Selection's rows are automations.
		const rowsOf = (rows: readonly { row: string; name: string; parent: WorkspaceId }[]) =>
			rows.map(({ row, name, parent }) => ({ automation: row as AutomationId, name, place: parent }));
		return rowsOf((await until(list.list, ({ rows }) => test(rowsOf(rows)), within(what, ctx))).rows);
	});
}

/** The one automation named `name`, once it is listed. */
export async function named(world: World, name: string): Promise<Listed> {
	const rows = await listed(world, (rows) => rows.some((row) => row.name === name), `automation ${name}`);
	return rows.find((row) => row.name === name)!;
}

/** Automation `at`'s timing, read as the owner, once `test` holds of it. */
export function timing(world: World, at: Listed, test: (timing: Timing) => boolean, what: string): Promise<Timing> {
	return editing(world, at, (ref, ctx) => until(ref.timing, test, within(what, ctx)));
}

/** Runs `fn` on automation `at` as the owner. */
export function editing<T>(
	world: World,
	at: Listed,
	fn: (ref: Awaited<ReturnType<typeof editor>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return as(world, world.owner, async (ctx) => fn(await editor(at, ctx), ctx));
}

/** Automation `at` with its Edit. */
async function editor({ automation, place }: Listed, ctx: Ctx<PiRoamPrincipal>) {
	return withTicks(await ctx.get(AutomationKind.contract, { workspace: place, thing: automation }), "edit")!;
}
