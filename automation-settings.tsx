// An automation's Settings part and status line: the one way to look at one and change it. Its task (a row opening its
// editor), how often it repeats, its next run, whether it is paused, how its last run went, and Run now; read only for
// a reader without Edit. Its name, Share, Move and Delete are the Settings face's own, around it.

import { Button, Chip, Field, Notice, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { epochOf } from "@earendil-works/pi-roam/v1";
import {
	type Access,
	ActionRow,
	BoltIcon,
	ErrorLine,
	RowList,
	RowNote,
	SheetFrame,
	SwitchRow,
	TextRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useSheet,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import styles from "./automation.module.css";
import { type AutomationKind, type AutomationSummary, TASK_MAX, type Timing } from "./contract.ts";
import { messages } from "./messages.ts";
import { ONCE } from "./slots.ts";
import { EveryRow, everyWords, statusText, TimeRow, timeText, useMinuteClock } from "./when.tsx";

/** What the status line reads. */
export const STATUS_READ = ["timing"] as const;

/** What the Settings part reads. */
export const SETTINGS_READ = ["task", "timing", "wakes"] as const;

/** An automation as Edit gives it. */
type Edit = Access<typeof AutomationKind.contract, "edit">;

/** The status line under the automation's name. */
export function AutomationStatus({ held }: ThingSettingsProps<typeof AutomationKind, typeof STATUS_READ>) {
	const { t } = useMessages(messages);
	const now = useMinuteClock();
	const shown = summaryOf(held.data.timing);
	const text = statusText(shown, now, t);
	return shown.failed && shown.phase !== "paused" ? (
		<Chip.Root data-automation-status="" density="compact" semantic="negative" variant="soft">
			<Chip.Label>{text}</Chip.Label>
		</Chip.Root>
	) : (
		<Text data-automation-status="">{text}</Text>
	);
}

/** `timing` as a list shows it. */
function summaryOf({ every, nextAt, paused, done, lastError }: Timing): AutomationSummary {
	const shared = { rank: 0, once: every === ONCE, failed: lastError !== "" };
	if (done) return { phase: "done", ...shared };
	return paused ? { phase: "paused", ...shared } : { phase: "waiting", nextAt, ...shared };
}

/** The editor of the task. */
const TASK = "task";

/** The Settings part (see the file's head). */
export function AutomationSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof AutomationKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { task, timing, wakes } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(edit);
	const sheet = useSheet();
	const { every, nextAt, paused, done, lastAt, runs, lastError } = timing;
	const nextLabel = done ? t("runAgain") : every === ONCE ? t("runsAt") : t("next");
	return (
		<Stack align="stretch" data-automation-settings="" gap="small">
			{wakes ? null : <RowNote data={{ "data-automation-no-session": "" }}>{t("noSession")}</RowNote>}
			<RowList>
				<TextRow
					data={{ "data-automation-task": "" }}
					empty=""
					{...(edit === undefined ? { whole: true } : { onChoose: () => sheet.open(TASK) })}
					text={task}
				/>
				{edit === undefined ? (
					<ValueRow label={t("repeats")} value={every === ONCE ? t("never") : everyWords(every, t)} />
				) : (
					<EveryRow every={every} onPick={(every) => action.run((ctx) => edit.change({ every }, ctx))} t={t} />
				)}
				{edit !== undefined ? (
					<TimeRow
						at={done ? undefined : nextAt}
						label={nextLabel}
						onChange={(at) => action.run((ctx) => edit.change({ next: epochOf(at) }, ctx))}
					/>
				) : done ? null : (
					<ValueRow label={nextLabel} value={timeText(nextAt)} />
				)}
				{done ? null : (
					<SwitchRow
						checked={paused}
						data={{ "data-automation-paused": "" }}
						disabled={action.pending}
						label={t("pause")}
						{...(edit === undefined
							? {}
							: {
									onChange: (on: boolean) =>
										action.run((ctx) => (on ? edit.pause({}, ctx) : edit.resume({}, ctx))),
								})}
					/>
				)}
				<ValueRow label={t("last")} value={lastAt === 0 ? t("never") : timeText(lastAt)} />
				<ValueRow data={{ "data-automation-runs": "" }} label={t("runs")} value={`${runs}`} />
				{edit === undefined ? null : (
					<ActionRow
						data={{ "data-automation-run": "" }}
						disabled={action.pending}
						Icon={BoltIcon}
						label={t("runNow")}
						onChoose={() => action.run((ctx) => edit.runNow({}, ctx))}
					/>
				)}
			</RowList>
			<ErrorLine text={action.error} />
			{lastError === "" ? null : (
				<Notice.Root data-automation-last-error="" live={false} semantic="negative">
					<Notice.Icon />
					<Notice.Title>{`${t("lastError")}: ${lastError}`}</Notice.Title>
				</Notice.Root>
			)}
			{sheet.isOpen(TASK) && edit !== undefined ? (
				<SheetFrame onClose={sheet.close} title={t("task")}>
					<TaskEditor edit={edit} onSaved={sheet.close} task={task} />
				</SheetFrame>
			) : null}
		</Stack>
	);
}

/** The task's editor: saved with Save, which closes it; a refusal shows in it. */
function TaskEditor({
	task,
	edit,
	onSaved,
}: {
	readonly task: string;
	readonly edit: Edit;
	readonly onSaved: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(edit);
	const [draft, setDraft] = useState(task);
	return (
		<Stack align="stretch" gap="small">
			<TaskField label="titled" onChange={setDraft} value={draft} />
			<ErrorLine text={action.error} />
			<Stack align="end">
				<Button
					data-automation-task-save=""
					disabled={draft.trim() === ""}
					onClick={() =>
						action
							.run((ctx) => edit.change({ task: draft }, ctx))
							.then((result) => {
								if (result.kind === "done") onSaved();
							})
					}
					pending={action.pending}
				>
					{t("save")}
				</Button>
			</Stack>
		</Stack>
	);
}

/** A task's field, with what a task is under it. */
export function TaskField({
	value,
	onChange,
	label,
}: {
	readonly value: string;
	readonly onChange: (task: string) => void;
	/** `shown`: the label over it; `titled`: its sheet's title says it, and the field takes the focus. */
	readonly label: "shown" | "titled";
}) {
	const { t } = useMessages(messages);
	return (
		<Field.Root className={styles.task}>
			{label === "shown" ? <Field.Label>{t("task")}</Field.Label> : null}
			<TextArea
				aria-label={label === "titled" ? t("task") : undefined}
				autoFocus={label === "titled"}
				data-automation-task-field=""
				maxLength={TASK_MAX}
				onValueChange={onChange}
				rows={label === "titled" ? 10 : 4}
				value={value}
			/>
			<Field.Description>{t("taskHint")}</Field.Description>
		</Field.Root>
	);
}
