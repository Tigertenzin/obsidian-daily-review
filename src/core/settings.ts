import type { GridSizes } from "./sizes";
export type Kind = "daily" | "weekly" | "monthly" | "quarterly" | "yearly";

/** Display order, and the tie-break order when two notes share an anchor date. */
export const KINDS: Kind[] = ["daily", "weekly", "monthly", "quarterly", "yearly"];

/** Kind tags are checked longest period first; a note with none of them is daily. */
export const KIND_TAG_ORDER: Kind[] = ["yearly", "quarterly", "monthly", "weekly"];

export type MissingStatus = "reviewed" | "unreviewed";
export type MatchMode = "contains" | "exact" | "regex";
export type UnknownMarks = "ignore" | "open" | "settled";
export type HighlightStyle = "tint" | "bar" | "checkbox" | "none";
export type SortMode = "oldest" | "newest" | "most-open" | "most-tasks";

/** How the week is arranged, where there's room. */
export const WEEK_LAYOUTS = { grid: "Grid (4 × 2)", rows: "Rows", pages: "Days and notes page" } as const;
/** What separates one day from the next. */
export const WEEK_DIVIDERS = { cards: "Cards", lines: "Lines" } as const;
export const WEEK_SIDES = { right: "Week notes on the right", left: "Week notes on the left" } as const;

/** A small button at the foot of each day. */
export interface DayButton {
	type: "daily" | "journal" | "note" | "command";
	/** Lucide icon name. */
	icon: string;
	/** Tooltip. */
	label: string;
	/** Note name with the date in braces, or a command id. Unused for daily and journal. */
	value: string;
}

export interface KindSettings {
	/** Whether notes of this kind are part of the review at all. */
	enabled: boolean;
	/** Tag that marks a note as this kind (without '#'). Unused for daily. */
	tag: string;
	/** moment.js format of the note's title. */
	titleFormat: string;
	/** What a note with no status field counts as. */
	missingStatus: MissingStatus;
	/** Overrides the shared status field for this kind (empty = use the shared one). */
	statusField: string;
	/**
	 * Value that means "reviewed" in this kind's own status field. Empty = the shared
	 * rule: anything other than the unreviewed value counts as reviewed.
	 */
	reviewedValue: string;
	/** Whether "Mark reviewed" can write to notes of this kind. */
	canMarkReviewed: boolean;
}

export interface ItemType {
	id: string;
	label: string;
	/** CSS colour. Empty = the theme's accent colour. */
	color: string;
	/** Patterns that pick out this type's section headings. */
	headings: string[];
	match: MatchMode;
	enabled: boolean;
	/** Optional `domain → label` map, shown as a small label on open items with a link. */
	domainLabels: Record<string, string>;
}

export interface OtherType {
	label: string;
	color: string;
	/** Hidden "Other" items still show on the page but aren't counted or highlighted. */
	hidden: boolean;
}

/** Where a day's extra notes go on the review page. */
export type ExtraLayout = "below" | "pages";

/**
 * A folder of extra notes ("scraps") with a date in their file name. Each one is shown
 * with the daily note for its date, and has its own review state.
 */
export interface ExtraFolder {
	id: string;
	/** Vault path of the folder; empty means the whole vault. */
	folder: string;
	/** Shown on the page and in the queue. Empty = the folder's own name. */
	label: string;
	/** CSS colour of the scrap's card. Empty = a theme yellow. */
	color: string;
	enabled: boolean;
	subfolders: boolean;
	/** moment.js format of the date in the file name. */
	dateFormat: string;
	/**
	 * The whole file name, as a regular expression in which `{date}` stands for the date.
	 * Without `{date}`, it is what may follow the date (the name starts with the date).
	 */
	pattern: string;
	/** Frontmatter field holding the review state. Empty = the daily notes' field. */
	statusField: string;
	missingStatus: MissingStatus;
	/** Type for items under no matching heading. Empty = Other. */
	defaultType: string;
	/**
	 * Where a scrap's title comes from: its file name without the date, or the note's
	 * first H1 (left off the page, since it's the title). Falls back to the file name.
	 */
	titleFrom: "filename" | "heading";
	/** Show each scrap's garden status: its tag under the garden tag prefix. */
	showGarden: boolean;
}

export const DEFAULT_EXTRA_FOLDER: Omit<ExtraFolder, "id"> = {
	folder: "", label: "", color: "", enabled: true, subfolders: true, dateFormat: "YYYY-MM-DD",
	pattern: "{date}.*", statusField: "", missingStatus: "unreviewed", defaultType: "",
	titleFrom: "filename", showGarden: false,
};

export interface Settings {
	folder: string;
	membershipTag: string;
	/** Tags under this prefix (such as garden/Sapling🌱) are a scrap's garden status. */
	gardenTagPrefix: string;
	kinds: Record<Kind, KindSettings>;
	titlePrefixMatch: boolean;
	statusField: string;
	unreviewedValue: string;
	sectionLevel: number;
	itemTypes: ItemType[];
	other: OtherType;
	openMarks: string[];
	settledMarks: string[];
	unknownMarks: UnknownMarks;
	taskTag: string;
	hiddenBlockLanguages: string[];
	/** Callout types (`> [!type]`) left off the page, with everything inside them. */
	hiddenCalloutTypes: string[];
	hideNavLine: boolean;
	hideTitleHeading: boolean;
	highlightStyle: HighlightStyle;
	allowCheckingItems: boolean;
	useTasksPlugin: boolean;
	showStatusBar: boolean;
	/** How the status bar count looks: icon and text, icon and number, or text only. */
	statusBarStyle: "icon-text" | "icon-number" | "text";
	/** Remembered view state. */
	showReviewed: boolean;
	/** Whether notes for periods that haven't started are listed when the review opens. */
	showFuture: boolean;
	sort: SortMode;
	extraFolders: ExtraFolder[];
	extraLayout: ExtraLayout;
	/**
	 * Below the daily note: "separate" gives each scrap its own Mark reviewed button and
	 * the page's button marks the daily note; "together" marks the note and scraps at once.
	 */
	scrapReview: "separate" | "together";
	/** Leave a reviewed daily note off the page while its day still has scraps to review. */
	hideReviewedNote: boolean;
	/** How a day's scraps show in its queue row: one icon and a count, or one icon per scrap in its folder's colour. */
	scrapQueueStyle: "count" | "each";
	/**
	 * Remembered view options (saved with the settings, so Obsidian Sync carries them to
	 * other devices): the kind filter, item type filters, and extra folders hidden from
	 * the review.
	 */
	viewFilter: string;
	viewTypeFilter: Record<string, "include" | "exclude">;
	hiddenExtraFolders: string[];
	/** View option: leave daily notes off the review, to look over the scraps on their own. */
	hideDailyNotes: boolean;
	/** Fold a reviewed scrap down to its title bar (below the daily note). */
	collapseReviewedScraps: boolean;
	/** Pane width (px) from which the queue sits beside the page; narrower, it's a drawer. */
	queueSideWidth: number;
	/** View option: one note per page, or every note in one list, newest first. */
	viewMode: "pages" | "continuous";
	/** The continuous view's items: open ones only, or every list item. */
	streamItems: "open" | "all";
	/** An extra folder shown in the continuous view in place of the periodic notes. Empty = none. */
	streamFolder: string;
	/** An extra folder's notes in the continuous view: whole, or only their open items. */
	streamFolderItems: "note" | "open";
	/** View option: fold the filters at the top away behind the Filter button in wide panes too. */
	hideFilters: boolean;
	/** View option: keep the queue beside the page even below queueSideWidth (when there's room). */
	queuePinned: boolean;
	/**
	 * Show an emblem at the top right of a periodic note's page: a shape from a CSS custom
	 * property (a mask image) that the note's cssclasses can change, such as a divider crest.
	 */
	showEmblem: boolean;
	/** CSS custom property holding the emblem's mask image, e.g. `--hr-crest-mask`. */
	emblemMaskVar: string;
	/** CSS custom property holding the emblem's colour. Empty = the accent colour. */
	emblemColorVar: string;
	/** Emblem size, as a multiple of the page title's font size. */
	emblemScale: number;
	/** Frontmatter property holding a note's banner image. */
	bannerField: string;
	/** Banner height in pixels on desktop. */
	bannerHeight: number;
	/** Banner height in pixels on phones and tablets. */
	bannerHeightMobile: number;
	/** The banner's bottom edge: faded into the page or cut straight. */
	bannerEdge: "fade" | "cut";
	/** Which kinds of note show their banner. */
	bannerKinds: Record<Kind, boolean>;
	/** Show the daily note's banner when the note is reviewed and folded away for its day's scraps. */
	bannerOnReviewedNote: boolean;
	/** Same, for the emblem. */
	emblemOnReviewedNote: boolean;
	/** The week view. */
	week: WeekSettings;
}

export interface WeekSettings {
	/** Heading in the weekly note whose lines fill the week box. */
	goalsHeading: string;
	/** Templates for notes made from the view. Empty = what Periodic Notes or Daily notes use. */
	weeklyTemplate: string;
	dailyTemplate: string;
	/** Where daily banners come from on each device. */
	banners: "all" | "desktop" | "off";
	/** Image for each day, with {ddd} (Mon) or another date format in braces. Empty = the daily note's banner. */
	dayBanner: string;
	bannerHeight: number;
	bannerHeightMobile: number;
	bannerEdge: "fade" | "cut";
	layout: keyof typeof WEEK_LAYOUTS;
	dividers: keyof typeof WEEK_DIVIDERS;
	/** Which side of the two-page layout the week's own notes are on. */
	notesSide: keyof typeof WEEK_SIDES;
	/** Column widths and row heights set by dragging, per layout and column count. */
	sizes: Record<string, GridSizes>;
	/** Buttons at the bottom right of each day, in order. */
	dayButtons: DayButton[];
	/** The two-month calendar in the week box. */
	calendar: boolean;
	/** What the add box writes unless another type is picked. */
	addKind: "checkbox" | "bullet";
	/** Give a task made from a day that day as its start and due date. */
	addDates: boolean;
	/** Folder of small copies of banner images, matched by file name. Empty = use the originals. */
	thumbnailFolder: string;
	/** Journal entries folder. Empty = no mood or people icons. */
	journalFolder: string;
	journalTitleFormat: string;
	moodField: string;
	moodIconFolder: string;
	moodIconPrefix: string;
	peopleField: string;
	/** Property on a person's note naming their icon. */
	personIconField: string;
	personIconFolder: string;
	personIconSuffix: string;
}

export const OTHER_ID = "other";

/** Title formats tried, in this order, for a note that has no kind tag. */
export const KIND_TITLE_ORDER: Kind[] = ["daily", "weekly", "quarterly", "monthly", "yearly"];

/**
 * Generic defaults: Obsidian's own daily-note title format, ISO weeks, a "reviewed"
 * field that's missing until the note is reviewed, and no item types yet.
 */
export const DEFAULT_SETTINGS: Settings = {
	folder: "",
	membershipTag: "",
	gardenTagPrefix: "garden/",
	kinds: {
		daily: {
			enabled: true, tag: "", titleFormat: "YYYY-MM-DD", missingStatus: "unreviewed",
			statusField: "", reviewedValue: "", canMarkReviewed: true,
		},
		weekly: {
			enabled: true, tag: "weekly", titleFormat: "GGGG-[W]WW", missingStatus: "unreviewed",
			statusField: "", reviewedValue: "", canMarkReviewed: true,
		},
		monthly: {
			enabled: true, tag: "monthly", titleFormat: "YYYY-MM", missingStatus: "unreviewed",
			statusField: "", reviewedValue: "", canMarkReviewed: true,
		},
		quarterly: {
			enabled: true, tag: "quarterly", titleFormat: "YYYY-[Q]Q", missingStatus: "unreviewed",
			statusField: "", reviewedValue: "", canMarkReviewed: true,
		},
		yearly: {
			enabled: true, tag: "yearly", titleFormat: "YYYY", missingStatus: "unreviewed",
			statusField: "", reviewedValue: "", canMarkReviewed: true,
		},
	},
	titlePrefixMatch: false,
	statusField: "reviewed",
	unreviewedValue: "false",
	sectionLevel: 2,
	itemTypes: [],
	other: { label: "Other", color: "#8a8f98", hidden: false },
	openMarks: [" "],
	settledMarks: ["x", "X", "-"],
	unknownMarks: "ignore",
	taskTag: "#task",
	hiddenBlockLanguages: ["tasks", "dataview", "dataviewjs"],
	hiddenCalloutTypes: [],
	hideNavLine: true,
	hideTitleHeading: true,
	highlightStyle: "tint",
	allowCheckingItems: true,
	useTasksPlugin: true,
	showStatusBar: true,
	statusBarStyle: "icon-text",
	showReviewed: false,
	showFuture: false,
	sort: "oldest",
	extraFolders: [],
	extraLayout: "below",
	scrapReview: "separate",
	hideReviewedNote: true,
	scrapQueueStyle: "count",
	viewFilter: "all",
	viewTypeFilter: {},
	hiddenExtraFolders: [],
	hideDailyNotes: false,
	collapseReviewedScraps: true,
	queueSideWidth: 900,
	queuePinned: false,
	viewMode: "pages",
	streamItems: "open",
	streamFolder: "",
	streamFolderItems: "note",
	hideFilters: false,
	showEmblem: true,
	emblemMaskVar: "--hr-crest-mask",
	emblemColorVar: "--hr-crest-color",
	emblemScale: 2.3,
	bannerField: "banner",
	bannerHeight: 160,
	bannerHeightMobile: 120,
	bannerEdge: "fade",
	bannerKinds: { daily: true, weekly: true, monthly: true, quarterly: true, yearly: true },
	bannerOnReviewedNote: true,
	emblemOnReviewedNote: true,
	week: {
		goalsHeading: "weekly planning",
		weeklyTemplate: "",
		dailyTemplate: "",
		banners: "all",
		dayBanner: "",
		bannerHeight: 72,
		bannerHeightMobile: 90,
		bannerEdge: "fade",
		layout: "grid",
		dividers: "cards", notesSide: "right", sizes: {},
		dayButtons: [
			{ type: "daily", icon: "file-text", label: "Daily note", value: "" },
			{ type: "journal", icon: "pen-line", label: "Journal entry", value: "" },
		],
		calendar: true,
		addKind: "checkbox",
		addDates: true,
		thumbnailFolder: "",
		journalFolder: "",
		journalTitleFormat: "[Journal] YYYY-MM-DD ddd",
		moodField: "stateOfMind",
		moodIconFolder: "",
		moodIconPrefix: "",
		peopleField: "PersonalConnections",
		personIconField: "pmd_Icon",
		personIconFolder: "",
		personIconSuffix: "",
	},
};

/** Deep-ish merge of saved data over the defaults, so new settings get their default. */
export function mergeSettings(saved: Partial<Settings> | null | undefined): Settings {
	const d = structuredClone(DEFAULT_SETTINGS);
	if (!saved) return d;
	const out: Settings = { ...d, ...saved } as Settings;
	// 0.7.0 had a setting of its own for what is now the Daily filter.
	const old = out as Settings & { streamDailyOnly?: boolean };
	if (old.streamDailyOnly && out.viewFilter === "all") out.viewFilter = "daily";
	delete old.streamDailyOnly;
	out.kinds = { ...d.kinds };
	for (const k of KINDS) out.kinds[k] = { ...d.kinds[k], ...(saved.kinds?.[k] ?? {}) };
	out.other = { ...d.other, ...(saved.other ?? {}) };
	out.bannerKinds = { ...d.bannerKinds, ...(saved.bannerKinds ?? {}) };
	out.week = { ...d.week, ...(saved.week ?? {}) };
	// A layout that has since been removed falls back to the grid.
	if (!(out.week.layout in WEEK_LAYOUTS)) out.week.layout = d.week.layout;
	if (out.week.addKind !== "bullet") out.week.addKind = "checkbox";
	if (!Array.isArray(out.week.dayButtons)) out.week.dayButtons = d.week.dayButtons;
	if (Array.isArray(saved.itemTypes)) {
		out.itemTypes = saved.itemTypes.map((t) => ({
			id: t.id, label: t.label ?? t.id, color: t.color ?? "", headings: t.headings ?? [],
			match: t.match ?? "contains", enabled: t.enabled ?? true, domainLabels: t.domainLabels ?? {},
		}));
	}
	if (Array.isArray(saved.extraFolders)) {
		out.extraFolders = saved.extraFolders.map((f, i) => ({ ...DEFAULT_EXTRA_FOLDER, ...f, id: f.id || `extra-${i}` }));
	}
	return out;
}
