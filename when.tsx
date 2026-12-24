// When an automation runs, in the words people read: its status beside its name ("in 3h", "once, in 2h", "paused",
// "done", "failed"), and the rows its make form and Settings choose its interval and time with.

import type { MessagesOf, Translator } from "@earendil-works/pi-roam/v1";
import { PickRow, ValueRow } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useId, useState } from "react";
import styles from "./automation.module.css";
import type { AutomationSummary } from "./contract.ts";
import type { messages } from "./messages.ts";
import { ONCE } from "./slots.ts";

/** The plugin's translator. */
export type T = Translator<typeof messages.namespace, MessagesOf<typeof messages>>;

/**
 * Status `shown` as of `now`: "done", "paused", "in 3h", "once, in 2h", or for a last run that failed "failed", with
 * the next one's time while there is one.
 */
export function statusText(shown: AutomationSummary, now: number, t: T): string {
	switch (shown.phase) {
		case "done":
			return shown.failed ? t("failed") : t("done");
		case "paused":
			return t("paused");
		case "waiting": {
			const until = untilText((shown.nextAt ?? now) - now, t);
			if (shown.failed) return t("failedNext", until);
			return shown.once ? t("once", until) : until;
		}
	}
}

/** How long until a run `ms` from now, in its largest whole unit; "due now" once it is due. */
function untilText(ms: number, t: T): string {
	if (ms <= 0) return t("dueNow");
	const minutes = Math.ceil(ms / 60_000);
	if (minutes < 60) return t("inMinutes", minutes);
	const hours = Math.round(minutes / 60);
	if (hours < 48) return t("inHours", hours);
	return t("inDays", Math.round(hours / 24));
}

/** The time now, renewed each half minute while the caller is shown: its "in 3h" stays current. */
export function useMinuteClock(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, []);
	return now;
}

/** The intervals people pick from, in minutes: once, then from the shortest to a week (agents may set any). */
const INTERVALS = [ONCE, 15, 30, 60, 3 * 60, 6 * 60, 12 * 60, 24 * 60, 7 * 24 * 60] as const;

/** Interval `minutes` in words: "Once", "Every 3 hours", "Every week". */
export function everyWords(minutes: number, t: T): string {
	if (minutes === ONCE) return t("onlyOnce");
	if (minutes % (24 * 60) === 0) return t("everyDays", minutes / (24 * 60));
	if (minutes % 60 === 0) return t("everyHours", minutes / 60);
	return t("everyMinutes", minutes);
}

/** The interval's row: `every` in words, picked from `INTERVALS` (and its own, one an agent set); read only without `onPick`. */
export function EveryRow({
	every,
	onPick,
	t,
}: {
	readonly every: number;
	readonly onPick: ((every: number) => void) | undefined;
	readonly t: T;
}) {
	const offered = INTERVALS.some((minutes) => minutes === every)
		? INTERVALS
		: [...INTERVALS, every].sort((a, b) => a - b);
	return (
		<PickRow
			data={{ "data-automation-every": "" }}
			label={t("repeats")}
			{...(onPick === undefined ? {} : { onPick: (value: string) => onPick(Number(value)) })}
			options={offered.map((minutes) => ({ value: `${minutes}`, label: everyWords(minutes, t) }))}
			value={`${every}`}
		/>
	);
}

/**
 * A time's row, typed or picked in the reader's zone, to the minute: `at` as chosen last (`undefined`: none), told to
 * `onChange` once the field is left or on Enter (while typing it passes through times nobody means).
 */
export function TimeRow({
	label,
	at,
	onChange,
}: {
	readonly label: string;
	readonly at: number | undefined;
	readonly onChange: (at: number) => void;
}) {
	const id = useId();
	const [draft, setDraft] = useState<string | undefined>(undefined);
	const chosen = at === undefined ? "" : fieldTime(at);
	const settle = () => {
		if (draft === undefined) return;
		setDraft(undefined);
		// A field left half typed is empty: the time before stays.
		if (draft !== "" && draft !== chosen) onChange(new Date(draft).getTime());
	};
	return (
		<ValueRow
			control={
				<input
					className={styles.time}
					data-automation-time=""
					id={id}
					onBlur={settle}
					onChange={(event) => setDraft(event.currentTarget.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") settle();
					}}
					type="datetime-local"
					value={draft ?? chosen}
				/>
			}
			label={<label htmlFor={id}>{label}</label>}
		/>
	);
}

/** Time `at` as a `datetime-local` field holds it: the reader's zone, to the minute. */
function fieldTime(at: number): string {
	const date = new Date(at);
	const two = (part: number) => `${part}`.padStart(2, "0");
	const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
	return `${day}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** Time `at` in the reader's locale and zone, to the minute. */
export function timeText(at: number): string {
	return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
