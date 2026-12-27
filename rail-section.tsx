// The coding rail's Automations section, for the Pi's owners, below the tree and above Archive (in Pi Roam 1.11.0,
// whose Archive is part of the tree, below it): one line with the count of automations, folded until the person opens
// it (kept per person on this device), as Archive is. Open, it lists every automation of the Pi (the Selection
// `Automations`), the next to run first, then the paused and last the done, each a link to the automation
// itself, where everything about it is, with its status ("in 3h", "once, in 2h", "done"). Nothing at all, its line
// neither, while there is none or the reader is no owner (the Selection is the owners'). The hold is the rail's for the
// app's life: the rail stays mounted, also in a phone's closed drawer.

import { Button, SideNavigation } from "@earendil-works/elanor-react";
import { bool, type SelectionRow, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	CalendarMonthIcon,
	ChatBubbleIcon,
	ErrorLine,
	KeyboardArrowDownIcon,
	plugin,
	useAction,
	useLocate,
	useManagedThings,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	useSelection,
} from "@earendil-works/pi-roam/v1/web";
import {
	type CodingRailRow,
	type CodingRailSection,
	type RailModel,
	RailRowView,
} from "@earendil-works/pi-roam/v1/web/coding";
import { type CSSProperties, memo, useMemo } from "react";
import { AutomationKind, type AutomationSummary, Automations } from "./contract.ts";
import { messages } from "./messages.ts";
import { automationPlugin } from "./plugin.ts";
import { statusText, useMinuteClock } from "./when.tsx";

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

/** The section's list's own screen: the rail is the page's, whatever it shows. */
const SCREEN = automationPlugin.id("rail");

/** The section (see the file's head). */
function AutomationsSection({ root, model }: { readonly root: WorkspaceId; readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = usePageSlot(Open);
	const list = useSelection(Automations, { workspace: root, screen: SCREEN });
	const action = useAction();
	if (list.kind === "failed") return <ErrorLine text={list.error} />;
	if (list.kind !== "ready" || list.rows.length === 0) return null;
	return (
		<SideNavigation.Root aria-label={t("automations")} data-automation-section={open ? "open" : "folded"}>
			<SideNavigation.List>
				<SideNavigation.Item>
					<FoldLine
						count={list.moreAfter ? `${list.rows.length}+` : `${list.rows.length}`}
						onToggle={setOpen}
						open={open}
						title={t("automations")}
					/>
				</SideNavigation.Item>
				{open ? <AutomationItems model={model} rows={list.rows} /> : null}
			</SideNavigation.List>
			{open && list.moreAfter ? (
				<Button
					data-automation-more=""
					hierarchy="tertiary"
					onClick={() => action.run((ctx) => list.more(ctx))}
					pending={action.pending}
				>
					{t("more")}
				</Button>
			) : null}
			<ErrorLine text={action.error} />
		</SideNavigation.Root>
	);
}

/** The automations' rows, mounted only while the section is open, and their clock with them. */
function AutomationItems({
	rows,
	model,
}: {
	readonly model: RailModel;
	readonly rows: readonly SelectionRow<ThingId>[];
}) {
	const now = useMinuteClock();
	const sectionModel = useMemo<RailModel>(
		() => ({
			...model,
			look: (row) => ({ ...model.look(row), lead: "none" }),
		}),
		[model],
	);
	return rows.map((row) => <AutomationItem key={row.row} model={sectionModel} now={now} row={row} />);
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
			<span data-automation-title="" style={{ ...ONE_LINE, flex: 1, minWidth: 0 }}>
				{title}
			</span>
			<span style={{ flex: "none", font: "var(--semantic-typography-ui-tertiary)" }}>{count}</span>
			<span aria-hidden style={{ ...ICON, rotate: open ? undefined : "-90deg" }}>
				<KeyboardArrowDownIcon />
			</span>
		</Button>
	);
}

/** A line's least height and its name's type, as the rail's rows': 32 px, on a phone 40 px and the larger type. */
function useRowLook() {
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

export const AUTOMATION_ROW: CodingRailRow = {
	kind: AutomationKind.name,
	line: ({ row }) =>
		"automationStatus" in row && typeof row.automationStatus === "string" ? (
			<span data-automation-when="">{row.automationStatus}</span>
		) : null,
	actions: [
		{
			id: automationPlugin.id("open-session"),
			title: messages.message("openSession"),
			icon: ChatBubbleIcon,
			order: 10,
			appliesTo: (row) => "automationInSession" in row && row.automationInSession === true,
			run: async (row, _ctx, links) => {
				links.open({ kind: "workspace", workspace: row.workspace });
			},
		},
	],
};

const HERE = { kind: AutomationKind, from: "here" } as const;

const AutomationItem = memo(function AutomationItem({
	row,
	now,
	model,
}: {
	readonly row: SelectionRow<ThingId>;
	readonly now: number;
	readonly model: RailModel;
}) {
	const { t } = useMessages(messages);
	const located = useLocate({ kind: "workspace", workspace: row.parent });
	const listed = useManagedThings(row.parent, HERE);
	const grouping = model.source.useGrouping();
	if (located.kind === "failed") return <ErrorLine text={located.error} />;
	if (located.kind !== "ready") return null;
	const path = located.path.map((part) => part.workspace);
	const things = model.things(row.parent, path, listed, grouping);
	if (things.kind === "failed") return <ErrorLine text={things.error} />;
	if (things.kind !== "ready") return null;
	const item = things.here.flatMap((group) => group.rows).find((item) => item.thing === row.row);
	if (!item) return null;
	// Cast: the things layer checks an automation's summary against its kind's (none until it is first published).
	const shown = row.summary as AutomationSummary | null;
	const automation = {
		...item,
		automationStatus: shown === null ? "" : statusText(shown, now, t),
		automationInSession: located.path.at(-1)?.kind === SessionWorkspace.name,
	};
	return (
		<SideNavigation.Item
			data-automation-done={shown?.phase === "done" ? "" : undefined}
			data-automation-row={row.row}
			style={{ "--rail-depth": 1 } as CSSProperties}
		>
			<RailRowView model={model} row={automation} />
		</SideNavigation.Item>
	);
});
