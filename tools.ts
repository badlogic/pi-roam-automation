// The agents' schedule tools (`badlogic__automation__tools__<verb>`), behind code mode in the tools kind's namespace,
// the main conversation's only: each call holds the server's `AutomationAgents` for its call scope (`chord`), which
// acts on the calling session's schedules alone. `list` is a read; the others write.

import { agentTool, arr, described, nul, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { AutomationToolsKind } from "./contract.ts";
import { AgentSchedule, AutomationAgents, NAME_MAX, PROMPT_MAX, ScheduleId } from "./own.ts";

/** The namespace's one line in every request's `codemode` section. */
export const AUTOMATION_DESCRIPTION =
	"Schedules: wake yourself in this session on a timer (every 15m to 365d) with a task; each run's final answer is its report.";

/**
 * What every schedule tool needs, on demand (`api("badlogic__automation__tools")`): what a run is, and where its report
 * goes. Under code mode's 400 characters.
 */
export const AUTOMATION_INSTRUCTIONS =
	"A run sends the schedule's prompt to this session's main conversation as the plugin's input; your final answer " +
	"to it is the report (in a Discord channel's session it is posted to the channel). Write the prompt as a task for " +
	"a later you: what to check, what to report. Ids come from schedule's or list's answers.";

const Every = described(
	str({ min: 1, max: 20 }),
	'How often: a whole number and m, h or d ("90m", "13h", "1d"); at least 15m.',
);

const Time = described(
	str({ min: 1, max: 40 }),
	'An ISO date-time with its zone ("2027-01-05T09:00:00+01:00"), at most a year ahead.',
);

const Name = described(str({ min: 1, max: NAME_MAX }), "A short name people see in the list.");

const Prompt = described(str({ min: 1, max: PROMPT_MAX }), "The task each run asks you, written for a later you.");

const Schedule = described(ScheduleId, "The schedule's id, from list's or schedule's answer.");

/** One schedule of this session, by id. */
const OneSchedule = obj({ schedule: Schedule });

/** A schedule tool's installed name: its verb under the tools kind (`badlogic__automation__tools__<verb>`). */
function toolName(verb: string): string {
	return agentTool(AutomationToolsKind.name, verb);
}

/** The schedule tools, by verb. */
export function automationTools() {
	return [scheduleTool(), listTool(), changeTool(), pauseTool(), resumeTool(), runTool(), removeTool()];
}

function scheduleTool() {
	return defineTool({
		name: toolName("schedule"),
		description:
			"Makes a schedule in this session: every `every` it sends you `prompt` as a task, the first run at `first` " +
			"(else one interval from now). At most 20 per session. Answers the schedule.",
		parameters: obj({ name: Name, prompt: Prompt, every: Every, first: opt(Time) }),
		structuredOutputSchema: AgentSchedule,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).schedule(args, ctx), context)),
	});
}

function listTool() {
	return defineTool({
		name: toolName("list"),
		description:
			"Lists this session's schedules, the oldest first: each its id, name, prompt, interval, whether paused, its " +
			"next and last run (ISO times; last null: never), how many runs it made and its last run's failure (null: none).",
		parameters: obj({}),
		structuredOutputSchema: obj({ schedules: arr(AgentSchedule) }),
		replay: "safe",
		scope: "main",
		execute: async (_args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).list({}, ctx), context)),
	});
}

function changeTool() {
	return defineTool({
		name: toolName("change"),
		description:
			"Changes a schedule of this session: only what is given (a new `every` without `next` moves the next run to " +
			"one new interval from now). Answers the schedule.",
		parameters: obj({ schedule: Schedule, name: opt(Name), prompt: opt(Prompt), every: opt(Every), next: opt(Time) }),
		structuredOutputSchema: AgentSchedule,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).change(args, ctx), context)),
	});
}

function pauseTool() {
	return defineTool({
		name: toolName("pause"),
		description: "Pauses a schedule of this session: it runs no more until resumed. Answers the schedule.",
		parameters: OneSchedule,
		structuredOutputSchema: AgentSchedule,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).pause(args, ctx), context)),
	});
}

function resumeTool() {
	return defineTool({
		name: toolName("resume"),
		description:
			"Resumes a paused schedule of this session; runs missed meanwhile aren't caught up: the next is the first " +
			"slot after now. Answers the schedule.",
		parameters: OneSchedule,
		structuredOutputSchema: AgentSchedule,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).resume(args, ctx), context)),
	});
}

function runTool() {
	return defineTool({
		name: toolName("run"),
		description:
			"Runs a schedule of this session once now, its next run kept: its task reaches you after your current turn. " +
			"Answers the schedule.",
		parameters: OneSchedule,
		structuredOutputSchema: AgentSchedule,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).run(args, ctx), context)),
	});
}

function removeTool() {
	return defineTool({
		name: toolName("remove"),
		description: "Deletes a schedule of this session. Answers null.",
		parameters: OneSchedule,
		structuredOutputSchema: nul(),
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).remove(args, ctx), context)),
	});
}
