// The coding rail's Automations section, for the Pi's owners, below the tree and above Archive (in Pi Roam 1.11.0,
// whose Archive is part of the tree, below it): one line with the count of schedules, folded until the person opens it
// (kept per person on this device), as Archive is. Open, it lists every schedule (`AutomationOverview`), the next to
// run first and one-offs that are done last (muted), each a link to the session it wakes with when it runs next ("in
// 3h", "once, in 2h", "done"), and a button opening its sheet (`ScheduleSheet`). Nothing at all, its line neither,
// while there is no schedule or the reader is no owner (the overview refuses them). The hold is the rail's for the
// app's life: the rail stays mounted, also in a phone's closed drawer.

import { Button, IconButton, SideNavigation } from "@earendil-works/elanor-react";
import { bool, type MessagesOf, type Translator, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	CalendarMonthIcon,
	ErrorLine,
	KeyboardArrowDownIcon,
	MoreHorizIcon,
	plugin,
	type Target,
	useHeld,
	useLinks,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection } from "@earendil-works/pi-roam/v1/web/coding";
import { type CSSProperties, memo, useEffect, useMemo, useState } from "react";
import { messages } from "./messages.ts";
import { AutomationOverview, type ScheduleRow } from "./own.ts";
import { automationPlugin } from "./plugin.ts";
import { type OverviewCalls, ScheduleSheet } from "./schedule-sheet.tsx";
import { isDone, ONCE } from "./slots.ts";

/** What the section reads of the overview. */
const READ = ["schedules"] as const;

/** Whether the section is open, kept per person on this device: folded until the person opens it. */
const Open = plugin("badlogic.automation").pageSlot<boolean>("rail-open", {
	initial: false,
	stored: { version: 1, schema: bool() },
});

/** The section's entry in `CodingRailSections`: below Places (50), above Archive (90 where it has an entry). */
export const AUTOMATIONS_SECTION: CodingRailSection = {
	slot: "body",
	part: automationPlugin.id("automations"),
	order: 70,
	component: AutomationsSection,
};

/** The section (see the file's head). */
function AutomationsSection(_props: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = usePageSlot(Open);
	const hold = useHeld(AutomationOverview, {}, READ);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready") return null;
	const { rows, more } = hold.held.data.schedules;
	if (rows.length === 0) return null;
	return (
		<SideNavigation.Root aria-label={t("automations")} data-automation-section={open ? "open" : "folded"}>
			<SideNavigation.List>
				<SideNavigation.Item>
					<FoldLine
						count={more ? `${rows.length}+` : `${rows.length}`}
						onToggle={setOpen}
						open={open}
						title={t("automations")}
					/>
				</SideNavigation.Item>
				{open ? <ScheduleItems overview={hold.held.plain} rows={rows} /> : null}
			</SideNavigation.List>
			{open && more ? <ErrorLine text={t("more")} /> : null}
		</SideNavigation.Root>
	);
}

/** The schedules' rows, mounted only while the section is open, and their clock with them. */
function ScheduleItems({
	rows,
	overview,
}: {
	readonly rows: readonly ScheduleRow[];
	readonly overview: OverviewCalls;
}) {
	const now = useMinuteClock();
	// The overview's order is the next run's; a done one-off has none (0), so it would come first.
	const shown = useMemo(
		() => [...rows.filter((row) => !isDone(row.nextAt)), ...rows.filter((row) => isDone(row.nextAt))],
		[rows],
	);
	return shown.map((row) => <ScheduleItem key={row.schedule} now={now} overview={overview} row={row} />);
}

/** The section's one line, as the rail's Archive: a button over the whole line, its count and caret at its end. */
function FoldLine({
	title,
	count,
	open,
	onToggle,
}: {
	readonly title: string;
	readonly count: string;
	readonly open: boolean;
	readonly onToggle: (open: boolean) => void;
}) {
	const { height, font } = useRowLook();
	return (
		<Button
			aria-expanded={open}
			data-automation-fold=""
			hierarchy="tertiary"
			onClick={() => onToggle(!open)}
			style={{ ...FOLD_LINE, font, minBlockSize: height }}
		>
			<span style={ICON}>
				<CalendarMonthIcon />
			</span>
			<span style={{ ...ONE_LINE, flex: 1, minWidth: 0 }}>{title}</span>
			<span style={{ flex: "none", font: "var(--semantic-typography-ui-tertiary)" }}>{count}</span>
			<span aria-hidden style={{ ...ICON, rotate: open ? undefined : "-90deg" }}>
				<KeyboardArrowDownIcon />
			</span>
		</Button>
	);
}

/** A line's least height and its name's type, as the rail's rows': 32 px, on a phone 40 px and the larger type. */
function useRowLook(): { readonly height: string; readonly font: string } {
	const narrow = useNarrowViewport();
	return {
		height: `var(--semantic-dimension-size-${narrow ? "large" : "medium"})`,
		font: `var(--semantic-typography-ui-${narrow ? "primary" : "secondary"})`,
	};
}

/** A text on one line, ending in an ellipsis when longer than its room. */
const ONE_LINE: CSSProperties = {
	display: "block",
	overflow: "hidden",
	textOverflow: "ellipsis",
	whiteSpace: "nowrap",
};

/** An icon's box in the fold line. */
const ICON: CSSProperties = {
	display: "inline-flex",
	flex: "none",
	inlineSize: "var(--semantic-dimension-size-icon)",
	color: "var(--semantic-color-icon-secondary)",
};

/**
 * The fold line on the rail's columns: `--rail-row-start` and `--rail-row-end` are the coding rail's (0.5rem in a rail
 * that sets none); its hover fill neutral, as the rail's rows'. The cast: CSSProperties has no custom properties.
 */
const FOLD_LINE = {
	"--semantic-color-background-fill-ghost-hover": "var(--semantic-color-background-fill-ghost-neutral-hover)",
	"--semantic-color-background-fill-ghost-active": "var(--semantic-color-background-fill-ghost-neutral-active)",
	inlineSize: "100%",
	justifyContent: "flex-start",
	gap: "var(--semantic-dimension-space-control-gap-large)",
	paddingBlock: 0,
	paddingInline: "var(--rail-row-start, 0.5rem) var(--rail-row-end, 0.5rem)",
	color: "var(--semantic-color-text-secondary)",
	textAlign: "start",
} as CSSProperties;

/** One schedule's row: a link to its session, when it runs next, and its sheet's button. */
const ScheduleItem = memo(function ScheduleItem({
	row,
	now,
	overview,
}: {
	readonly row: ScheduleRow;
	readonly now: number;
	readonly overview: OverviewCalls;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const sheet = useSheet();
	// Cast: a session is a workspace, by the same id.
	const target: Target = { kind: "workspace", workspace: row.session as unknown as WorkspaceId };
	const { height, font } = useRowLook();
	const done = isDone(row.nextAt);
	return (
		<SideNavigation.Item data-automation-done={done ? "" : undefined} data-automation-row={row.schedule}>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: 4,
					minBlockSize: height,
					...(done ? { opacity: 0.55 } : {}),
				}}
			>
				<SideNavigation.Link
					href={links.href(target)}
					onClick={(event) => {
						if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
						event.preventDefault();
						links.open(target);
					}}
					style={{ ...ROW_LINK, font }}
				>
					<span style={ONE_LINE}>{row.name}</span>
				</SideNavigation.Link>
				<span data-automation-when="" style={WHEN}>
					<When now={now} row={row} />
				</span>
				<IconButton
					aria-label={t("manage", row.name)}
					data-automation-manage={row.schedule}
					hierarchy="tertiary"
					onClick={() => sheet.open("schedule")}
				>
					<MoreHorizIcon />
				</IconButton>
			</div>
			{sheet.isOpen("schedule") ? (
				<ScheduleSheet onClose={sheet.close} overview={overview} row={row} target={target} />
			) : null}
		</SideNavigation.Item>
	);
});

/** A row's link: its name starts under the fold line's title, past its icon. */
const ROW_LINK: CSSProperties = {
	flex: 1,
	minWidth: 0,
	paddingInlineStart:
		"calc(var(--rail-row-start, 0.5rem) + var(--semantic-dimension-size-icon) + var(--semantic-dimension-space-control-gap-large))",
};

/** A row's time, before its button. */
const WHEN: CSSProperties = {
	flex: "none",
	color: "var(--semantic-color-text-secondary)",
	font: "var(--semantic-typography-ui-tertiary)",
};

/** When schedule `row` runs as of `now`: "done", "paused", "in 3h", or for a one-off "once, in 3h". */
function When({ row, now }: { readonly row: ScheduleRow; readonly now: number }) {
	const { t } = useMessages(messages);
	if (isDone(row.nextAt)) return t("done");
	if (row.paused) return t("paused");
	const until = untilText(row.nextAt - now, t);
	return row.every === ONCE ? t("once", until) : until;
}

/** How long until a run `ms` from now, in its largest whole unit; "due now" once it is due. */
function untilText(ms: number, t: Translator<typeof messages.namespace, MessagesOf<typeof messages>>): string {
	if (ms <= 0) return t("dueNow");
	const minutes = Math.ceil(ms / 60_000);
	if (minutes < 60) return t("inMinutes", minutes);
	const hours = Math.round(minutes / 60);
	if (hours < 48) return t("inHours", hours);
	return t("inDays", Math.round(hours / 24));
}

/** The time now, renewed each half minute while the rows are shown: the rows' "in 3h" stays current. */
function useMinuteClock(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, []);
	return now;
}
