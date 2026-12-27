import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { listed, named, newSession, piOf, pluginCopy, say, script, sessionsAnswer, TOOLS } from "./world.ts";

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
		try {
			const world = { t: page.server, owner: page.as, pi: await piOf(page.server) };
			await sessionsAnswer(world, [
				script(`return await ${TOOLS}schedule({name:'News',prompt:'Read the news',every:'1d'});`),
				"Scheduled.",
			]);
			const first = await newSession(world, "News desk");
			const second = await newSession(world, "Briefings");
			await say(world, first, "Read the news daily");
			const { automation } = await named(world, "News");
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
			const choose = async (label: string) => {
				await b.click(`${row} [data-coding-more]`);
				const menu = "[data-coding-menu]";
				await b.wait(`document.querySelector('${menu}')?.textContent.includes('Delete')`);
				const items = await b.evaluate<{ label: string; id: string }[]>(
					`Array.from(document.querySelectorAll('${menu} [data-coding-action]'), item => ({label:item.textContent.trim(),id:item.dataset.codingAction}))`,
				);
				assert.deepEqual(
					items.map((item) => item.label),
					["Open session", "Rename", "Move…", "Open settings", "Delete…"],
				);
				const chosen = items.find((item) => item.label === label);
				assert.ok(chosen);
				await b.settled(menu);
				await b.click(`${menu} [data-coding-action="${chosen.id}"]`);
			};
			const edit = async (text: string) => {
				await choose("Rename");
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
			await edit("Daily digest");
			await b.evaluate("document.activeElement.blur()");
			assert.equal((await named(world, "Daily digest")).automation, automation);
			await edit("Morning digest");
			await b.enter();
			assert.equal((await named(world, "Morning digest")).automation, automation);
			await choose("Move…");
			await b.click("[data-things-move-up]");
			await b.click(`[data-things-move-destination="${second}"]`);
			await b.click("[data-things-move-confirm]");
			await listed(
				world,
				(rows) => rows.some((r) => r.automation === automation && r.place === second),
				"moved automation",
			);
			await choose("Delete…");
			await b.wait(`document.querySelector('[role="dialog"]')?.textContent.includes('Morning digest')`);
			await b.escape();
			await b.click(`${row} a`);
			await b.wait(`document.querySelector('[data-automation-settings]')`);
			await choose("Open session");
			await b.wait(`document.querySelector('[data-coding-session="${second}"]')`);
		} finally {
			await page.close(context);
			await rm(plugin, { recursive: true, force: true });
		}
	},
);
