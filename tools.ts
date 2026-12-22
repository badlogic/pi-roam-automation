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
	"Schedules: wake yourself in this session once at a time (reminders, follow-ups) or on a timer (every 15m to 365d) with a task; each run's final answer is its report.";

/**
 * What every schedule tool needs, on demand (`api("badlogic__automation__tools")`): what a run is, and where its report
 * goes. Under code mode's 400 characters.
 */
export const AUTOMATION_INSTRUCTIONS =
	"A run sends the prompt to this session's main conversation; your final answer to it is the report (in a Discord " +
	"channel's session, posted there). Write the prompt as a task for a later you. For a reminder or follow-up (\"in 2 " +
	'hours", "tomorrow at 9") give `first` alone, no `every`: it runs once. Ids come from schedule\'s or list\'s answers.';

const Every = described(
	str({ min: 1, max: 20 }),
	'How often: a whole number and m, h or d ("90m", "13h", "1d"); at least 15m. Leave it out for a one-off.',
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
			"Makes a schedule in this session that sends you `prompt` as a task. With `every` it repeats, the first run at " +
			"`first` (else one interval from now). Without `every` it is a one-off: it runs once at `first` (then required, " +
			'a minute to a year ahead): for reminders, follow-ups and waiting on others ("in 2 hours", "tomorrow at 9": ' +
			"work the time out in the person's zone). At most 20 per session. Answers the schedule.",
		parameters: obj({ name: Name, prompt: Prompt, every: opt(Every), first: opt(Time) }),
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
			"Lists this session's schedules, the oldest first: each its id, name, prompt, when it runs (`when`: " +
			'"every 13h", "once at <time>", or "ran once at <time>" for a one-off that is done), its interval (null: a ' +
			"one-off), whether paused or done, its next and last run (ISO times; next null: none, done; last null: never), " +
			"how many runs it made and its last run's failure (null: none).",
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
			"Changes a schedule of this session: only what is given. A new `every` without `next` moves the next run to " +
			"one new interval from now, and makes a one-off repeat. `next` on a one-off moves its one run (a minute ahead " +
			"at least); on one that is done it runs once more then. Answers the schedule.",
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
		description:
			"Pauses a schedule of this session: it runs no more until resumed (a one-off that is done is refused). " +
			"Answers the schedule.",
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
			"slot after now (a one-off whose time passed runs at once). A one-off that is done is refused: change its " +
			"`next` instead. Answers the schedule.",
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
			"Runs a schedule of this session once now, its next run kept (a one-off that is done stays done): its task " +
			"reaches you after your current turn. Answers the schedule.",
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
