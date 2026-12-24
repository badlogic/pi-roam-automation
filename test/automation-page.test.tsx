// An automation on the page, on stand-ins: its Settings part for an Editor (each control calls its method: an interval
// picked, a time once the field is left, the pause switch, Run now, the task in its sheet), read only for a Viewer; its
// status line's words; and its make form (ready with a task, an interval and a time, named by the task's first line;
// outside a session it only says where one belongs). In a browser on a real server: `shots.test.ts`.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	constant,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	epochOf,
	type InputOf,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn } from "@earendil-works/pi-roam/v1/testing/page";
import { type MakeState, useThing } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor } from "@testing-library/dom";
import { AutomationMake } from "../automation-make.tsx";
import { AutomationSettings, AutomationStatus, SETTINGS_READ, STATUS_READ } from "../automation-settings.tsx";
import { AutomationKind, type Timing } from "../contract.ts";
import { messages } from "../messages.ts";

const pi = ids.workspace("pi");
const session = ids.workspace("session");
const news = ids.thing("news", AutomationKind);

const HOUR = 60 * 60_000;

/** An automation every 13 hours, its next run in three. */
const TIMING: Timing = {
	every: 13 * 60,
	nextAt: epochOf(Date.now() + 3 * HOUR),
	paused: false,
	done: false,
	lastAt: epochOf(Date.now() - 10 * HOUR),
	runs: 4,
	lastError: "",
};

/** A part's route: none. */
const NO_ROUTE = { value: undefined, inner: [], go: () => {}, replace: () => {} };

const PART = { kept: null, readOnly: false, route: NO_ROUTE, thing: news, workspace: session } as const;

/** The Settings part, held as its host holds it. */
function Part() {
	const hold = useThing(AutomationKind, session, news, SETTINGS_READ);
	return hold.kind === "ready" ? <AutomationSettings {...PART} held={hold.held} /> : null;
}

/** The status line, held as its host holds it. */
function Status() {
	const hold = useThing(AutomationKind, session, news, STATUS_READ);
	return hold.kind === "ready" ? <AutomationStatus {...PART} held={hold.held} /> : null;
}

let page: PageStandIns | undefined;
afterEach(async () => {
	const errors = page?.errors;
	await page?.close(context);
	page = undefined;
	assert.deepEqual(errors, []);
});

/** What the page called: each method and its arguments. */
type Called = [method: string, args: unknown][];

/** A page with a session holding the automation "News" of `timing`, given `ticks`; its calls go to `called`. */
async function opened(timing: Timing, ticks: string[], called: Called = []): Promise<PageStandIns> {
	page = await pageStandIns(
		{
			builtIns: ["things"],
			facets: [
				{
					name: "automation",
					facet: defineFacet((_host, self) => self.contribute(Translations, messages.translations)),
				},
			],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Pi",
				children: [
					{
						workspace: session,
						kind: SessionWorkspace.name,
						name: "News desk",
						things: [{ thing: news, kind: AutomationKind.name, name: "News", ticks }],
					},
				],
			},
			answers: ({ method, args }) => {
				called.push([method, args]);
				return null;
			},
			serve: [
				standIn(AutomationKind, ({ answer }) => ({
					task: () => constant("Check the news"),
					timing: () => constant(timing),
					wakes: () => constant(true),
					change: (args, ctx) => answer("change", args, ctx),
					pause: (args, ctx) => answer("pause", args, ctx),
					resume: (args, ctx) => answer("resume", args, ctx),
					runNow: (args, ctx) => answer("runNow", args, ctx),
				})),
			],
		},
		context,
	);
	return page;
}

/** The element `selector` finds, once drawn. */
function drawn<E extends HTMLElement>(selector: string): Promise<E> {
	return waitFor(() => {
		const found = document.querySelector<E>(selector);
		assert.ok(found !== null, selector);
		return found;
	});
}

describe("an automation's Settings part", () => {
	it("changes it for an Editor, one control at a time", async () => {
		const called: Called = [];
		const on = await opened(TIMING, ["read", "edit"], called);
		on.render(<Part />);
		// An interval an agent set is among those to pick.
		const every = await drawn("[data-automation-every]");
		assert.match(every.textContent, /Every 13 hours/);
		await on.user.click(every);
		await on.user.click(await drawn('[data-pick-option="60"]'));
		await waitFor(() => assert.deepEqual(called.at(-1), ["change", { every: 60 }]));
		const time = await drawn<HTMLInputElement>("[data-automation-time]");
		fireEvent.change(time, { target: { value: "2027-01-05T09:00" } });
		assert.equal(called.length, 1, "nothing sent while it is typed");
		fireEvent.focusOut(time);
		await waitFor(() =>
			assert.deepEqual(called.at(-1), ["change", { next: new Date("2027-01-05T09:00").getTime() }]),
		);
		await on.user.click(await drawn("[data-automation-paused]"));
		await waitFor(() => assert.deepEqual(called.at(-1), ["pause", {}]));
		await on.user.click(await drawn("[data-automation-run]"));
		await waitFor(() => assert.deepEqual(called.at(-1), ["runNow", {}]));
		await on.user.click(await drawn("[data-automation-task]"));
		const field = await drawn<HTMLTextAreaElement>("[data-automation-task-field]");
		await on.user.type(field, " again");
		await on.user.click(await drawn("[data-automation-task-save]"));
		await waitFor(() => assert.equal(called.at(-1)?.[0], "change"));
		assert.match(JSON.stringify(called.at(-1)), /Check the news/);
		assert.match(JSON.stringify(called.at(-1)), / again/);
		await waitFor(() => assert.equal(document.querySelector("[data-automation-task-field]"), null, "closed"));
	});

	it("shows a Viewer the values and nothing to press", async () => {
		const on = await opened({ ...TIMING, lastError: "no model" }, ["read"]);
		on.render(<Part />);
		const part = await drawn("[data-automation-settings]");
		for (const text of ["Check the news", "Every 13 hours", "Last run failed: no model"])
			assert.ok(part.textContent.includes(text), text);
		assert.equal(part.querySelector("button:not([role=switch]), input:not([type=checkbox])"), null);
	});
});

describe("an automation's status", () => {
	for (const [words, timing] of [
		["in 3h", TIMING],
		["once, in 3h", { ...TIMING, every: 0 }],
		["paused", { ...TIMING, paused: true }],
		["done", { ...TIMING, every: 0, nextAt: epochOf(0), done: true }],
		["failed", { ...TIMING, every: 0, nextAt: epochOf(0), done: true, lastError: "no model" }],
		["failed, in 3h", { ...TIMING, lastError: "no model" }],
	] as const)
		it(`says "${words}"`, async () => {
			(await opened(timing, ["read"])).render(<Status />);
			assert.equal((await drawn("[data-automation-status]")).textContent, words);
		});
});

describe("an automation's make form", () => {
	type State = MakeState<InputOf<typeof AutomationKind>>;

	it("is ready with a task, daily from the next full hour, named by the task's first line", async () => {
		const states: State[] = [];
		const on = await opened(TIMING, ["read"]);
		on.render(<AutomationMake blocked={false} onState={(state) => void states.push(state)} workspace={session} />);
		const field = await drawn("[data-automation-task-field]");
		await waitFor(() => assert.deepEqual(states.at(-1), { kind: "missing", line: "Write the task." }));
		await on.user.type(field, "Read the news and tell me what is new in one line");
		await waitFor(() => assert.equal(states.at(-1)?.kind, "ready"));
		const daily = states.at(-1)!;
		assert.ok(daily.kind === "ready");
		assert.equal(daily.name, "Read the news and tell me what is new…");
		assert.equal(daily.input.every, 24 * 60);
		assert.ok(daily.input.first! > Date.now() && daily.input.first! % (15 * 60_000) === 0);
		await on.user.click(await drawn("[data-automation-every]"));
		await on.user.click(await drawn('[data-pick-option="0"]'));
		await waitFor(() => {
			const once = states.at(-1);
			assert.ok(once?.kind === "ready" && once.input.every === 0);
		});
	});

	it("says outside a session where one belongs, and makes nothing", async () => {
		const states: State[] = [];
		const on = await opened(TIMING, ["read"]);
		on.render(<AutomationMake blocked={false} onState={(state) => void states.push(state)} workspace={pi} />);
		await drawn("[data-automation-no-session]");
		assert.equal(states.at(-1)?.kind, "missing");
		assert.equal(document.querySelector("[data-automation-task-field]"), null);
	});
});
