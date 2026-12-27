// The owners' Automations section in the coding rail. The selection supplies order and status; the management
// listing supplies the native rows and their permissions only while the section is expanded.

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
	useManagedThings,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	useSelection,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import {
	type CodingRailSection,
	type LevelThings,
	type RailAction,
	type RailModel,
	type RailRow,
	RailRowView,
} from "@earendil-works/pi-roam/v1/web/coding";
import { type CSSProperties, createContext, memo, type ReactNode, useContext, useMemo } from "react";
import styles from "./automation.module.css";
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
	const parents = useTargetNames({ workspaces: rows.map((row) => row.parent) });
	const grouping = model.source.useGrouping();
	const sectionModel = useMemo<RailModel>(
		() => ({
			...model,
			look: (row) => ({ ...model.look(row), lead: "none", line: AutomationWhen }),
		}),
		[model],
	);
	return (
		<Clock>
			{rows.map((row) => (
				<AutomationItem
					key={row.row}
					model={sectionModel}
					grouping={grouping}
					inSession={parents.workspaces.get(row.parent)?.kind === SessionWorkspace.name}
					row={row}
				/>
			))}
		</Clock>
	);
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

/** Only the overview marks rows whose parent is a session, not the session's own Things list. */
export const OPEN_SESSION: RailAction = {
	id: automationPlugin.id("open-session"),
	title: messages.message("openSession"),
	icon: ChatBubbleIcon,
	order: 10,
	appliesTo: (row) =>
		row.kind === "thing" &&
		row.thingKind === AutomationKind.name &&
		"automationInSession" in row &&
		row.automationInSession === true,
	run: async (row, _ctx, links) => {
		links.open({ kind: "workspace", workspace: row.workspace });
	},
};

const Now = createContext(0);
const Summary = createContext<AutomationSummary | null>(null);

function Clock({ children }: { readonly children: ReactNode }) {
	return <Now.Provider value={useMinuteClock()}>{children}</Now.Provider>;
}

function AutomationWhen() {
	const now = useContext(Now);
	const shown = useContext(Summary);
	const { t } = useMessages(messages);
	return <span data-automation-when="">{shown === null ? "" : statusText(shown, now, t)}</span>;
}

const HERE = { kind: AutomationKind, from: "here" } as const;

// The rail caches a listing's rows by path identity. Local things need only their own workspace.
const paths = new WeakMap<ReturnType<typeof useManagedThings>, readonly WorkspaceId[]>();
const byId = new WeakMap<LevelThings, Map<ThingId, RailRow>>();

const AutomationItem = memo(function AutomationItem({
	row,
	inSession,
	grouping,
	model,
}: {
	readonly row: SelectionRow<ThingId>;
	readonly inSession: boolean;
	readonly grouping: ReturnType<RailModel["source"]["useGrouping"]>;
	readonly model: RailModel;
}) {
	const listed = useManagedThings(row.parent, HERE);
	if (listed.kind === "failed") return <ErrorLine text={listed.error} />;
	if (listed.kind !== "ready") return null;
	let path = paths.get(listed);
	if (!path) {
		path = [row.parent];
		paths.set(listed, path);
	}
	const things = model.things(row.parent, path, listed, grouping);
	if (things.kind === "failed") return <ErrorLine text={things.error} />;
	if (things.kind !== "ready") return null;
	let items = byId.get(things);
	if (!items) {
		items = new Map();
		for (const group of things.here) for (const item of group.rows) items.set(item.thing, item);
		byId.set(things, items);
	}
	const item = items.get(row.row);
	if (!item) return null;
	// Cast: the things layer checks an automation's summary against its kind's (none until it is first published).
	const shown = row.summary as AutomationSummary | null;
	const automation = { ...item, automationInSession: inSession };
	return (
		<SideNavigation.Item
			className={styles.automation}
			data-automation-done={shown?.phase === "done" ? "" : undefined}
			data-automation-row={row.row}
			style={{ "--rail-depth": 1 } as CSSProperties}
		>
			<Summary.Provider value={shown}>
				<RailRowView model={model} row={automation} />
			</Summary.Provider>
		</SideNavigation.Item>
	);
});
