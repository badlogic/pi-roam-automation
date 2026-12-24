// An automation's make form, as rows under the add sheet's name and Make: its task, how often it repeats (or once) and
// its first run. Named by its task's first line until the person names it. Outside a session it says where one belongs.

import { Stack } from "@earendil-works/elanor-react";
import { epochOf, type InputOf } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type MakeProps,
	RowList,
	RowNote,
	useMakeState,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { TaskField } from "./automation-settings.tsx";
import type { AutomationKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { ONCE } from "./slots.ts";
import { EveryRow, TimeRow } from "./when.tsx";

/** What the form reads of the place: what kind it is. */
const INFO = ["info"] as const;

/** A day, in minutes: what the form starts with. */
const DAILY = 24 * 60;

/** The longest name the form proposes. */
const NAME_LENGTH = 40;

/** The form (see the file's head). */
export function AutomationMake({ workspace, prefill, onState }: MakeProps<InputOf<typeof AutomationKind>>) {
	const { t } = useMessages(messages);
	const place = useWorkspace(workspace, INFO);
	const kind = place.kind === "ready" ? place.held.data.info.kind : undefined;
	const [task, setTask] = useState(prefill?.task ?? "");
	const [every, setEvery] = useState(prefill?.every ?? DAILY);
	const [first, setFirst] = useState<number>(() => prefill?.first ?? nextHour(Date.now()));
	useMakeState(onState, () => {
		if (kind === undefined) return { kind: "waiting" };
		if (kind !== SessionWorkspace.name) return { kind: "missing", line: t("notASession") };
		const name = nameOf(task);
		if (name === "") return { kind: "missing", line: t("taskMissing") };
		return { kind: "ready", input: { task, every, first: epochOf(first) }, name };
	}, [kind, task, every, first, t]);
	if (kind !== undefined && kind !== SessionWorkspace.name)
		return <RowNote data={{ "data-automation-no-session": "" }}>{t("notASession")}</RowNote>;
	return (
		<Stack align="stretch" data-automation-make="" gap="small">
			<TaskField label="shown" onChange={setTask} value={task} />
			<RowList>
				<EveryRow every={every} onPick={setEvery} t={t} />
				<TimeRow at={first} label={every === ONCE ? t("runsAt") : t("firstRun")} onChange={setFirst} />
			</RowList>
		</Stack>
	);
}

/** The first full hour after `now`, at least a few minutes ahead: a time a person reads at a glance. */
function nextHour(now: number): number {
	const date = new Date(now + 5 * 60_000);
	date.setHours(date.getHours() + 1, 0, 0, 0);
	return date.getTime();
}

/** The name task `task` proposes: its first line, cut at a word. */
function nameOf(task: string): string {
	const line = task.trim().split("\n", 1)[0]!.trim();
	if (line.length <= NAME_LENGTH) return line;
	const cut = line.slice(0, NAME_LENGTH);
	const word = cut.lastIndexOf(" ");
	return `${word > 0 ? cut.slice(0, word) : cut}…`;
}
