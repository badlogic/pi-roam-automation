// The maker of the plugin's names: each is `badlogic.automation.<short>`. A module of its own that imports nothing of
// the plugin's, so every file declaring a name imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names. */
export const automationPlugin = plugin("badlogic.automation");
