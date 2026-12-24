// The server facet of 0.2.0, cut down to its table (word for word as it declared it) and a method writing rows: no
// timer, so nothing runs while a test sets a store up.

import { bool, defineFacet, EpochMs, int, SessionId, str } from "@earendil-works/pi-roam/v1";
import { OldStore } from "./contract.ts";
import { automationPlugin } from "./plugin.ts";

const Schedules = automationPlugin.table("schedules", {
	version: 1,
	columns: {
		schedule: str(),
		session: SessionId,
		name: str(),
		prompt: str(),
		every: int(),
		paused: bool(),
		nextAt: EpochMs,
		lastAt: EpochMs,
		runs: int(),
		lastError: str(),
		madeAt: EpochMs,
	},
	key: ["schedule"],
	indexes: { by_due: ["paused", "nextAt"], by_next: ["nextAt"], by_session: ["session", "madeAt"] },
});

export default defineFacet((host) => {
	host.serve(OldStore, (_params, self) => {
		const schedules = self.table(Schedules);
		return {
			put: ({ rows }, ctx) =>
				self.tx((tx) => {
					for (const row of rows) tx.put(schedules, row);
					return null;
				}, ctx),
		};
	});
});
