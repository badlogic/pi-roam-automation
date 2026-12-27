// Native automation rows in a real coding rail, alongside the same things inside their session.

import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { AutomationKind } from "../contract.ts";
import { listed, named, newSession, piOf, pluginCopy, say, script, sessionsAnswer, TOOLS, timing } from "./world.ts";

it(
	"manages an automation in the rail and opens its current session",
	{ skip: !process.env.CHROMIUM_BIN, timeout: 120_000 },
	async () => {
		const plugin = await pluginCopy();
		const page = await openPage(
			{
				plugins: [plugin, TEST_MODEL_PROVIDER],
				as: (server, ctx) => owner(server, ctx),
				viewport: { width: 1300, height: 860, phone: false },
			},
			context,
		);
		const b = page.browser;
		process.env.AUTOMATION_ONCE_LEAD_MS = "500";
		try {
			const world = { t: page.server, owner: page.as, pi: await piOf(page.server) };
			await sessionsAnswer(world, [
				script(
					`await ${TOOLS}schedule({name:'News',prompt:'Read the news',every:'1d'});` +
						`return await ${TOOLS}schedule({name:'NEWS',prompt:'Read the headlines',first:new Date(Date.now()+1500).toISOString()});`,
				),
				"Scheduled.",
				"Here is the news.",
			]);
			const first = await newSession(world, "News desk");
			const second = await newSession(world, "Briefings");
			await say(world, first, "Read the news daily");
			const { automation } = await named(world, "News");
			const once = await named(world, "NEWS");
			await timing(world, once, ({ done }) => done, "completed one-off");
			await page.open(`/at/w/${first}?app=pi.coding.app`);
			await b.wait(`document.querySelector('[data-coding-session="${first}"]')`);
			await b.click("[data-automation-fold]");
			const row = `[data-automation-row="${automation}"]`;
			await b.wait(`document.querySelector('${row} a')?.offsetWidth > 0`);
			await b.wait(`document.querySelector('${row}')?.textContent.includes('in 24h')`);
			assert.equal(
				await b.evaluate(`document.querySelector('${row} a').previousElementSibling === null`),
				true,
				"no leading icon below Automations",
			);
			assert.equal(
				await b.evaluate(
					`document.querySelector('${row} [data-automation-when]').checkVisibility({opacityProperty:true})`,
				),
				true,
				"the schedule status stays visible",
			);
			const completed = `[data-automation-row="${once.automation}"]`;
			await b.wait(`document.querySelector('${completed} [data-automation-when]')?.textContent === 'done'`);
			const opacity = (selector: string) =>
				b.evaluate<number>(`Number(getComputedStyle(document.querySelector('${selector}')).opacity)`);
			for (const part of ["[data-coding-row-name]", "[data-automation-when]"]) {
				const muted = await opacity(`${completed} ${part}`);
				assert.ok(muted > 0 && muted < (await opacity(`${row} ${part}`)), `${part} is muted when done`);
			}
			const { x, y, width, height } = await b.box(row);
			const title = await b.box("[data-automation-title]");
			const name = await b.box(`${row} [data-coding-row-name]`);
			assert.ok(
				Math.abs(name.x - title.x) < 1,
				`automation name at ${name.x} should align with section title at ${title.x}`,
			);
			const header = await b.box("[data-automation-fold]");
			assert.equal(x, header.x);
			assert.equal(width, header.width);
			await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + width / 2, y: y + height / 2 });
			const fill = () =>
				b.evaluate<string>(`getComputedStyle(document.querySelector('${row} a').parentElement).backgroundColor`);
			const hovered = await fill();
			assert.notEqual(hovered, "rgba(0, 0, 0, 0)", "the whole row owns the hover background");
			const box = await b.box(`${row} [data-coding-more]`);
			await b.call("Input.dispatchMouseEvent", {
				type: "mouseMoved",
				x: box.x + box.width / 2,
				y: box.y + box.height / 2,
			});
			assert.equal(await fill(), hovered, "hover persists over More");
			const openSession = "badlogic.automation.open-session";
			const menu = "[data-coding-menu]";
			const actions = async (item: string) => {
				await b.click(`${item} [data-coding-more]`);
				await b.wait(`document.querySelector('${menu} [data-coding-action="pi.coding.rename"]')`);
				await b.settled(menu);
				return b.evaluate<string[]>(
					`Array.from(document.querySelectorAll('${menu} [data-coding-action]'), item => item.dataset.codingAction)`,
				);
			};
			const choose = async (id: string) => {
				const ids = await actions(row);
				for (const action of [openSession, "pi.coding.move", "pi.coding.settings", "pi.coding.remove"])
					assert.ok(ids.includes(action), `missing ${action}`);
				assert.ok(ids.indexOf(openSession) < ids.indexOf("pi.coding.rename"), "Open session precedes Rename");
				await b.click(`${menu} [data-coding-action="${id}"]`);
			};
			const edit = async (text: string) => {
				await choose("pi.coding.rename");
				await b.settled(row);
				assert.equal((await b.box(row)).height, height, "the editor preserves the row height");
				assert.equal(
					await b.evaluate(`document.activeElement.matches('${row} [data-coding-rename]')`),
					true,
					"automation rename keeps focus",
				);
				await b.call("Input.insertText", { text });
			};
			await edit("Discard");
			await b.escape();
			await b.wait(`document.querySelector('${row} a')?.textContent.includes('News')`);
			const session = `[data-coding-row="${first}"]`;
			const area = await b.box(session);
			await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: area.x + 10, y: area.y + 10 });
			await b.click(`div:has(> ${session}) [data-coding-more]`);
			await b.click('[data-coding-action="pi.coding.rename"]');
			await b.wait(`document.activeElement.matches('[data-coding-rename]')`);
			await b.escape();
			await b.click('[data-coding-things-switch="content"]');
			await b.click(`[data-coding-fold="${first}"]`);
			await b.click(`[data-coding-item="${first}"] [data-coding-things-group="${AutomationKind.name}"]`);
			const thing = `[data-coding-item="${automation}"]`;
			await b.wait(`document.querySelector('${thing} a')?.offsetWidth > 0`);
			assert.equal(
				await b.evaluate(
					`document.querySelector('${thing} a').previousElementSibling?.querySelector('svg')?.checkVisibility({opacityProperty:true})`,
				),
				true,
				"session Things keeps the automation icon",
			);
			assert.equal(await b.evaluate(`document.querySelector('${thing} [data-automation-when]') === null`), true);
			assert.equal(
				await b.evaluate(`document.querySelector('${thing} [data-coding-thing-kind]')?.textContent`),
				"Automation",
				"session Things keeps the kind label for duplicate names",
			);
			assert.ok(!(await actions(thing)).includes(openSession), "no Open session in session Things");
			await b.escape();
			await b.click(`[data-coding-fold="${first}"]`);
			await edit("Daily digest");
			await b.evaluate("document.activeElement.blur()");
			assert.equal((await named(world, "Daily digest")).automation, automation);
			await edit("Morning digest");
			await b.enter();
			assert.equal((await named(world, "Morning digest")).automation, automation);
			await choose("pi.coding.move");
			await b.click("[data-things-move-up]");
			await b.click(`[data-things-move-destination="${second}"]`);
			await b.click("[data-things-move-confirm]");
			await listed(
				world,
				(rows) => rows.some((r) => r.automation === automation && r.place === second),
				"moved automation",
			);
			await choose("pi.coding.remove");
			await b.wait(`document.querySelector('[role="dialog"]')?.textContent.includes('Morning digest')`);
			await b.escape();
			await b.click(`${row} a`);
			await b.wait(`document.querySelector('[data-automation-settings]')`);
			await choose(openSession);
			await b.wait(`document.querySelector('[data-coding-session="${second}"]')`);
		} finally {
			delete process.env.AUTOMATION_ONCE_LEAD_MS;
			await page.close(context);
			await rm(plugin, { recursive: true, force: true });
		}
	},
);
