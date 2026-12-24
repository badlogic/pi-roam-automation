// The automation plugin on the server: the automation kind over its store (`store.ts`, which also runs them), the
// agents' object their tools call (`agents.ts`), the Selection the owners' overview lists, and the tools kind's switches
// (`serveToolSwitches`).

import { callerKeyOf, defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { Gives, serveSelections, thingServer, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { serveAgents } from "./agents.ts";
import { AUTOMATION_SWITCHES, AutomationKind, Automations, AutomationToolsKind, type Timing } from "./contract.ts";
import { type AutomationRow, AutomationStore } from "./own.server.ts";
import { automationPlugin } from "./plugin.ts";
import { isDone } from "./slots.ts";
import { serveStore } from "./store.ts";

/** The automation tools' switches, a value per thing (`switchesValue`). */
const AutomationSwitches = automationPlugin.thingValue(
	AutomationToolsKind,
	"switches",
	switchesValue(AUTOMATION_SWITCHES),
);

export default defineFacet((host) => {
	serveToolSwitches(host, AutomationToolsKind, AUTOMATION_SWITCHES, AutomationSwitches);
	serveStore(host);
	serveAgents(host);
	serveSelections(host, [Automations]);
	thingServer(host, AutomationKind, {
		implement: ({ thing, workspace, caller, self }) => {
			const store = self.get(AutomationStore, {});
			const read = self.liveQuery(store.rows.one, { automation: thing }, { first: 1 });
			// Where the caller holds it: its place (a depth of 0), or one below.
			const given = self.get(Gives, { workspace, callerKey: callerKeyOf(caller) }).answers;
			const place = self.get(WorkspaceKindOf, { workspace }).kind;
			return {
				task: () => self.derive([read], ([{ rows }]) => rows[0]?.task ?? ""),
				timing: () => self.derive([read], ([{ rows }]) => (rows[0] === undefined ? GONE : timingOf(rows[0]))),
				wakes: () =>
					self.derive(
						[given, place],
						([answers, kind]) => answers[thing]?.depth === 0 && kind === SessionWorkspace.name,
					),
				change: (args, ctx) => store.change({ automation: thing, ...args }, ctx),
				pause: (_args, ctx) => store.pause({ automation: thing }, ctx),
				resume: (_args, ctx) => store.resume({ automation: thing }, ctx),
				runNow: (_args, ctx) => store.run({ automation: thing }, ctx),
			};
		},
		/** Its row, before the commit that makes it: refused anywhere but in a session. */
		making: async ({ thing, workspace, input }, ctx) => {
			await (await ctx.get(AutomationStore, {})).prepare({ automation: thing, workspace, ...input }, ctx);
		},
		/** It stands: it runs from now on. */
		made: async ({ thing }, ctx) => {
			await (await ctx.get(AutomationStore, {})).stands({ automation: thing }, ctx);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(AutomationStore, {})).clear({ automation: thing }, ctx);
		},
	});
});

/** `row`'s timing as its thing shows it. */
function timingOf({ every, nextAt, paused, lastAt, runs, lastError }: AutomationRow): Timing {
	return { every, nextAt, paused, done: isDone(nextAt), lastAt, runs, lastError };
}

/** The timing of an automation whose row went (its thing is going): nothing runs. */
const GONE = { every: 0, nextAt: 0, paused: false, done: true, lastAt: 0, runs: 0, lastError: "" } as Timing;
