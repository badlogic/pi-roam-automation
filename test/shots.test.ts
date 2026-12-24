// The README's screenshots, from a real Pi Roam server with this plugin and a faux model: three sessions' agents make
// five automations (one runs at once and is answered, one is paused, a one-off reminder in two hours, a one-off
// follow-up that ran and is done), then the coding rail's Automations section, the session's things, an automation's
// page and the make form, on a desktop and a phone, and the session the tweets' run arrived in. A browser test: it runs
// only with `CHROMIUM_BIN` and `AUTOMATION_SHOTS` naming the folder the PNGs go to (`docs/`).

import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	type Browser,
	owner as machineOwner,
	openPage,
	PHONE,
	TEST_MODEL_PROVIDER,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { AutomationKind } from "../contract.ts";
import { listed, named, newSession, piOf, pluginCopy, say, script, sessionsAnswer, TOOLS, timing } from "./world.ts";

const SHOTS = process.env.AUTOMATION_SHOTS;

/** Builds a server and a page: about 10 s alone, far more under load. */
const BROWSER = {
	timeout: 600_000,
	skip:
		process.env.CHROMIUM_BIN === undefined ? "no CHROMIUM_BIN" : SHOTS === undefined ? "no AUTOMATION_SHOTS" : false,
};

const DESKTOP: Viewport = { width: 1300, height: 860, phone: false };

/** The first session's agent: schedules the tweets every 13 hours, due a minute ago, then answers its run. */
const TWEETS_SCRIPT = [
	script(
		`return await ${TOOLS}schedule({ name: 'Tweets from @badlogicgames', every: '13h', ` +
			"prompt: 'Read the new posts of @badlogicgames on X since the last run and tell me what is new, in a few lines.', " +
			"first: new Date(Date.now() - 60000).toISOString() });",
	),
	"Done: Tweets from @badlogicgames runs every 13 hours, the first time right now.",
	[
		"2 new posts from @badlogicgames since the last run:",
		"",
		"1. A thread on running coding agents on a home server, with a screenshot of the session rail.",
		"2. A reply about turning agent tools on and off per project.",
		"",
		"Nothing that needs an answer from you.",
	].join("\n"),
];

/**
 * The second session's agent: the morning news every day at 7 tomorrow, a weekly audit it pauses, and a one-off
 * reminder in two hours.
 */
const NEWS_SCRIPT = [
	script(
		"const at = new Date(); at.setDate(at.getDate() + 1); at.setHours(7, 0, 0, 0);\n" +
			`await ${TOOLS}schedule({ name: 'Morning news', every: '1d', first: at.toISOString(), ` +
			"prompt: 'Summarize the morning news: tech, Austria, the world. Five bullet points at most.' });\n" +
			`const audit = await ${TOOLS}schedule({ name: 'Dependency audit', every: '7d', ` +
			"prompt: 'Run npm audit in the project and report new advisories.' });\n" +
			`await ${TOOLS}pause({ schedule: audit.schedule });\n` +
			`return await ${TOOLS}schedule({ name: 'Call the dentist', ` +
			"prompt: 'Remind me to call the dentist about moving the appointment on Thursday.', " +
			"first: new Date(Date.now() + 2 * 3600000 + 60000).toISOString() });",
	),
	"Scheduled Morning news daily at 7:00. Dependency audit is made but paused, as you asked. I'll remind you to call " +
		"the dentist in two hours.",
];

/** The third session's agent: a one-off follow-up on a review, due at once (the test's lead), then its answer. */
const REVIEW_SCRIPT = [
	script(
		`return await ${TOOLS}schedule({ name: 'Review of PR #412', ` +
			"prompt: 'Check whether Armin reviewed PR #412 and tell me what he asked for.', " +
			"first: new Date(Date.now() + 1500).toISOString() });",
	),
	"I'll check back on PR #412's review once, shortly.",
	"Armin approved PR #412 with two nits: a missing test for the empty list, and a typo in the changelog.",
];

it("leaves the README's screenshots", BROWSER, async () => {
	const plugin = await pluginCopy();
	const page = await openPage(
		{
			plugins: [plugin, TEST_MODEL_PROVIDER],
			as: (server, ctx) => machineOwner(server, ctx),
			viewport: DESKTOP,
		},
		context,
	);
	const b = page.browser;
	// The follow-up runs 1.5 s after it is made: the agents' least lead is a minute.
	process.env.AUTOMATION_ONCE_LEAD_MS = "500";
	try {
		const world = { t: page.server, owner: page.as, pi: await piOf(page.server) };
		await sessionsAnswer(world, TWEETS_SCRIPT);
		const tweets = await newSession(world, "Badlogic tweets");
		await say(world, tweets, "Check @badlogicgames' tweets every 13 hours and tell me what's new");
		await sessionsAnswer(world, NEWS_SCRIPT);
		const news = await newSession(world, "News desk");
		await say(world, news, "Give me the morning news every day at 7, and a weekly dependency audit, paused for now");
		await sessionsAnswer(world, REVIEW_SCRIPT);
		const review = await newSession(world, "PR #412");
		await say(world, review, "Check back on Armin's review of PR #412 in a bit");
		await listed(world, (rows) => rows.length === 5, "the five");
		for (const name of ["Tweets from @badlogicgames", "Review of PR #412"])
			await timing(world, await named(world, name), ({ runs }) => runs === 1, `${name}'s run`);
		/** Opens automation `name` where it lives. */
		const open = async (name: string) => {
			const { automation, place } = await named(world, name);
			await page.open(`/at/w/${place}/t/${automation}?app=pi.coding.app`);
			await b.wait(`document.querySelector("[data-automation-settings]") !== null`);
			await b.settled("[data-automation-settings]");
		};

		await sharp(b, DESKTOP);
		await page.open("/?app=pi.coding.app");
		// Folded at first: one line, no automation.
		await b.wait(`document.querySelector("[data-automation-section]")?.dataset.automationSection === "folded"`);
		await b.wait(`document.querySelectorAll("[data-automation-row]").length === 0`);
		await b.click("[data-automation-fold]");
		await b.wait(`document.querySelectorAll("[data-automation-row]").length === 5`);
		for (const status of ["in 13h", "once, in 2h", "paused", "done"])
			await b.wait(`document.querySelector("[data-automation-section]")?.textContent.includes("${status}")`);
		// A wider rail, as a person drags its border: the longest name fits on its line.
		const splitter = await b.box("[data-coding-splitter]");
		await b.drag("[data-coding-splitter]", splitter.x + splitter.width / 2 + 80, splitter.y + splitter.height / 2);
		await shot(b, "1-rail", await railClip(b));

		// A press on a row opens the automation itself.
		const tweet = await named(world, "Tweets from @badlogicgames");
		await b.click(`[data-automation-row="${tweet.automation}"] a`);
		await b.wait(`document.querySelector("[data-automation-settings]") !== null`);
		await b.settled("[data-automation-settings]");
		await shot(b, "2-automation");

		// A session's things, in its Settings.
		await page.open(`/at/w/${news}/settings`);
		await b.wait(`document.querySelector("[data-things-list]")?.textContent.includes("Automation")`);
		await b.click(`[data-things-kind-group="${AutomationKind.name}"]`);
		await b.settled("[data-things-list]");
		await shot(b, "5-things");

		// A person makes one in the session's Settings, + New here.
		const make = async (task: string) => {
			await page.open(`/at/w/${review}/settings`);
			await b.click("[data-things-new-here]");
			await b.click(`[data-things-make="${AutomationKind.name}"]`);
			await b.wait(`document.querySelector("[data-automation-make]") !== null`);
			await b.type("[data-automation-task-field]", task);
			await b.wait(`document.querySelector("[data-things-make-go]")?.disabled === false`);
		};
		await make("Look at PR #412 again and tell me whether it is merged.");
		await shot(b, "6-make");
		await b.click("[data-things-make-go]");
		await named(world, "Look at PR #412 again and tell me…");

		await sharp(b, PHONE);
		await open("Call the dentist");
		await shot(b, "3-automation-phone");
		await make("Tell me the weather.");
		await b.settled("[data-automation-make]");
		await shot(b, "7-make-phone");

		await sharp(b, DESKTOP);
		await page.open(`/at/w/${tweets}?app=pi.coding.app`);
		await b.wait(`document.body.textContent.includes("Nothing that needs an answer from you.")`);
		await b.wait(`document.body.textContent.includes("Schedule: Tweets from @badlogicgames")`);
		await shot(b, "4-run");
	} finally {
		delete process.env.AUTOMATION_ONCE_LEAD_MS;
		await page.close(context);
		await rm(plugin, { recursive: true, force: true });
	}
});

/** Sizes the page as `viewport` at twice its pixels, so the images stay sharp on a high-density screen. */
async function sharp(b: Browser, viewport: Viewport): Promise<void> {
	await b.size(viewport);
	await b.call("Emulation.setDeviceMetricsOverride", {
		width: viewport.width,
		height: viewport.height,
		deviceScaleFactor: 2,
		mobile: viewport.phone,
	});
}

/** A part of the page, in CSS pixels. */
type Clip = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** The rail, from its top to a little below the Automations section (the sessions and Archive under it). */
async function railClip(b: Browser): Promise<Clip> {
	const rail = await b.box("[data-coding-sidebar]");
	const section = await b.box("[data-automation-section]");
	return { x: rail.x, y: rail.y, width: rail.width, height: section.y + section.height + 135 - rail.y };
}

/** Saves the page (or its part `clip`) as `<name>.png` in `AUTOMATION_SHOTS`. */
async function shot(b: Browser, name: string, clip?: Clip): Promise<void> {
	const { data } = (await b.call("Page.captureScreenshot", {
		format: "png",
		...(clip === undefined ? {} : { clip: { ...clip, scale: 1 } }),
	})) as { readonly data: string };
	await writeFile(join(SHOTS!, `${name}.png`), Buffer.from(data, "base64"));
}
