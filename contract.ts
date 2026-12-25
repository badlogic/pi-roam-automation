// The automation plugin's kinds. An automation (`badlogic.automation.schedule`): a task sent to its session's agent on
// a timer, or once at a time; the thing's name is its name, the session it lives in the one it wakes. And the
// automation tools (`badlogic.automation.tools`): whether a session's agents get the schedule tools
// (`badlogic__automation__tools__schedule`, `__list`, `__change`, `__pause`, `__resume`, `__run`, `__remove`), one
// switch each; the plugin seeds one in Pi, so every session has them unless a place hides it or a nearer one overrides
// it. Data only: every facet imports it.

import {
	bool,
	defineSummary,
	EpochMs,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { automationPlugin } from "./plugin.ts";
import { EVERY_MAX } from "./slots.ts";

/** The longest task of an automation (what each run asks). */
export const TASK_MAX = 20_000;

/** A task as a make or a change takes it. */
const Task = str({ min: 1, max: TASK_MAX });

/** An interval in minutes as a make or a change takes it (`ONCE`, 0: a one-off; else at least `EVERY_MIN`). */
const Every = int({ min: 0, max: EVERY_MAX });

/**
 * When an automation runs and how it went: its interval in minutes (`ONCE`, 0: a one-off), its next run (`NO_RUN`, 0:
 * none, it is done), whether it is paused, whether it is a one-off that ran (`done`), its last run (0: never), how many
 * runs it made and why the last one failed (`""`: it didn't).
 */
export const Timing = obj({
	every: int(),
	nextAt: EpochMs,
	paused: bool(),
	done: bool(),
	lastAt: EpochMs,
	runs: int(),
	lastError: str(),
});

/** When an automation runs and how it went (see `Timing`). */
export type Timing = Static<typeof Timing>;

/**
 * What a list may show of an automation, to anyone who sees its row: whether it waits for its next run, is paused or is
 * done (`phase`, and as a number to sort by, `rank`: 0, 1, 2), its next run while it waits, whether it is a one-off,
 * and whether its last run failed.
 */
export const AutomationSummary = defineSummary({
	version: 1,
	schema: obj({
		phase: oneOf("waiting", "paused", "done"),
		rank: int(),
		nextAt: opt(EpochMs),
		once: bool(),
		failed: bool(),
	}),
	fields: ["rank", "nextAt"],
});

/** What a list may show of an automation (see `AutomationSummary`). */
export type AutomationSummary = Static<typeof AutomationSummary.schema>;

/**
 * An automation: its task, its timing, and whether it wakes anyone where it lives (`wakes`: only a session has an agent
 * to wake). Read shows it; Edit (an Editor, the session's own agents among them) changes it, pauses and resumes it and
 * runs it once now. Made in a session only (its `making` refuses any other place).
 */
export const AutomationKind = automationPlugin.thing("schedule", {
	version: 1,
	make: { atLeast: editor },
	state: { task: str(), timing: Timing, wakes: bool() },
	methods: {
		/**
		 * Sets what it is given. A new interval without a new next run: the next run one interval from now; made a one-off
		 * (`every` 0) without one: it runs once at the next run it has.
		 */
		change: method(obj({ task: opt(Task), every: opt(Every), next: opt(EpochMs) }), nul()),
		/** Runs no more until resumed; refused once done. */
		pause: method(obj({}), nul()),
		/** Runs again from the first slot after now (a one-off whose time passed: at once); refused once done. */
		resume: method(obj({}), nul()),
		/** Runs once now, its next run kept. */
		runNow: method(obj({}), nul()),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["task", "timing", "wakes"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "change", "pause", "resume", "runNow"],
			atLeast: editor,
		},
	},
	/** Its task, its interval (0: a one-off) and its first run (left out: one interval from now; a one-off needs it). */
	input: obj({ task: Task, every: Every, first: opt(EpochMs) }),
	summary: AutomationSummary,
});

/** An automation's id: a thing of `AutomationKind`. */
export type AutomationId = IdOf<typeof AutomationKind>;

/** An automation's id's schema (see `AutomationId`). */
export const AutomationId = str<AutomationId>();

/** Every automation of the Pi, those to run first by their next run, then the paused, then the done (owners only). */
export const Automations = automationPlugin.selection("automations", {
	kinds: [AutomationKind],
	depth: "everything",
	sort: [
		{ by: "summary", field: "rank", dir: "asc" },
		{ by: "summary", field: "nextAt", dir: "asc" },
		{ by: "name", dir: "asc" },
	],
});

/** The schedule tools' switches, in the order Settings shows them. */
export const AUTOMATION_SWITCHES = ["schedule", "list", "change", "pause", "resume", "run", "remove"] as const;

/** The automation tools: one switch per tool; Use gives the agents those switched on. */
export const AutomationToolsKind = automationPlugin.thing(
	"tools",
	toolSwitches(AUTOMATION_SWITCHES, "Automation tools"),
);

/** An automation tools thing's id. */
export type AutomationToolsId = IdOf<typeof AutomationToolsKind>;
