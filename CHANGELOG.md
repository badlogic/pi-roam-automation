## [Unreleased]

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
