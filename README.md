# Automation

Schedules that wake a session's agent on a timer, or once at a time. You ask the agent ("check my tweets every 13
hours and tell me what's new", "remind me to call the dentist in 2 hours"); it makes a schedule in its session with its
schedule tools; at each run the plugin sends the schedule's task to the session's main conversation, and the agent's
final answer is the run's report. The Pi's owners see every schedule in the coding app's rail, under **Automations**, a
line below the sessions that opens in place.

<img src="docs/1-rail.png" width="384" alt="The coding rail's Automations section: five schedules, when each runs next, one paused, a one-off due in 2 hours and one done">

## Install

Into a running Pi (Pi Roam 1.11 or newer): **Add plugin** on the Plugins page with this repository's address
(`https://github.com/badlogic/pi-roam-automation`), or from a terminal on the Pi's machine:

```sh
pi-roam plugin install https://github.com/badlogic/pi-roam-automation
```

It has no runtime dependencies.

## How it works

- **Tools** (`badlogic__automation__tools__<verb>`, behind code mode, the main conversation's only): `schedule({ name,
  prompt, every?, first? })`, `list()`, `change({ schedule, name?, prompt?, every?, next? })`, `pause`, `resume`,
  `run` (once now, its next run kept) and `remove` (`{ schedule }`). They act on the calling session's schedules alone;
  another session's is refused as unknown. `every` is a whole number and `m`, `h` or `d` (`"90m"`, `"13h"`, `"1d"`),
  15 minutes to 365 days; `first` and `next` are ISO date-times with a zone. At most 20 schedules a session. Each
  answer says when a schedule runs: `"every 13h"`, `"once at <time>"` or `"ran once at <time>"`.
- **One-offs:** `schedule` with `first` alone (no `every`) runs once at that time, a minute to a year ahead. For
  reminders ("remind me to call the dentist in 2 hours", "tomorrow at 9, tell me to send the invoice"), follow-ups
  ("look at the deploy again tonight and tell me whether the errors are gone") and waiting on others ("check back on
  Armin's review of PR #412 this afternoon"). After its run a one-off is done: kept and shown with the time it ran, it
  never runs again by itself. Run now runs it once more and leaves it done; resume is refused; `change` with a new
  `next` runs it again then, with `every` it repeats from then on. Remove deletes it.
- **The tools kind** (`badlogic.automation.tools`, one of the agent tools): seeded in Pi, one switch per tool, in a
  place's Settings under Agent tools.
- **A run** sends, as the plugin (author `Schedule: <name>`), to the session's main conversation of the moment (a
  handoff's new one too): the schedule's name, interval and run number (a one-off: "one-off task") and previous run,
  then its task. It waits behind a
  run under way (`followUp`). Its request id is the schedule's and the slot's, so a run sent again after a restart is
  placed once.

  ![A run in its session: the schedule's input and the agent's report](docs/4-run.png)

- **Timing:** one timer on the server, armed for the earliest due schedule. A schedule's slots are its next run plus
  whole intervals; a run late by several (Pi was down) runs once, and the next is the first slot after it. A resumed
  schedule doesn't catch up either; a one-off whose time passed while it was paused runs when resumed.
- **Sessions archived or removed:** an archived session's runs are skipped (its schedule says "the session is
  archived"); a removed session's schedule goes at its next run.
- **The rail** (owners only, everyone else sees nothing): one line, **Automations** with the count, folded until you
  open it (kept per person on the device), below the sessions and above Archive (in a Pi Roam whose Archive is part of
  the tree, below it). Open: each schedule with when it runs next ("in 13h", a one-off
  "once, in 2h"), linking to its session, done one-offs last and muted; its "…" opens a sheet with its task, interval
  and next run (a one-off: "Runs once at …", "Ran once at …"), last run and last failure, and Pause or Resume (none
  for a done one-off), Run now and Delete.

  ![A done one-off's sheet](docs/2-sheet.png)

  On a phone the rail is in the drawer, and the sheet fills the screen:

  <img src="docs/3-sheet-phone.png" width="390" alt="A one-off's sheet on a phone: runs once at a time">

## With Discord

A schedule made in a Discord channel's session (`badlogic.discord`) reports to the channel: the Discord plugin posts
the answer of every run whose input isn't only from people writing in Pi, and a schedule's input is the automation
plugin's. Ask for the schedule in the channel itself (or in the channel's session in Pi). To report to Discord from
another session, the scheduled task can message the channel's session through agent to agent: that agent's answer is
posted. A run with nothing worth reporting is told to answer with exactly `NO_REPLY`, which the Discord plugin never
posts: a check that finds nothing new stays quiet in the channel.

## Limits

- Schedules wake their own session's main conversation; a subagent (a Discord thread's) can't make one.
- The overview is the owners'; other people see a session's schedules only through its agent.

## Develop

```sh
npm install --ignore-scripts
npm run check
npm test
# the README's screenshots, from a real server and page (a Chromium at CHROMIUM_BIN):
CHROMIUM_BIN=<chromium> AUTOMATION_SHOTS=docs npm test
```
