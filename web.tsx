// The automation plugin on the page: an automation's make form, Settings part and status line (it has no view: opening
// one shows its Settings face), its tools kind's page (`switchesPage`: its switches in Settings), the coding rail's
// Automations section (`rail-section.tsx`), its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CalendarMonthIcon, CheckRow, thingPage } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { AutomationMake } from "./automation-make.tsx";
import { AutomationSettings, AutomationStatus, SETTINGS_READ, STATUS_READ } from "./automation-settings.tsx";
import { AUTOMATION_SWITCHES, AutomationKind, AutomationToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { AUTOMATIONS_SECTION, OPEN_SESSION } from "./rail-section.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, AutomationKind, {
		title: messages.message("kindTitle"),
		icon: CalendarMonthIcon,
		views: [],
		make: { component: AutomationMake },
		settings: { component: AutomationSettings, read: SETTINGS_READ },
		status: { component: AutomationStatus, read: STATUS_READ },
	});
	switchesPage(self, AutomationToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: CalendarMonthIcon,
		switches: AUTOMATION_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			schedule: { label: messages.message("toolSchedule") },
			list: { label: messages.message("toolList") },
			change: { label: messages.message("toolChange") },
			pause: { label: messages.message("toolPause") },
			resume: { label: messages.message("toolResume") },
			run: { label: messages.message("toolRun") },
			remove: { label: messages.message("toolRemove") },
		},
	});
	self.contribute(CodingRailActions, [OPEN_SESSION]);
	self.contribute(CodingRailSections, [AUTOMATIONS_SECTION]);
});
