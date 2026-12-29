## [Unreleased]

### Added

- People make automations themselves: **+ New** in a session, then Automation (task, how often or once, first run).
- An automation's page: its task, interval, next run and pause to change in place, its last run and failure, Run now.
  Editors of the session change it, Viewers see it.

### Changed

- Each automation is a thing in its session (`badlogic.automation.schedule`): listed with the session's things, renamed,
  shared, moved and deleted as any thing. Moved to another session, it wakes that one.
- The schedules made before are moved at the first start, each once, with everything they had; a run missed while Pi was
  down runs once. An archived session's are moved when it is back. Going back to 0.2.0 shows none of them.
- The rail's Automations section lists the things and opens them; its own sheet is gone.
- The agents' tools work as before; a schedule's id is its thing's (the old id still works).
- The set of the agents' tools is named Automation tools (it was Automation, like the kind). A Pi that has it keeps the
  old name; rename it where you like.
- In a run a schedule started (Run now too), `schedule`, `change`, `resume` and `run` are refused unless a person writes into it; `list`, `pause` and `remove` work; turns without your message stay refused.
  Loop prevention, not a security boundary: another session, a widget's send or another plugin's input can get round it.

## [0.2.0]

### Added

- One-off schedules: `schedule` with `first` alone runs once at that time (a minute to a year ahead), for reminders,
  follow-ups and waiting on others. After its run it is done: kept, shown with the time it ran, never run again by
  itself; run now runs it once more, resume is refused, `change` moves it (it runs again) or makes it repeat. The tools
  answer when a schedule runs (`when`: "every 13h", "once at …", "ran once at …"); the rail shows "once, in 2h" and
  "done", done ones last.
- A run's input tells the agent to answer with exactly `NO_REPLY` when there is nothing worth reporting: in a Discord
  channel's session nothing is posted.

### Changed

- The rail's Automations section takes one line: it is folded until opened (kept per person on the device), with the
  count of schedules, and stands below the sessions instead of above them.

## [0.1.0]

### Added

- Schedules that wake a session's agent on a timer: each run sends the schedule's task to the session's main
  conversation, and the agent's answer is the report.
- The agents' schedule tools (`badlogic__automation__tools__*`): schedule, list, change, pause, resume, run and remove,
  on their own session's schedules, one switch each.
- The coding rail's Automations section for the Pi's owners: every schedule, its session, Pause or Resume, Run now and
  Delete.
