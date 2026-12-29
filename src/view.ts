import {
	Component, getAllTags, ItemView, Keymap, MarkdownRenderer, Menu, moment, normalizePath, Notice, Platform, Scope, setIcon, TFile, WorkspaceLeaf,
} from "obsidian";
import { coveredBottom } from "./bottomBar";
import {
	analyzeNote, domainLabel, firstLinkDomain, Item, NoteAnalysis, typeForHeading,
} from "./core/parse";
import { cssVarName, parseBanner, resolveRelative } from "./core/banner";
import { ExtraEntry, extraLabel, extraStatusField } from "./core/extras";
import { daysAgo } from "./core/periods";
import { listOf } from "./core/list";
import { tasksApi, toggleLine } from "./core/toggle";
import { gardenTag, GardenTag } from "./core/garden";
import {
	FILTERS, FilterId, groupLabel, isFuture, isPast, longAge, mastheadFor, matchesFilter, matchesTypeFilter,
	NoteEntry, openByType, QueueEntry, rangeLabel, TypeFilterState,
	shortAge, sortEntries, streamTitle, ticksFor, weekNumber,
} from "./core/queue";
import { reviewedValueFor, statusFieldFor, unreviewedValueFor, withFrontmatterValue } from "./core/review";
import { DEFAULT_EXTRA_FOLDER, ExtraFolder, Kind, OTHER_ID, SortMode } from "./core/settings";
import type PeriodicNoteReviewPlugin from "./main";

export const VIEW_TYPE = "periodic-note-review";

const NARROW_WIDTH = 900;
/** Below this pane width the queue is always a drawer, pinned or not: the page needs the room. */
export const MIN_PINNED_WIDTH = 560;
/** How long "Mark reviewed" waits for the second click or Enter. */
const CONFIRM_MS = 4000;
/** How long the Undo bar stays after marking a note reviewed. */
const UNDO_MS = 6000;
const MAX_TICKS = 9;
/** Scrap icons shown in a queue row (one per scrap) before "+N". */
const MAX_SCRAP_ICONS = 4;
const SORTS: { id: SortMode; label: string }[] = [
	{ id: "oldest", label: "Oldest first" },
	{ id: "newest", label: "Newest first" },
	{ id: "most-open", label: "Most open items" },
	{ id: "most-tasks", label: "Most tasks" },
];

/** One note drawn on the page: the periodic note, or a scrap. */
interface Section {
	file: TFile;
	analysis: NoteAnalysis;
	/** Rendered checkbox list items, matched by order to analysis.renderedItems. */
	itemEls: HTMLElement[];
	matched: boolean;
	/** Its open items count toward the page: it still needs review, or nothing on the page does. */
	counted: boolean;
}

/** One note in the continuous view. Its items are drawn when it comes near the screen. */
interface Day {
	/** What the block was last drawn from: the page, and the note or scrap on it. */
	entry: QueueEntry;
	source: NoteEntry | ExtraEntry;
	reviewed: boolean;
	/** Its height when last measured, to notice images loading above the screen. */
	height: number;
	armed: boolean;
	el: HTMLElement;
	headEl: HTMLElement;
	bodyEl: HTMLElement;
	near: boolean;
	/** The items need drawing (again) once the block is near the screen. */
	stale: boolean;
	token: number;
	component: Component | null;
}

/** A frontmatter write made by "Mark reviewed", with what undoing it writes back. */
interface ReviewWrite {
	path: string;
	field: string;
	/** The value to write back when undoing. */
	back: string;
	before: string;
	after: string;
}

/** A note on a page whose review state "Mark reviewed" (or unreviewed) can change. */
interface ReviewTarget {
	path: string;
	field: string;
	/** Open items in it, for the confirm label. */
	open: number;
	reviewed: string;
	unreviewed: string;
}

export class ReviewView extends ItemView {
	private currentPath: string | null = null;
	private filter: FilterId = "all";
	private typeFilter = new Map<string, TypeFilterState>();
	private filtersOpen = false;
	private queueOpen = false;
	private busy = false;
	/** "Mark reviewed" has been pressed once and is waiting for confirmation. */
	private armed: { path: string; until: number; timer: number } | null = null;
	/** The last "Mark reviewed", while it can still be undone. */
	private undo: { page: string; label: string; writes: ReviewWrite[]; until: number; timer: number } | null = null;
	/** Holds the Undo strip and the button bar. (Not `actionsEl`: that is the view header's own, which other plugins add to.) */
	private barHostEl!: HTMLElement;

	private topEl!: HTMLElement;
	private mainEl!: HTMLElement;
	private sheetEl!: HTMLElement;
	private queueEl!: HTMLElement;

	private noteComponent: Component | null = null;
	private renderToken = 0;
	/** The notes drawn on the current page, in order. */
	private sections: Section[] = [];
	/** Reviewed scraps the reader unfolded (while reviewed scraps start folded). */
	private expandedScraps = new Set<string>();
	/** A page whose reviewed daily note the reader asked to see anyway. */
	private shownNote: string | null = null;

	/** The continuous view's notes, by path; empty while one note is shown per page. */
	private days = new Map<string, Day>();
	private streamEl: HTMLElement | null = null;
	private streamWatch: IntersectionObserver | null = null;
	private streamSizes: ResizeObserver | null = null;
	/** Whether the continuous view was last drawn, to notice it being switched on or off. */
	private streaming = false;
	/** Notes folded or unfolded by hand in the continuous view (reviewed ones start folded). */
	private dayFolds = new Map<string, boolean>();
	/** Notes dealt with here, which stay in the list until it's filtered or opened again. */
	private keptDays = new Set<string>();
	/** Items checked off here, which stay visible the same way. */
	private ticked: { path: string; text: string }[] = [];
	private spyFrame = 0;
	private scrollRest = 0;

	/** Whether future notes are unfolded in the queue; starts from the setting. */
	private showFuture: boolean;

	constructor(leaf: WorkspaceLeaf, private plugin: PeriodicNoteReviewPlugin) {
		super(leaf);
		this.showFuture = plugin.settings.showFuture;
		this.readViewOptions();
		this.scope = new Scope(this.app.scope);
		this.registerKeys(this.scope);
	}

	getViewType() {
		return VIEW_TYPE;
	}
	getDisplayText() {
		return "Periodic Note Review";
	}
	getIcon() {
		return "calendar-check";
	}

	private patternProbes: HTMLElement[] = [];

	private get store() {
		return this.plugin.store;
	}
	private get settings() {
		return this.plugin.settings;
	}
	private get continuous() {
		return this.settings.viewMode === "continuous";
	}
	private get pages(): Map<string, QueueEntry> {
		return this.continuous ? this.store.streamPages(this.streamFolder?.id) : this.store.pages;
	}
	/** The extra folder shown in the continuous view in place of the periodic notes, if one is. */
	private get streamFolder(): ExtraFolder | undefined {
		if (!this.continuous || !this.settings.streamFolder) return undefined;
		return this.settings.extraFolders.find((f) => f.id === this.settings.streamFolder && f.enabled);
	}
	private get sortMode(): SortMode {
		return this.continuous ? "newest" : this.settings.sort;
	}
	/** The kind filter, or "all" when it's one the continuous view doesn't offer. */
	private get kindFilter(): FilterId {
		if (this.streamFolder) return "all";
		return this.filterOffered(this.filter) || !this.continuous ? this.filter : "all";
	}
	/** Whether the top bar is one row, with the filters in a panel. */
	private get compactTop(): boolean {
		return this.contentEl.hasClass("is-narrow") || this.settings.hideFilters;
	}

	async onOpen() {
		const root = this.contentEl;
		root.empty();
		root.addClass("pnr-view");
		root.setAttr("tabindex", "-1");
		this.topEl = root.createDiv({ cls: "pnr-top" });
		const body = root.createDiv({ cls: "pnr-body" });
		this.mainEl = body.createDiv({ cls: "pnr-main" });
		this.sheetEl = this.mainEl.createDiv({ cls: "pnr-sheet-wrap" });
		this.barHostEl = this.mainEl.createDiv({ cls: "pnr-actions-host", attr: { "aria-live": "polite" } });
		this.queueEl = body.createDiv({ cls: "pnr-queue" });

		const ro = new ResizeObserver(() => this.updateWidthClass());
		ro.observe(root);
		this.register(() => ro.disconnect());
		this.updateWidthClass();

		// The theme's note background pattern (Primary's dot grid, say), carried onto the sheets.
		this.syncPagePattern();
		this.registerEvent(this.app.workspace.on("css-change", () => this.syncPagePattern()));
		this.registerEvent(this.app.workspace.on("layout-change", () => this.syncPagePattern()));
		const mo = new MutationObserver(() => this.syncPagePattern());
		mo.observe(document.body, { attributes: true, attributeFilter: ["class"] });
		this.register(() => mo.disconnect());

		ro.observe(this.mainEl);
		this.registerDomEvent(this.mainEl, "scroll", () => {
			if (!this.continuous || this.spyFrame) return;
			this.spyFrame = window.requestAnimationFrame(() => {
				this.spyFrame = 0;
				this.followScroll();
			});
		}, { passive: true });
		this.registerSwipe(this.mainEl);
		this.registerDomEvent(document, "pointerdown", (evt: PointerEvent) => {
			if (!this.filtersOpen) return;
			const t = evt.target as HTMLElement;
			if (t.closest(".pnr-filter-panel, .pnr-filter-toggle")) return;
			this.filtersOpen = false;
			this.renderTop();
		});
		this.registerDomEvent(window, "resize", () => this.updateBottomInset());
		this.registerEvent(this.store.on("changed", (path: string | null) => this.onStoreChanged(path)));

		this.streaming = this.continuous;
		if (this.store.ready) this.pickStartNote();
		this.renderAll();
	}

	/**
	 * Themes draw a note background pattern (a dot or line grid, say) as a background image on
	 * one of the surfaces a note sits on: the pane (.view-content), or the reading / editing
	 * area inside it. This view's own root is a .view-content, but it keeps no pattern (the
	 * filter bar would show it); hidden stand-ins for those surfaces let the theme's own rules
	 * apply, and whichever carries an image is copied into variables the sheets layer over
	 * their own colours.
	 */
	private syncPagePattern() {
		const root = this.contentEl;
		if (!this.patternProbes.length) {
			const probe = (outer: string, inner?: string) => {
				const el = root.createDiv({ cls: `pnr-pattern-probe ${outer}` });
				return inner ? el.createDiv({ cls: inner }) : el;
			};
			this.patternProbes = [
				probe("view-content"),
				probe("markdown-reading-view", "markdown-preview-view markdown-rendered"),
				probe("markdown-source-view mod-cm6", "cm-scroller"),
			];
		}
		for (const el of this.patternProbes) {
			const cs = getComputedStyle(el);
			if (cs.backgroundImage && cs.backgroundImage !== "none") {
				root.style.setProperty("--pnr-page-pattern", cs.backgroundImage);
				root.style.setProperty("--pnr-page-pattern-size", cs.backgroundSize);
				root.style.setProperty("--pnr-page-pattern-position", cs.backgroundPosition);
				return;
			}
		}
		for (const v of ["", "-size", "-position"]) root.style.removeProperty(`--pnr-page-pattern${v}`);
	}

	async onClose() {
		if (this.armed) window.clearTimeout(this.armed.timer);
		if (this.undo) window.clearTimeout(this.undo.timer);
		this.noteComponent = null;
		window.cancelAnimationFrame(this.spyFrame);
		this.closeStream();
	}

	// ---------------------------------------------------------------- data

	/** Notes listed in the queue: still to review (plus reviewed ones if shown), and
	 *  future ones only while they're unfolded. Counts at the top follow the same list. */
	private listed(withFuture = this.showFuture, pages = this.pages): QueueEntry[] {
		const today = this.store.today;
		return [...pages.values()].filter((e) =>
			(e.needsReview || this.settings.showReviewed || this.isKept(e)) && (withFuture || !isFuture(e, today)));
	}

	/** The queue in its current filter and sort, future notes included or not. */
	private visible(withFuture = this.showFuture): QueueEntry[] {
		const today = this.store.today;
		return sortEntries(
			this.listed(withFuture).filter((e) =>
				matchesFilter(e, this.kindFilter, today) && (this.isKept(e) || matchesTypeFilter(e, this.typeFilter))),
			this.sortMode,
		);
	}

	private isKept(e: QueueEntry): boolean {
		return this.continuous && this.keptDays.has(e.path);
	}

	private toReview(): QueueEntry[] {
		return [...this.pages.values()].filter((e) => e.needsReview && isPast(e, this.store.today));
	}

	private current(): QueueEntry | null {
		return this.currentPath ? this.pages.get(this.currentPath) ?? null : null;
	}

	private extraFolder(id: string): ExtraFolder | undefined {
		return this.settings.extraFolders.find((f) => f.id === id);
	}

	/** A page that is one scrap on its own (scraps shown as their own pages). */
	private isScrapPage(e: QueueEntry): boolean {
		return e.note === null && (this.continuous || this.settings.extraLayout === "pages");
	}

	private pickStartNote() {
		if (this.continuous) {
			this.currentPath = this.visible()[0]?.path ?? null;
			return;
		}
		const first = this.visible().find((e) => e.needsReview && isPast(e, this.store.today));
		this.currentPath = first?.path ?? null;
	}

	private onStoreChanged(path: string | null) {
		if (!this.topEl) return;
		if (path === null) {
			// The continuous view was switched on or off, perhaps in the settings: start it at the
			// top, and go back to pages on the note that was at the top of the list.
			if (this.streaming !== this.continuous) {
				this.streaming = this.continuous;
				this.resetStream();
				if (this.continuous) this.currentPath = null;
			}
			this.updateWidthClass();
			// The page may have a new key (the layout changed, or a daily note appeared).
			if (!this.current() && this.currentPath) this.currentPath = this.store.pageKeyFor(this.currentPath);
			if (!this.current()) this.pickStartNote();
			this.renderAll();
			return;
		}
		if (this.continuous) {
			this.renderTop();
			this.renderStream(false);
			this.renderQueue();
			return;
		}
		const cur = this.current();
		if (path === this.currentPath) {
			if (!cur) {
				// Deleted, or no longer a periodic note: move on.
				this.goToNextAfter(null);
				return;
			}
			if (!cur.needsReview && !this.settings.showReviewed && !this.busy) {
				// Marked reviewed somewhere else.
				this.goToNextAfter(cur);
				return;
			}
			this.renderTop();
			this.renderQueue();
			void this.renderNote(true);
			return;
		}
		if (!cur && this.currentPath === null && this.store.ready) this.pickStartNote();
		this.renderTop();
		this.renderQueue();
		if (!this.currentPath) void this.renderNote(false);
	}

	// ---------------------------------------------------------------- layout

	private updateWidthClass() {
		const root = this.contentEl;
		const w = root.clientWidth;
		const narrow = w > 0 && w < NARROW_WIDTH;
		const beside = w === 0 || w >= this.settings.queueSideWidth;
		const canPin = !beside && w >= MIN_PINNED_WIDTH;
		const drawer = !beside && !(canPin && this.settings.queuePinned);
		const changed = narrow !== root.hasClass("is-narrow") || drawer !== root.hasClass("is-drawer");
		root.toggleClass("is-narrow", narrow);
		root.toggleClass("is-drawer", drawer);
		root.toggleClass("can-pin", canPin);
		this.mainEl?.style.setProperty("--pnr-main-height", `${this.mainEl.clientHeight}px`);
		this.fitStreamEnd();
		if (!drawer) this.setQueueOpen(false);
		if (changed && this.topEl) {
			this.filtersOpen = false;
			this.renderTop();
		}
		this.updateBottomInset();
	}

	private async setQueuePinned(pinned: boolean) {
		this.settings.queuePinned = pinned;
		this.updateWidthClass();
		this.renderQueue();
		await this.plugin.saveViewOptions();
	}

	/**
	 * On phones Obsidian's navigation bar floats over the bottom of the view. Keep the
	 * buttons (and the end of the queue) clear of it by measuring where it starts.
	 */
	private updateBottomInset() {
		const inset = coveredBottom(this.contentEl, ".mobile-navbar") ?? 0;
		this.contentEl.style.setProperty("--pnr-bottom-inset", `${inset}px`);
	}

	private setQueueOpen(open: boolean) {
		this.queueOpen = open;
		this.contentEl.toggleClass("is-queue-open", open);
		if (open) window.requestAnimationFrame(() => this.revealCurrentRow());
	}

	private queueVisible(): boolean {
		return !this.contentEl.hasClass("is-drawer") || this.queueOpen;
	}

	/**
	 * Scroll the queue list (and nothing else) so the current row is in view.
	 * Element.scrollIntoView would also scroll every ancestor, including sideways
	 * toward the off-screen drawer on narrow panes.
	 */
	private revealCurrentRow() {
		if (!this.queueVisible()) return;
		const list = this.queueEl.querySelector<HTMLElement>(".pnr-queue-list");
		const row = list?.querySelector<HTMLElement>(".pnr-row.is-current");
		if (!list || !row) return;
		const top = row.offsetTop;
		const bottom = top + row.offsetHeight;
		const pad = 40;
		if (top - pad < list.scrollTop) list.scrollTop = Math.max(0, top - pad);
		else if (bottom + pad > list.scrollTop + list.clientHeight) list.scrollTop = bottom + pad - list.clientHeight;
	}

	/** Undo any sideways scroll an ancestor may have picked up. */
	private resetSideways() {
		for (let el: HTMLElement | null = this.mainEl; el && el !== document.body; el = el.parentElement) {
			if (el.scrollLeft !== 0) el.scrollLeft = 0;
		}
	}

	private renderAll() {
		this.renderTop();
		this.renderQueue();
		void this.renderNote(false);
	}

	private colorFor(typeId: string): string {
		if (typeId === OTHER_ID) return this.settings.other.color || "var(--text-muted)";
		const t = this.settings.itemTypes.find((x) => x.id === typeId);
		return t?.color || "var(--interactive-accent)";
	}

	private labelFor(typeId: string): string {
		if (typeId === OTHER_ID) return this.settings.other.label;
		return this.settings.itemTypes.find((x) => x.id === typeId)?.label ?? typeId;
	}

	private typeOrder(): string[] {
		return [...this.settings.itemTypes.map((t) => t.id), OTHER_ID];
	}

	// ---------------------------------------------------------------- top bar

	private renderTop() {
		const el = this.topEl;
		el.empty();
		if (this.compactTop) {
			this.renderCompactTop(el);
			return;
		}
		const n = this.toReview().length;
		const today = this.store.today;

		const tally = el.createDiv({ cls: "pnr-tally" });
		tally.createSpan({ cls: "pnr-tally-count", text: `${n} to review` });
		this.renderTypePills(tally);

		const controls = el.createDiv({ cls: "pnr-controls" });
		const chips = controls.createDiv({ cls: "pnr-chips" });
		const listed = this.kindPool();
		for (const f of FILTERS) {
			if (!this.filterOffered(f.id) && this.kindFilter !== f.id) continue;
			const count = listed.filter((e) => matchesFilter(e, f.id, today)).length;
			if (count === 0 && this.kindFilter !== f.id) continue;
			const chip = chips.createEl("button", { cls: "pnr-chip" });
			chip.toggleClass("is-active", this.kindFilter === f.id && !this.streamFolder);
			chip.createSpan({ text: f.label });
			chip.createSpan({ cls: "pnr-chip-count", text: String(count) });
			chip.addEventListener("click", () => {
				this.pickKind(f.id);
			});
		}

		this.renderFolderChips(chips);

		const right = controls.createDiv({ cls: "pnr-controls-right" });
		if (!this.continuous) this.renderSort(right);
		this.renderViewButton(right);

		const qBtn = right.createEl("button", { cls: "pnr-queue-toggle", attr: { "aria-label": "Show queue" } });
		setIcon(qBtn.createSpan(), "list");
		qBtn.createSpan({ text: `Queue ${this.visible().length}` });
		qBtn.addEventListener("click", () => this.setQueueOpen(!this.queueOpen));
	}

	/** The notes the kind chips count. They stay the periodic ones while a folder is shown in the list. */
	private kindPool(): QueueEntry[] {
		return this.listed(this.showFuture, this.continuous ? this.store.streamPages() : this.pages)
			.filter((e) => matchesTypeFilter(e, this.typeFilter));
	}

	private pickKind(id: FilterId) {
		this.filter = id;
		if (this.continuous) this.pickStreamFolder("");
		else this.afterFilterChange();
	}

	/** Show an extra folder's notes in the continuous view, or ("") the periodic notes again. */
	private pickStreamFolder(id: string) {
		if (this.settings.streamFolder !== id) {
			this.settings.streamFolder = id;
			void this.plugin.saveViewOptions();
		}
		this.afterFilterChange();
	}

	private renderSort(parent: HTMLElement) {
		const sort = parent.createEl("select", { cls: "dropdown pnr-sort" });
		for (const s of SORTS) {
			const o = sort.createEl("option", { text: s.label, value: s.id });
			if (s.id === this.settings.sort) o.selected = true;
		}
		sort.addEventListener("change", async () => {
			this.settings.sort = sort.value as SortMode;
			await this.plugin.saveSettings(false);
		});
	}

	private renderViewButton(parent: HTMLElement) {
		const btn = parent.createEl("button", { cls: "pnr-view-options clickable-icon", attr: { "aria-label": "View options" } });
		setIcon(btn, "eye");
		btn.addEventListener("click", (evt) => this.viewMenu(evt));
	}

	private viewMenu(evt: MouseEvent) {
		const s = this.settings;
		const menu = new Menu();
		const add = (title: string, checked: boolean, change: () => void) => {
			menu.addItem((i) => i.setTitle(title).setChecked(checked).onClick(() => {
				change();
				this.resetStream();
				void this.plugin.saveSettings(false);
			}));
		};
		add("One note per page", !this.continuous, () => (s.viewMode = "pages"));
		add("Continuous list", this.continuous, () => (s.viewMode = "continuous"));
		if (this.continuous) {
			menu.addSeparator();
			if (this.streamFolder) {
				add("Open items only", s.streamFolderItems === "open", () => (s.streamFolderItems = "open"));
				add("Whole notes", s.streamFolderItems === "note", () => (s.streamFolderItems = "note"));
			} else {
				add("Open items only", s.streamItems === "open", () => (s.streamItems = "open"));
				add("All list items", s.streamItems === "all", () => (s.streamItems = "all"));
			}
			menu.addSeparator();
			add("Show reviewed", s.showReviewed, () => (s.showReviewed = !s.showReviewed));
		}
		if (!this.contentEl.hasClass("is-narrow")) {
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("Hide filters").setChecked(s.hideFilters).onClick(() => void this.toggleFilters()));
		}
		menu.showAtMouseEvent(evt);
	}

	async toggleContinuous() {
		this.settings.viewMode = this.continuous ? "pages" : "continuous";
		await this.plugin.saveSettings(false);
	}

	async toggleFilters() {
		this.settings.hideFilters = !this.settings.hideFilters;
		this.filtersOpen = false;
		this.renderTop();
		await this.plugin.saveViewOptions();
	}

	/** Whether a kind chip applies at all: its kind is in the review, or there are extra folders. */
	private filterOffered(id: FilterId): boolean {
		if (id === "all") return true;
		if (this.continuous && id === "scraps") return false;
		if (id === "scraps") return this.settings.extraFolders.some((f) => f.enabled);
		return !!this.settings.kinds[id as Kind]?.enabled;
	}

	/** Filters that differ from the default, for the compact Filter button's badge. */
	private activeFilterCount(): number {
		return (this.kindFilter === "all" ? 0 : 1) + this.typeFilter.size + (this.continuous ? (this.streamFolder ? 1 : 0) : (this.settings.hideDailyNotes ? 1 : 0)
			+ this.settings.hiddenExtraFolders
			.filter((id) => this.settings.extraFolders.some((f) => f.id === id && f.enabled)).length);
	}

	/**
	 * Small panes and phones: one row ("N to review", Filter, Queue). Kind, item type and
	 * sort options live in a panel that drops down under it.
	 */
	private renderCompactTop(el: HTMLElement) {
		const row = el.createDiv({ cls: "pnr-compact-row" });
		row.createSpan({ cls: "pnr-tally-count", text: `${this.toReview().length} to review` });

		const right = row.createDiv({ cls: "pnr-controls-right" });
		this.renderViewButton(right);
		const fBtn = right.createEl("button", { cls: "pnr-filter-toggle", attr: { "aria-label": "Filter and sort", "aria-expanded": String(this.filtersOpen) } });
		fBtn.toggleClass("is-open", this.filtersOpen);
		setIcon(fBtn.createSpan(), "sliders-horizontal");
		fBtn.createSpan({ text: "Filter" });
		const active = this.activeFilterCount();
		if (active > 0) fBtn.createSpan({ cls: "pnr-filter-badge", text: String(active) });
		fBtn.addEventListener("click", () => {
			this.filtersOpen = !this.filtersOpen;
			this.renderTop();
		});

		const qBtn = right.createEl("button", { cls: "pnr-queue-toggle", attr: { "aria-label": "Show queue" } });
		setIcon(qBtn.createSpan(), "list");
		qBtn.createSpan({ text: `Queue ${this.visible().length}` });
		qBtn.addEventListener("click", () => {
			this.filtersOpen = false;
			this.renderTop();
			this.setQueueOpen(!this.queueOpen);
		});

		if (this.filtersOpen) this.renderFilterPanel(el);
	}

	private renderFilterPanel(parent: HTMLElement) {
		let panel = parent.createDiv({ cls: "pnr-filter-panel" });
		// Fit between the top bar and the bottom of the view (above any floating nav bar).
		window.requestAnimationFrame(() => {
			const inset = parseFloat(this.contentEl.style.getPropertyValue("--pnr-bottom-inset")) || 0;
			const room = this.contentEl.getBoundingClientRect().bottom - panel.getBoundingClientRect().top - inset - 8;
			if (room > 120) panel.style.maxHeight = `${Math.round(room)}px`;
		});
		panel = panel.createDiv({ cls: "pnr-filter-inner" });
		const today = this.store.today;

		// Kinds
		panel.createDiv({ cls: "pnr-filter-heading", text: "Show" });
		const kinds = panel.createDiv({ cls: "pnr-segmented" });
		const listed = this.kindPool();
		for (const f of FILTERS) {
			if (!this.filterOffered(f.id)) continue;
			const count = listed.filter((e) => matchesFilter(e, f.id, today)).length;
			if (count === 0 && this.kindFilter !== f.id && f.id !== "all") continue;
			const b = kinds.createEl("button", { cls: "pnr-seg" });
			b.toggleClass("is-active", this.kindFilter === f.id && !this.streamFolder);
			b.createSpan({ text: f.label });
			b.createSpan({ cls: "pnr-chip-count", text: String(count) });
			b.addEventListener("click", () => {
				this.pickKind(f.id);
			});
		}

		// Item types: Any / Only / Hide
		const pool = this.listed().filter((e) => e.needsReview && matchesFilter(e, this.kindFilter, today));
		const totals = openByType(pool);
		const ids = this.typeOrder().filter((id) => !(id === OTHER_ID && this.settings.other.hidden)
			&& ((totals[id] ?? 0) > 0 || this.typeFilter.has(id)));
		if (ids.length > 0) {
			panel.createDiv({ cls: "pnr-filter-heading", text: "Open items" });
			for (const id of ids) {
				const row = panel.createDiv({ cls: "pnr-type-row" });
				row.style.setProperty("--pnr-color", this.colorFor(id));
				const name = row.createDiv({ cls: "pnr-type-row-name" });
				name.createSpan({ cls: "pnr-type-dot" });
				name.createSpan({ text: this.labelFor(id) });
				name.createSpan({ cls: "pnr-type-pill-count", text: String(totals[id] ?? 0) });
				const seg = row.createDiv({ cls: "pnr-segmented is-small" });
				const state = this.typeFilter.get(id);
				const options: [TypeFilterState | undefined, string, string][] = [
					[undefined, "Any", "Show notes whatever they have open"],
					["include", "Only", `Only notes with ${this.labelFor(id)} open`],
					["exclude", "Hide", `Hide notes with only ${this.labelFor(id)} left`],
				];
				for (const [value, label, tip] of options) {
					const b = seg.createEl("button", { cls: "pnr-seg", text: label, attr: { "aria-label": tip } });
					b.toggleClass("is-active", state === value);
					b.addEventListener("click", () => {
						if (value) this.typeFilter.set(id, value);
						else this.typeFilter.delete(id);
						this.afterFilterChange();
					});
				}
			}
		}

		// Scrap folders: Show / Hide
		const folders = this.scrapFolders();
		if (folders.length > 0 && this.continuous) {
			panel.createDiv({ cls: "pnr-filter-heading", text: "Or an extra folder" });
			const seg = panel.createDiv({ cls: "pnr-segmented" });
			for (const f of folders) this.renderStreamFolder(seg, "pnr-seg", f);
		} else if (folders.length > 0) {
			panel.createDiv({ cls: "pnr-filter-heading", text: "Scraps" });
			const dailyRow = panel.createDiv({ cls: "pnr-type-row" });
			const dailyName = dailyRow.createDiv({ cls: "pnr-type-row-name" });
			setIcon(dailyName.createSpan({ cls: "pnr-folder-row-icon" }), "calendar-days");
			dailyName.createSpan({ text: "Daily notes" });
			const dailySeg = dailyRow.createDiv({ cls: "pnr-segmented is-small" });
			for (const [hide, label] of [[false, "Show"], [true, "Hide"]] as const) {
				const b = dailySeg.createEl("button", { cls: "pnr-seg", text: label });
				b.toggleClass("is-active", this.settings.hideDailyNotes === hide);
				b.addEventListener("click", () => {
					if (this.settings.hideDailyNotes !== hide) void this.setDailyHidden(hide);
				});
			}
			for (const { folder, count, hidden } of folders) {
				const row = panel.createDiv({ cls: "pnr-type-row" });
				row.style.setProperty("--pnr-color", folder.color || "var(--color-yellow)");
				const name = row.createDiv({ cls: "pnr-type-row-name" });
				setIcon(name.createSpan({ cls: "pnr-folder-row-icon" }), "sticky-note");
				name.createSpan({ text: extraLabel(folder) });
				name.createSpan({ cls: "pnr-type-pill-count", text: String(count) });
				const seg = row.createDiv({ cls: "pnr-segmented is-small" });
				for (const [hide, label] of [[false, "Show"], [true, "Hide"]] as const) {
					const b = seg.createEl("button", { cls: "pnr-seg", text: label });
					b.toggleClass("is-active", hidden === hide);
					b.addEventListener("click", () => {
						if (hidden !== hide) void this.setFolderHidden(folder.id, hide);
					});
				}
			}
		}

		// Sort (the continuous view is always newest first)
		if (!this.continuous) {
			const sortRow = panel.createDiv({ cls: "pnr-filter-sort" });
			sortRow.createDiv({ cls: "pnr-filter-heading", text: "Sort" });
			this.renderSort(sortRow);
		}

		const foot = panel.createDiv({ cls: "pnr-filter-foot" });
		if (this.activeFilterCount() > 0) {
			const clear = foot.createEl("button", { cls: "pnr-filter-clear", text: "Clear filters" });
			clear.addEventListener("click", () => {
				this.filter = "all";
				this.typeFilter.clear();
				this.clearHiddenFolders();
				this.afterFilterChange();
			});
		}
		const done = foot.createEl("button", { cls: "mod-cta pnr-filter-done", text: "Done" });
		done.addEventListener("click", () => {
			this.filtersOpen = false;
			this.renderTop();
		});
	}

	/** One pill per item type with open items: a coloured dot and the count left. */
	private renderTypePills(parent: HTMLElement) {
		const today = this.store.today;
		const pool = this.listed().filter((e) => e.needsReview && matchesFilter(e, this.kindFilter, today));
		const totals = openByType(pool);
		const pills = parent.createDiv({ cls: "pnr-type-pills" });
		for (const id of this.typeOrder()) {
			if (id === OTHER_ID && this.settings.other.hidden) continue;
			const state = this.typeFilter.get(id);
			const count = totals[id] ?? 0;
			if (count === 0 && !state) continue;
			const label = this.labelFor(id);
			const pill = pills.createEl("button", { cls: "pnr-type-pill" });
			pill.style.setProperty("--pnr-color", this.colorFor(id));
			if (state) pill.addClass(`is-${state}`);
			pill.createSpan({ cls: "pnr-type-dot" });
			pill.createSpan({ cls: "pnr-type-pill-label", text: label });
			pill.createSpan({ cls: "pnr-type-pill-count", text: String(count) });
			pill.setAttr("aria-label",
				state === "include" ? `Showing only notes with ${label} open. Click to hide notes with only ${label} left.`
				: state === "exclude" ? `Hiding notes with only ${label} left. Click to show everything.`
				: `${count} ${label} open. Click to show only notes with ${label} open.`);
			pill.setAttr("aria-pressed", state ? "true" : "false");
			pill.addEventListener("click", () => {
				if (!state) this.typeFilter.set(id, "include");
				else if (state === "include") this.typeFilter.set(id, "exclude");
				else this.typeFilter.delete(id);
				this.afterFilterChange();
			});
		}
	}

	/** Keep the current note if it's still listed; otherwise go to the first one to review. */
	private afterFilterChange() {
		this.saveViewOptions();
		this.resetStream();
		const vis = this.visible();
		if (this.continuous) {
			this.pickStartNote();
			this.renderAll();
			return;
		}
		if (!vis.some((e) => e.path === this.currentPath)) {
			this.currentPath = (vis.find((e) => e.needsReview && isPast(e, this.store.today)) ?? vis[0])?.path ?? null;
		}
		this.renderAll();
	}

	/** Take the remembered filters from the settings. */
	private readViewOptions() {
		const s = this.settings;
		this.filter = FILTERS.some((f) => f.id === s.viewFilter) ? (s.viewFilter as FilterId) : "all";
		this.typeFilter = new Map(Object.entries(s.viewTypeFilter ?? {}));
		this.showFuture = s.showFuture;
	}

	/** The settings changed on another device (Obsidian Sync): take its view options and redraw. */
	loadViewOptions() {
		this.readViewOptions();
		this.streaming = this.continuous;
		if (this.topEl) {
			this.updateWidthClass();
			this.afterFilterChange();
		}
	}

	/** Remember the filters in the settings file, so they carry across restarts and devices. */
	private saveViewOptions() {
		const s = this.settings;
		const filter = this.filter;
		const types = Object.fromEntries(this.typeFilter);
		if (s.viewFilter === filter && JSON.stringify(s.viewTypeFilter) === JSON.stringify(types) && s.showFuture === this.showFuture) return;
		s.viewFilter = filter;
		s.viewTypeFilter = types;
		s.showFuture = this.showFuture;
		void this.plugin.saveViewOptions();
	}

	/** Scrap folders in the review, with how many scraps each has still to review. */
	private scrapFolders(): { folder: ExtraFolder; count: number; hidden: boolean }[] {
		const hidden = new Set(this.settings.hiddenExtraFolders);
		const counts = new Map<string, number>();
		for (const x of this.store.extras.values()) {
			if (x.needsReview) counts.set(x.folderId, (counts.get(x.folderId) ?? 0) + 1);
		}
		return this.settings.extraFolders
			.filter((f) => f.enabled)
			.map((f) => ({ folder: f, count: counts.get(f.id) ?? 0, hidden: hidden.has(f.id) }));
	}

	/** "Clear filters": show every extra folder again. */
	private clearHiddenFolders() {
		if (this.continuous) {
			this.settings.streamFolder = "";
			void this.plugin.saveViewOptions();
			return;
		}
		if (this.settings.hiddenExtraFolders.length === 0 && !this.settings.hideDailyNotes) return;
		this.settings.hiddenExtraFolders = [];
		this.settings.hideDailyNotes = false;
		void this.plugin.saveSettings(false);
	}

	/** Show or hide one extra folder's scraps in the review (remembered like the other filters). */
	private async setFolderHidden(id: string, hide: boolean) {
		const list = this.settings.hiddenExtraFolders.filter((x) => x !== id);
		if (hide) list.push(id);
		this.settings.hiddenExtraFolders = list;
		// Pages change: let the store rebuild them, and the change event redraw the view.
		await this.plugin.saveSettings(false);
		this.afterFilterChange();
	}

	/** Leave daily notes off the review (or bring them back), to look over the scraps on their own. */
	private async setDailyHidden(hide: boolean) {
		this.settings.hideDailyNotes = hide;
		await this.plugin.saveSettings(false);
		if (this.currentPath) this.currentPath = this.store.pageKeyFor(this.currentPath);
		this.afterFilterChange();
	}

	/** An extra folder's button in the continuous view: shows its notes in the list, or the periodic ones again. */
	private renderStreamFolder(parent: HTMLElement, cls: string, { folder, count }: { folder: ExtraFolder; count: number }) {
		const shown = this.streamFolder?.id === folder.id;
		const b = parent.createEl("button", { cls: `${cls} pnr-folder-chip` });
		b.style.setProperty("--pnr-scrap-color", folder.color || "var(--color-yellow)");
		b.toggleClass("is-active", shown);
		setIcon(b.createSpan({ cls: "pnr-folder-chip-icon" }), "sticky-note");
		b.createSpan({ text: extraLabel(folder) });
		b.createSpan({ cls: "pnr-chip-count", text: String(count) });
		b.setAttr("aria-pressed", shown ? "true" : "false");
		b.setAttr("aria-label", shown ? "Click to go back to the periodic notes" : `Show ${extraLabel(folder)} in the list instead`);
		b.addEventListener("click", () => this.pickStreamFolder(shown ? "" : folder.id));
	}

	/** One chip per extra folder: its colour, name and count; click to hide or show its scraps. */
	private renderFolderChips(parent: HTMLElement) {
		const folders = this.scrapFolders();
		if (folders.length === 0) return;
		const wrap = parent.createDiv({ cls: "pnr-folder-chips" });
		if (this.continuous) {
			for (const f of folders) this.renderStreamFolder(wrap, "pnr-chip", f);
			return;
		}
		const hideDaily = this.settings.hideDailyNotes;
		const daily = wrap.createEl("button", { cls: "pnr-chip pnr-folder-chip pnr-daily-chip" });
		daily.toggleClass("is-hidden", hideDaily);
		setIcon(daily.createSpan({ cls: "pnr-folder-chip-icon" }), hideDaily ? "eye-off" : "calendar-days");
		daily.createSpan({ text: "Daily notes" });
		daily.setAttr("aria-pressed", hideDaily ? "false" : "true");
		daily.setAttr("aria-label", hideDaily ? "Daily notes are hidden. Click to show them." : "Click to hide daily notes and look over the scraps on their own");
		daily.addEventListener("click", () => void this.setDailyHidden(!hideDaily));
		for (const { folder, count, hidden } of folders) {
			const chip = wrap.createEl("button", { cls: "pnr-chip pnr-folder-chip" });
			chip.style.setProperty("--pnr-scrap-color", folder.color || "var(--color-yellow)");
			chip.toggleClass("is-hidden", hidden);
			setIcon(chip.createSpan({ cls: "pnr-folder-chip-icon" }), hidden ? "eye-off" : "sticky-note");
			chip.createSpan({ text: extraLabel(folder) });
			chip.createSpan({ cls: "pnr-chip-count", text: String(count) });
			chip.setAttr("aria-pressed", hidden ? "false" : "true");
			chip.setAttr("aria-label", hidden ? `${extraLabel(folder)} is hidden. Click to show its scraps.` : `Click to hide ${extraLabel(folder)} scraps`);
			chip.addEventListener("click", () => void this.setFolderHidden(folder.id, !hidden));
		}
	}

	// ---------------------------------------------------------------- queue

	private renderQueue() {
		const el = this.queueEl;
		const prevScroll = el.querySelector(".pnr-queue-list")?.scrollTop ?? 0;
		el.empty();

		const head = el.createDiv({ cls: "pnr-queue-head" });
		head.createSpan({ cls: "pnr-queue-title", text: "Queue" });
		const pinned = this.settings.queuePinned;
		const pin = head.createEl("button", {
			cls: "pnr-queue-pin clickable-icon",
			attr: { "aria-label": pinned ? "Unpin: open the queue from the Queue button" : "Pin the queue beside the page", "aria-pressed": String(pinned) },
		});
		pin.toggleClass("is-active", pinned);
		setIcon(pin, pinned ? "pin-off" : "pin");
		pin.addEventListener("click", () => void this.setQueuePinned(!this.settings.queuePinned));
		const label = head.createEl("label", { cls: "pnr-show-reviewed" });
		const cb = label.createEl("input", { type: "checkbox" });
		cb.checked = this.settings.showReviewed;
		label.appendText("Show reviewed");
		cb.addEventListener("change", async () => {
			this.settings.showReviewed = cb.checked;
			this.keptDays.clear();
			await this.plugin.saveSettings(false);
		});
		const close = head.createEl("button", { cls: "pnr-queue-close clickable-icon", attr: { "aria-label": "Close queue" } });
		setIcon(close, "x");
		close.addEventListener("click", () => this.setQueueOpen(false));

		const list = el.createDiv({ cls: "pnr-queue-list" });
		const today = this.store.today;
		const all = this.visible(true);
		const current = all.filter((e) => !isFuture(e, today));
		const future = all.filter((e) => isFuture(e, today));
		const dateSort = this.sortMode === "oldest" || this.sortMode === "newest";
		let lastGroup = "";
		let lastPast: boolean | null = null;
		/** The day of the last daily row, so a scrap whose day has no note gets the day shown. */
		let lastDay = "";

		if (current.length === 0 && future.length === 0) list.createDiv({ cls: "pnr-queue-empty", text: "Nothing here." });

		// Future notes fold away behind an "Upcoming" chevron: at the end, or at the top
		// when the newest come first.
		const shownFuture = this.showFuture ? future : [];
		const toggle = future.length > 0 ? [null] : [];
		const order: (QueueEntry | null)[] = this.sortMode === "newest"
			? [...toggle, ...shownFuture, ...current]
			: [...current, ...toggle, ...shownFuture];

		for (const e of order) {
			if (e === null) {
				this.renderFutureToggle(list, future.length);
				lastGroup = "";
				lastDay = "";
				continue;
			}
			const past = isPast(e, today);
			if (dateSort) {
				if (lastPast !== null && past !== lastPast) list.createDiv({ cls: "pnr-today-divider", text: "today" });
				lastPast = past;
				const g = groupLabel(e);
				if (g !== lastGroup) {
					list.createDiv({ cls: "pnr-group", text: g });
					lastGroup = g;
				}
			}
			if (this.isScrapPage(e) && e.start !== lastDay) {
				const s = moment(e.start, "YYYY-MM-DD");
				const head = list.createDiv({ cls: "pnr-row-dayhead" });
				head.createSpan({ cls: "pnr-row-day", text: s.format("D") });
				head.createSpan({ cls: "pnr-row-sub", text: s.format("ddd") });
			}
			if (e.kind === "daily") lastDay = e.start;
			this.renderRow(list, e, today);
		}

		list.scrollTop = prevScroll;
		window.requestAnimationFrame(() => this.revealCurrentRow());
	}

	private renderFutureToggle(list: HTMLElement, count: number) {
		const btn = list.createDiv({ cls: "pnr-future-toggle", attr: { role: "button", tabindex: "0" } });
		btn.toggleClass("is-open", this.showFuture);
		btn.setAttr("aria-expanded", this.showFuture ? "true" : "false");
		setIcon(btn.createSpan({ cls: "pnr-future-chevron" }), "chevron-right");
		btn.createSpan({ text: "Upcoming" });
		btn.createSpan({ cls: "pnr-future-count", text: `${count}` });
		const flip = () => {
			this.showFuture = !this.showFuture;
			this.afterFilterChange();
		};
		btn.addEventListener("click", flip);
		btn.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" || evt.key === " ") {
				evt.preventDefault();
				evt.stopPropagation();
				flip();
			}
		});
	}

	/** A scrap's icon beside a day's ticks; a reviewed one folds down to a tick's size. */
	private scrapQueueIcon(el: HTMLElement, reviewed: boolean) {
		el.toggleClass("is-reviewed", reviewed);
		if (!reviewed) setIcon(el, "sticky-note");
	}

	private renderRow(list: HTMLElement, e: QueueEntry, today: string): HTMLElement {
		const row = list.createDiv({ cls: "pnr-row" });
		row.setAttr("role", "button");
		row.setAttr("tabindex", "0");
		row.dataset.path = e.path;
		row.toggleClass("is-current", e.path === this.currentPath);
		row.toggleClass("is-reviewed", !e.needsReview);
		row.toggleClass("is-band", e.kind !== "daily");
		const d = daysAgo(e.anchor, today);
		row.addClass(d <= 0 ? "age-progress" : d < 7 ? "age-recent" : "age-old");

		const date = row.createDiv({ cls: "pnr-row-date" });
		const s = moment(e.start, "YYYY-MM-DD");
		const scrapPage = this.isScrapPage(e);
		switch (scrapPage ? "scrap" : e.kind) {
			case "scrap": {
				// A scrap's own page sits under its day: a small note icon and its name.
				const x = e.scraps[0];
				row.addClass("is-scrap");
				row.style.setProperty("--pnr-scrap-color", this.scrapColor(x));
				const icon = date.createSpan({ cls: "pnr-row-scrap-icon" });
				icon.toggleClass("is-reviewed", !x.needsReview);
				setIcon(icon, "sticky-note");
				date.createSpan({ cls: "pnr-row-scrap-title", text: this.scrapName(x) });
				date.setAttr("aria-label", `${extraLabel(this.extraFolder(x.folderId) ?? this.missingFolder())}: ${x.title}`);
				break;
			}
			case "daily":
				date.createSpan({ cls: "pnr-row-day", text: s.format("D") });
				date.createSpan({ cls: "pnr-row-sub", text: s.format("ddd") });
				if (e.note === null) row.addClass("is-scraps-only");
				break;
			case "weekly":
				date.createSpan({ cls: "pnr-row-label", text: `Week ${weekNumber(e, this.settings.kinds.weekly.titleFormat)}` });
				date.createSpan({ cls: "pnr-row-sub", text: rangeLabel(e.start, e.end) });
				break;
			case "monthly":
				date.createSpan({ cls: "pnr-row-label", text: s.format("MMMM") });
				date.createSpan({ cls: "pnr-row-sub", text: "month note" });
				break;
			case "quarterly":
				date.createSpan({ cls: "pnr-row-label", text: `Q${s.quarter()}` });
				date.createSpan({ cls: "pnr-row-sub", text: "quarter note" });
				break;
			case "yearly":
				date.createSpan({ cls: "pnr-row-label", text: s.format("YYYY") });
				date.createSpan({ cls: "pnr-row-sub", text: "year note" });
				break;
		}

		row.createSpan({ cls: "pnr-row-leader" });
		const ticks = row.createDiv({ cls: "pnr-ticks" });
		if (!scrapPage && e.scraps.length > 0) {
			// The day's scraps, before the ticks: one icon and a count, or one icon per scrap.
			const pile = ticks.createSpan({ cls: "pnr-row-scraps" });
			if (this.settings.scrapQueueStyle === "each") {
				pile.addClass("is-each");
				const shown = e.scraps.slice(0, MAX_SCRAP_ICONS);
				for (const x of shown) {
					const icon = pile.createSpan({ cls: "pnr-row-scrap-dot" });
					icon.style.setProperty("--pnr-scrap-color", this.scrapColor(x));
					this.scrapQueueIcon(icon, !x.needsReview);
				}
				if (e.scraps.length > shown.length) pile.createSpan({ text: `+${e.scraps.length - shown.length}` });
			} else {
				// One icon for them all: faded once every one is reviewed.
				const icon = pile.createSpan({ cls: "pnr-row-scrap-dot is-pile" });
				this.scrapQueueIcon(icon, e.scraps.every((x) => !x.needsReview));
				if (e.scraps.length > 1) pile.createSpan({ text: String(e.scraps.length) });
			}
			pile.setAttr("aria-label", `${e.scraps.length} ${e.scraps.length === 1 ? "scrap" : "scraps"}`);
		}
		const all = ticksFor(e, this.settings);
		if (!e.needsReview) {
			ticks.createSpan({ cls: "pnr-row-clear", text: "reviewed" });
		} else if (all.length === 0) {
			ticks.createSpan({ cls: "pnr-row-clear", text: "clear" });
		} else {
			for (const t of all.slice(0, MAX_TICKS)) {
				const tick = ticks.createSpan({ cls: t.task ? "pnr-tick is-task" : "pnr-tick" });
				tick.style.setProperty("--pnr-color", this.colorFor(t.typeId));
			}
			if (all.length > MAX_TICKS) ticks.createSpan({ cls: "pnr-tick-more", text: `+${all.length - MAX_TICKS}` });
			row.setAttr("aria-label", this.countSummary(e));
		}

		row.createDiv({ cls: "pnr-row-age", text: scrapPage ? "" : shortAge(e, today) });
		const go = () => {
			this.goTo(e.path);
			if (this.contentEl.hasClass("is-drawer")) this.setQueueOpen(false);
		};
		row.addEventListener("click", go);
		row.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" || evt.key === " ") {
				evt.preventDefault();
				evt.stopPropagation();
				go();
			}
		});
		return row;
	}

	private countSummary(e: QueueEntry): string {
		return this.typeOrder()
			.filter((id) => e.counts[id])
			.map((id) => `${e.counts[id].open + e.counts[id].tasks} ${this.labelFor(id)}`)
			.join(", ");
	}

	// ---------------------------------------------------------------- navigation

	goTo(path: string | null) {
		if (this.continuous) {
			if (path) this.scrollToDay(path);
			return;
		}
		if (path !== this.currentPath) this.shownNote = null;
		if (this.armed && this.armed.path !== path) this.disarm(false);
		this.currentPath = path;
		this.mainEl.scrollTop = 0;
		this.resetSideways();
		// Take focus back from whichever button was clicked, so Enter means "mark reviewed".
		if (this.contentEl.contains(document.activeElement) || document.activeElement === document.body) {
			this.contentEl.focus({ preventScroll: true });
		}
		this.renderTop();
		this.renderQueue();
		void this.renderNote(false);
	}

	step(delta: number) {
		const vis = this.visible();
		if (vis.length === 0) return;
		const i = vis.findIndex((e) => e.path === this.currentPath);
		let next: number;
		if (i === -1) next = delta > 0 ? 0 : vis.length - 1;
		else next = i + delta;
		if (next < 0 || next >= vis.length) return;
		this.goTo(vis[next].path);
	}

	/**
	 * After the current note leaves the queue: go to the note that now holds its position
	 * if that's a past note still to review, else the next one after it, else the empty
	 * state. Never moves on to an in-progress note.
	 */
	private goToNextAfter(prev: QueueEntry | null, prevIndex?: number) {
		const vis = this.visible();
		const today = this.store.today;
		let from = prevIndex ?? 0;
		if (prev && prevIndex === undefined) {
			const i = vis.findIndex((e) => e.path === prev.path);
			if (i !== -1) from = i + 1;
		}
		const candidates = [...vis.slice(from), ...vis.slice(0, from)];
		const next = candidates.find((e) => e.needsReview && isPast(e, today) && e.path !== prev?.path);
		this.goTo(next?.path ?? null);
	}

	/** Open the page's note (or, on a page with no periodic note, its first scrap). */
	openInEditor(newTab = true) {
		const e = this.current();
		const path = e?.note?.path ?? e?.scraps[0]?.path;
		if (path) this.openPath(path, newTab);
	}

	private openPath(path: string, newTab = true) {
		const file = this.fileAt(path);
		if (file) void this.app.workspace.getLeaf(newTab ? "tab" : false).openFile(file);
	}

	private fileAt(path: string): TFile | null {
		const f = this.app.vault.getAbstractFileByPath(path);
		return f instanceof TFile ? f : null;
	}

	/** A stand-in for a scrap whose folder was removed from the settings since it was read. */
	private missingFolder(): ExtraFolder {
		return { ...DEFAULT_EXTRA_FOLDER, id: "", label: "Scrap" };
	}

	/** A scrap's name without the date, for places that already show the day. */
	private scrapName(x: ExtraEntry): string {
		return x.name;
	}

	/** A scrap's Personal Garden status, when its folder shows it. */
	private gardenFor(x: ExtraEntry) {
		if (!this.extraFolder(x.folderId)?.showGarden) return null;
		const file = this.fileAt(x.path);
		const cache = file ? this.app.metadataCache.getFileCache(file) : null;
		return cache ? gardenTag(getAllTags(cache) ?? [], this.settings.gardenTagPrefix) : null;
	}

	/** A garden status as its emoji (or its name, without one); with its name too when `withName`. */
	private renderGarden(parent: HTMLElement, g: GardenTag, withName: boolean): HTMLElement {
		const badge = parent.createSpan({ cls: "pnr-garden" + (withName ? " has-name" : "") });
		badge.setAttr("aria-label", `#${g.tag}`);
		if (!withName) badge.setAttr("data-tooltip-position", "top");
		if (g.emoji) badge.createSpan({ cls: "pnr-garden-emoji", text: g.emoji });
		if (withName || !g.emoji) badge.createSpan({ cls: "pnr-garden-name", text: g.name });
		return badge;
	}

	private scrapColor(x: ExtraEntry): string {
		return this.extraFolder(x.folderId)?.color || "var(--color-yellow)";
	}

	// ---------------------------------------------------------------- the note

	private async renderNote(keepScroll: boolean) {
		if (this.continuous) {
			this.renderStream(true);
			return;
		}
		this.closeStream();
		const token = ++this.renderToken;
		const e = this.current();
		const members: { file: TFile; scrap: ExtraEntry | null; needsReview: boolean }[] = [];
		// A reviewed daily note stays off the page while its day still has scraps to review.
		const hideNote = !!e?.note && !e.note.needsReview && e.needsReview && e.scraps.length > 0
			&& this.settings.extraLayout === "below" && this.settings.hideReviewedNote && this.shownNote !== e.path;
		if (e?.note && !hideNote) {
			const f = this.fileAt(e.note.path);
			if (f) members.push({ file: f, scrap: null, needsReview: e.note.needsReview });
		}
		for (const x of e?.scraps ?? []) {
			const f = this.fileAt(x.path);
			if (f) members.push({ file: f, scrap: x, needsReview: x.needsReview });
		}
		if (!e || members.length === 0) {
			this.renderEmpty();
			return;
		}
		const raws = await Promise.all(members.map((m) => this.app.vault.cachedRead(m.file)));
		if (token !== this.renderToken) return;
		const sections: Section[] = members.map((m, i) => ({
			file: m.file,
			analysis: analyzeNote(raws[i], m.file.basename, this.settings,
				m.scrap ? this.extraFolder(m.scrap.folderId)?.defaultType || undefined : undefined,
				// A scrap titled by its first H1 doesn't repeat it on the page.
				!!m.scrap && this.extraFolder(m.scrap.folderId)?.titleFrom === "heading"),
			itemEls: [],
			matched: false,
			counted: !e.needsReview || m.needsReview,
		}));

		const withNote = members[0]?.scrap === null;
		const sheet = createDiv({ cls: "pnr-sheet" });
		// The day's note dresses the page: shown, or folded away (reviewed) while its scraps wait.
		const hiddenFile = hideNote && e.note ? this.fileAt(e.note.path) : null;
		const showBanner = withNote || (!!hiddenFile && this.settings.bannerOnReviewedNote);
		const showEmblem = withNote || (!!hiddenFile && this.settings.emblemOnReviewedNote);
		const dressFile = withNote ? sections[0].file : showBanner || showEmblem ? hiddenFile : null;
		if (dressFile) {
			const fm = this.app.metadataCache.getFileCache(dressFile)?.frontmatter;
			const cssclasses = fm?.cssclasses;
			const extra = Array.isArray(cssclasses) ? cssclasses : typeof cssclasses === "string" ? cssclasses.split(/[\s,]+/) : [];
			for (const c of extra) if (typeof c === "string" && c) sheet.addClass(c);
			if (showBanner && this.settings.bannerKinds[e.kind] && this.settings.bannerField.trim()) {
				const src = this.bannerSrc(fm?.[this.settings.bannerField.trim()], dressFile.path);
				if (src) this.renderBanner(sheet, src);
			}
		}
		const scrapPage = this.isScrapPage(e);
		if (scrapPage) {
			sheet.addClass("is-scrap");
			sheet.style.setProperty("--pnr-scrap-color", this.scrapColor(e.scraps[0]));
		}

		this.renderMasthead(sheet, e, !!dressFile && showEmblem);
		this.renderSummary(sheet, sections.filter((x) => x.counted).map((x) => x.analysis));

		const component = new Component();
		component.load();
		const bodies: HTMLElement[] = [];
		const render = async (sec: Section, el: HTMLElement) => {
			bodies.push(el);
			await MarkdownRenderer.render(this.app, sec.analysis.renderText, el, sec.file.path, component);
		};
		/** Sheets drawn after the main one (a day's scraps). */
		const extraSheets: HTMLElement[] = [];
		let next = 0;
		if (hideNote) {
			const hidden = sheet.createDiv({ cls: "pnr-note-hidden" });
			hidden.createSpan({ text: "The daily note is reviewed. Only this day's scraps are left." });
			const show = hidden.createEl("button", { cls: "pnr-link-btn", text: "Show it" });
			show.addEventListener("click", () => {
				this.shownNote = e.path;
				void this.renderNote(true);
			});
		}
		if (withNote) {
			await render(sections[next++], sheet.createDiv({ cls: "pnr-note markdown-rendered markdown-preview-view" }));
		}
		if (scrapPage) {
			await render(sections[next++], sheet.createDiv({ cls: "pnr-note markdown-rendered markdown-preview-view" }));
		} else if (next < sections.length) {
			// Each scrap is a sheet of its own under the day's sheet, like a scrap's own page.
			if (!e.note) {
				sheet.createDiv({
					cls: "pnr-scraps-heading",
					text: this.settings.hideDailyNotes ? "Daily notes are hidden" : "No daily note for this day",
				});
			}
			const pile = createDiv({ cls: "pnr-scraps" });
			extraSheets.push(pile);
			for (const x of e.scraps) {
				if (next >= sections.length) break;
				const sec = sections[next];
				if (sec.file.path !== x.path) continue;
				next++;
				const card = pile.createDiv({ cls: "pnr-sheet is-scrap pnr-scrap-sheet" });
				card.style.setProperty("--pnr-scrap-color", this.scrapColor(x));
				card.toggleClass("is-reviewed", !x.needsReview);
				const headRow = card.createDiv({ cls: "pnr-scrap-head" });
				// A reviewed scrap folds down to this bar; the chevron opens it.
				if (!x.needsReview && this.settings.collapseReviewedScraps) {
					const open = this.expandedScraps.has(x.path);
					card.toggleClass("is-collapsed", !open);
					const fold = headRow.createEl("button", { cls: "pnr-scrap-fold clickable-icon" });
					setIcon(fold, "chevron-right");
					fold.setAttr("aria-expanded", open ? "true" : "false");
					fold.setAttr("aria-label", open ? "Fold this reviewed scrap" : "Show this reviewed scrap");
					fold.addEventListener("click", () => {
						const now = !this.expandedScraps.has(x.path);
						if (now) this.expandedScraps.add(x.path);
						else this.expandedScraps.delete(x.path);
						card.toggleClass("is-collapsed", !now);
						fold.setAttr("aria-expanded", now ? "true" : "false");
						fold.setAttr("aria-label", now ? "Fold this reviewed scrap" : "Show this reviewed scrap");
					});
				}
				const head = headRow.createDiv({ cls: "pnr-scrap-id" });
				const folder = this.extraFolder(x.folderId) ?? this.missingFolder();
				head.createSpan({ cls: "pnr-scrap-folder", text: extraLabel(folder) });
				const title = head.createEl("a", {
					cls: "pnr-scrap-title", text: this.scrapName(x), attr: { href: "#", "aria-label": `Open ${x.title} in the editor` },
				});
				title.addEventListener("click", (evt) => {
					evt.preventDefault();
					this.openPath(x.path, true);
				});
				if (x.time) head.createSpan({ cls: "pnr-scrap-time", text: x.time });
				const garden = this.gardenFor(x);
				// The status sits just before the scrap's button, centred on it.
				const end = garden ? headRow.createDiv({ cls: "pnr-scrap-end" }) : headRow;
				if (garden) this.renderGarden(end, garden, false);
				if (this.settings.scrapReview === "separate") {
					const btn = end.createEl("button", { cls: "pnr-scrap-mark" });
					btn.toggleClass("is-reviewed", !x.needsReview);
					setIcon(btn.createSpan(), x.needsReview ? "check" : "check-check");
					btn.createSpan({ text: x.needsReview ? "Mark reviewed" : "Reviewed" });
					btn.setAttr("aria-label", x.needsReview ? `Mark "${x.name}" reviewed` : `Reviewed. Click to mark "${x.name}" unreviewed`);
					btn.addEventListener("click", () => void this.markScrap(x));
				} else if (!x.needsReview && (e.needsReview || this.settings.collapseReviewedScraps)) {
					head.createSpan({ cls: "pnr-reviewed-pill", text: "Reviewed" });
				}
				await render(sec, card.createDiv({ cls: "pnr-note pnr-scrap-body markdown-rendered markdown-preview-view" }));
				if (token !== this.renderToken) break;
			}
		}
		if (token !== this.renderToken) {
			component.unload();
			return;
		}

		const scroll = this.mainEl.scrollTop;
		if (this.noteComponent) this.removeChild(this.noteComponent);
		this.noteComponent = component;
		this.addChild(component);
		this.sections = sections;
		this.sheetEl.empty();
		this.sheetEl.appendChild(sheet);
		this.checkEmblem(sheet);
		for (const x of extraSheets) this.sheetEl.appendChild(x);
		this.renderActions();
		sections.forEach((sec, i) => this.decorate(bodies[i], sec, sheet));
		if (keepScroll) this.mainEl.scrollTop = scroll;
		for (const s of ["tint", "bar", "checkbox", "none"]) {
			this.contentEl.toggleClass("pnr-highlight-" + s, s === this.settings.highlightStyle);
		}
	}

	/** The image a note's banner property points to, as a URL the page can load. */
	private bannerSrc(value: unknown, notePath: string): string | null {
		const target = parseBanner(value);
		if (!target) return null;
		if ("url" in target) return target.url;
		const rel = resolveRelative(target.link, notePath);
		const file = (rel !== null ? this.app.vault.getAbstractFileByPath(normalizePath(rel)) : null)
			?? this.app.metadataCache.getFirstLinkpathDest(target.link, notePath)
			?? this.app.vault.getAbstractFileByPath(normalizePath(target.link));
		return file instanceof TFile ? this.app.vault.getResourcePath(file) : null;
	}

	private renderBanner(sheet: HTMLElement, src: string) {
		sheet.addClass("has-banner");
		const banner = sheet.createDiv({ cls: "pnr-banner" });
		banner.toggleClass("is-faded", this.settings.bannerEdge === "fade");
		const height = Platform.isMobile ? this.settings.bannerHeightMobile : this.settings.bannerHeight;
		banner.style.setProperty("--pnr-banner-height", `${height}px`);
		const img = banner.createEl("img", { attr: { src, alt: "", draggable: "false" } });
		img.addEventListener("error", () => {
			banner.remove();
			sheet.removeClass("has-banner");
		});
	}

	private renderMasthead(sheet: HTMLElement, e: QueueEntry, emblem: boolean) {
		const m = mastheadFor(e, this.settings);
		const head = sheet.createDiv({ cls: "pnr-masthead" });
		const maskVar = cssVarName(this.settings.emblemMaskVar);
		if (emblem && this.settings.showEmblem && maskVar) {
			head.addClass("has-emblem");
			head.style.setProperty("--pnr-emblem-scale", String(this.settings.emblemScale));
			const emblem = head.createDiv({ cls: "pnr-emblem", attr: { "aria-hidden": "true", "data-mask-var": maskVar } });
			emblem.style.setProperty("--pnr-emblem-mask", `var(${maskVar})`);
			const colorVar = cssVarName(this.settings.emblemColorVar);
			if (colorVar) emblem.style.setProperty("--pnr-emblem-color", `var(${colorVar}, var(--text-accent))`);
		}
		if (this.isScrapPage(e)) {
			const x = e.scraps[0];
			const folder = this.extraFolder(x.folderId) ?? this.missingFolder();
			head.createDiv({ cls: "pnr-kicker", text: `${extraLabel(folder)} · ${moment(e.start, "YYYY-MM-DD").format("ddd D MMMM YYYY")}` });
			head.createDiv({ cls: "pnr-headline pnr-scrap-headline", text: this.scrapName(x) });
		} else {
			head.createDiv({ cls: "pnr-kicker", text: m.kicker });
			head.createDiv({ cls: "pnr-headline", text: m.headline });
		}
		const meta = head.createDiv({ cls: "pnr-meta" });
		meta.createSpan({ text: longAge(e, this.store.today) });
		const vis = this.visible();
		const i = vis.findIndex((x) => x.path === e.path);
		if (i !== -1) meta.createSpan({ text: `${i + 1} / ${vis.length}` });
		if (!this.isScrapPage(e) && e.scraps.length > 0) {
			const n = e.scraps.length;
			const pile = meta.createSpan({ cls: "pnr-meta-scraps" });
			setIcon(pile.createSpan(), "sticky-note");
			pile.createSpan({ text: `${n} ${n === 1 ? "scrap" : "scraps"}` });
		}
		if (this.isScrapPage(e)) {
			const garden = this.gardenFor(e.scraps[0]);
			if (garden) this.renderGarden(meta, garden, true);
		}
		if (!e.needsReview) meta.createSpan({ cls: "pnr-reviewed-pill", text: "Reviewed" });
		else if (!isPast(e, this.store.today)) meta.createSpan({ cls: "pnr-progress-pill", text: "In progress" });
	}

	/** Drop the emblem when its mask property isn't set for this note (no snippet, no crest). */
	private checkEmblem(sheet: HTMLElement) {
		const emblem = sheet.querySelector<HTMLElement>(".pnr-emblem");
		if (!emblem) return;
		const maskVar = emblem.getAttr("data-mask-var") ?? "";
		const value = getComputedStyle(emblem).getPropertyValue(maskVar).trim();
		if (!value || value === "none" || value === "initial") {
			emblem.parentElement?.removeClass("has-emblem");
			emblem.remove();
		}
	}

	/** Type chips and totals for the notes on the page that count. */
	private renderSummary(sheet: HTMLElement, analyses: NoteAnalysis[]) {
		const counts: Record<string, { open: number; tasks: number }> = {};
		let open = 0;
		let tasks = 0;
		let settled = 0;
		for (const a of analyses) {
			for (const [id, c] of Object.entries(a.counts)) {
				const t = counts[id] ?? (counts[id] = { open: 0, tasks: 0 });
				t.open += c.open;
				t.tasks += c.tasks;
			}
			open += a.open;
			tasks += a.tasks;
			settled += a.settled;
		}
		const sum = sheet.createDiv({ cls: "pnr-summary" });
		if (open === 0) {
			sum.createSpan({ cls: "pnr-summary-clear", text: "Nothing left open. Safe to mark reviewed." });
			if (settled > 0) sum.createSpan({ cls: "pnr-summary-meta", text: `${settled} settled` });
			return;
		}
		for (const id of this.typeOrder()) {
			const c = counts[id];
			if (!c) continue;
			const chip = sum.createEl("button", { cls: "pnr-type-chip" });
			chip.style.setProperty("--pnr-color", this.colorFor(id));
			chip.createSpan({ cls: "pnr-type-dot" });
			chip.createSpan({ text: `${c.open + c.tasks} ${this.labelFor(id)}` });
			if (c.tasks > 0) chip.setAttr("aria-label", `${c.tasks} tagged ${this.settings.taskTag}`);
			chip.addEventListener("click", () => this.scrollToFirst(id));
		}
		const parts = [`${open} open`];
		if (tasks) parts.push(`${tasks} ${tasks === 1 ? "task" : "tasks"}`);
		if (settled) parts.push(`${settled} settled`);
		sum.createSpan({ cls: "pnr-summary-meta", text: parts.join(" · ") });
	}

	/**
	 * The bar under the note: the Undo strip (while the last "Mark reviewed" can be undone),
	 * then the buttons. While "Mark reviewed" waits for confirmation, a tint across the
	 * button bar drains right to left; it's cancelled when the tint runs out.
	 */
	private renderActions() {
		const host = this.barHostEl;
		host.empty();
		const e = this.current();
		const now = Date.now();

		if (this.undo) {
			const u = this.undo;
			const btn = host.createEl("button", {
				cls: "pnr-btn pnr-undo-btn",
				attr: { "aria-label": `Undo: mark ${u.label} unreviewed (u)` },
			});
			this.addTimer(btn, UNDO_MS, u.until - now);
			setIcon(btn.createSpan(), "undo-2");
			btn.createSpan({ text: "Undo" });
			btn.addEventListener("click", () => void this.undoLast());
		}
		if (this.continuous) {
			for (const [path, day] of this.days) {
				if (day.armed !== (this.armed?.path === path)) this.drawDayHead(path, day);
			}
			return;
		}
		if (!e) return;

		const bar = host.createDiv({ cls: "pnr-actions" });
		const armed = this.armed?.path === e.path ? this.armed : null;

		const prev = bar.createEl("button", { cls: "pnr-btn pnr-prev", attr: { "aria-label": "Previous note (←)" } });
		setIcon(prev, "chevron-left");
		prev.addEventListener("click", () => this.step(-1));

		const open = bar.createEl("button", { cls: "pnr-btn pnr-open" });
		setIcon(open.createSpan(), "file-text");
		open.createSpan({ cls: "pnr-btn-label", text: "Open note" });
		open.setAttr("aria-label", "Open in the editor (o)");
		open.addEventListener("click", () => this.openInEditor(true));

		const mark = bar.createEl("button", { cls: "pnr-btn pnr-mark" });
		// Both labels are laid over each other and only one is shown, so the button keeps
		// the width of the longer one and doesn't jump when it switches to "Confirm".
		const faces = mark.createSpan({ cls: "pnr-mark-faces" });
		const face = (icon: string, text: string, shown: boolean) => {
			const f = faces.createSpan({ cls: "pnr-mark-face" + (shown ? "" : " is-hidden") });
			if (!shown) f.setAttr("aria-hidden", "true");
			setIcon(f.createSpan(), icon);
			f.createSpan({ cls: "pnr-mark-text", text });
		};
		if (!e.needsReview) {
			face("rotate-ccw", "Mark unreviewed", true);
		} else {
			const narrow = this.contentEl.hasClass("is-narrow");
			const targets = this.reviewTargets(e, true);
			const open = targets.reduce((n, t) => n + t.open, 0);
			const scrapsOnly = !!e.note && targets.length > 0 && targets.every((t) => t.path !== e.note!.path);
			const confirm = open > 0 ? (narrow ? `Confirm (${open} open)` : `Confirm · ${open} still open`) : (narrow ? "Confirm" : "Confirm reviewed");
			face("check", scrapsOnly ? (narrow ? "Mark scraps" : "Mark scraps reviewed") : "Mark reviewed", !armed);
			face("check-check", confirm, !!armed);
			if (armed) {
				mark.addClass("is-armed");
				this.addTimer(mark, CONFIRM_MS, armed.until - now);
				mark.setAttr("aria-label", "Click or press Enter again to mark reviewed. Esc cancels.");
			} else {
				mark.addClass("mod-cta");
				mark.setAttr("aria-label", "Mark reviewed (Enter)");
			}
		}
		if (this.reviewTargets(e, e.needsReview).length === 0) {
			mark.disabled = true;
			mark.setAttr("aria-label", `Set "${statusFieldFor(e.kind, this.settings)}" in the note to change its review state`);
		}
		mark.addEventListener("click", () => (e.needsReview ? this.markReviewed() : this.markUnreviewed()));

		const next = bar.createEl("button", { cls: "pnr-btn pnr-next", attr: { "aria-label": "Next note (→)" } });
		setIcon(next, "chevron-right");
		next.addEventListener("click", () => this.step(1));
	}

	/** A tint behind `el` that drains right to left over `total` ms, `left` ms of it remaining. */
	private addTimer(el: HTMLElement, total: number, left: number) {
		// Drawn as part of the button's own background (no overlay element): WebKit
		// stopped painting the whole button when an animated layer sat behind its label.
		el.addClass("pnr-has-timer");
		el.style.setProperty("--pnr-timer-duration", `${total}ms`);
		el.style.setProperty("--pnr-timer-delay", `-${Math.max(0, total - left)}ms`);
	}

	private arm(path: string) {
		this.disarm(false);
		const timer = window.setTimeout(() => this.disarm(), CONFIRM_MS);
		this.armed = { path, until: Date.now() + CONFIRM_MS, timer };
		this.renderActions();
	}

	private disarm(render = true) {
		if (!this.armed) return;
		window.clearTimeout(this.armed.timer);
		this.armed = null;
		if (render) this.renderActions();
	}

	private clearUndo(render = true) {
		if (!this.undo) return;
		window.clearTimeout(this.undo.timer);
		this.undo = null;
		if (render) this.renderActions();
	}

	/** Put the notes back the way they were before the last "Mark reviewed", and go back to the page. */
	async undoLast() {
		const u = this.undo;
		if (!u) return;
		this.clearUndo(false);
		let failed = false;
		for (const w of u.writes) {
			const f = this.fileAt(w.path);
			if (!f) continue;
			try {
				await this.app.vault.process(f, (data) =>
					// Unchanged since: restore it exactly. Edited since: just set the field back.
					data === w.after ? w.before : withFrontmatterValue(data, w.field, w.back));
				this.store.setNeedsReview(w.path, true);
			} catch (err) {
				console.error("Periodic Note Review: couldn't undo", err);
				failed = true;
			}
		}
		if (failed) new Notice("Couldn't undo every note. See the console for details.");
		if (this.continuous) {
			this.renderActions();
			const day = this.days.get(u.page);
			const main = this.mainEl.getBoundingClientRect();
			const box = day?.el.getBoundingClientRect();
			if (box && (box.bottom < main.top + 40 || box.top > main.bottom - 40)) this.scrollToDay(u.page);
			return;
		}
		this.goTo(this.store.pageKeyFor(u.page) ?? u.page);
	}

	private renderEmpty() {
		this.sections = [];
		if (this.noteComponent) this.removeChild(this.noteComponent);
		this.noteComponent = null;
		const el = this.sheetEl;
		el.empty();
		this.renderActions();
		const box = el.createDiv({ cls: "pnr-sheet pnr-empty" });
		if (!this.store.ready) {
			box.createDiv({ cls: "pnr-empty-title", text: "Reading your notes…" });
			return;
		}
		const today = this.store.today;
		const pastInFilter = this.visible().filter((e) => e.needsReview && isPast(e, today));
		const pastAll = this.toReview();
		const folder = this.streamFolder;
		if (folder && pastInFilter.length === 0 && pastAll.length === 0) {
			box.createDiv({ cls: "pnr-empty-title", text: `Nothing to review in ${extraLabel(folder)}` });
			const n = this.pages.size;
			if (n > 0 && !this.settings.showReviewed) {
				box.createDiv({ text: `${n} reviewed or upcoming.` });
				const show = box.createDiv().createEl("button", { text: "Show reviewed" });
				show.addEventListener("click", () => {
					this.settings.showReviewed = true;
					void this.plugin.saveSettings(false);
				});
			}
		} else if (pastAll.length === 0) {
			box.createDiv({ cls: "pnr-empty-title", text: "Desk clear" });
			box.createDiv({ text: "Every past note is reviewed." });
		} else if (pastInFilter.length === 0) {
			box.createDiv({ cls: "pnr-empty-title", text: "Nothing to review with these filters" });
			box.createDiv({ text: `${pastAll.length} to review in total.` });
			const clear = box.createDiv().createEl("button", { text: "Clear filters" });
			clear.addEventListener("click", () => {
				this.filter = "all";
				this.typeFilter.clear();
				this.clearHiddenFolders();
				this.afterFilterChange();
			});
		} else {
			box.createDiv({ cls: "pnr-empty-title", text: "Pick a note from the queue" });
		}
		const inProgress = [...this.pages.values()].filter((e) => e.needsReview && !isPast(e, today)).length;
		if (inProgress > 0) {
			box.createDiv({
				cls: "pnr-empty-meta",
				text: `${inProgress} ${inProgress === 1 ? "note is" : "notes are"} still in progress. You can open them from the queue.`,
			});
		}
	}

	// ---------------------------------------------------------------- the continuous view

	/** Forget what was kept in view, and go back to the top of the list. */
	private resetStream() {
		this.keptDays.clear();
		this.ticked = [];
		this.dayFolds.clear();
		if (this.continuous) this.mainEl.scrollTop = 0;
	}

	private closeStream() {
		if (!this.streamEl) return;
		this.streamWatch?.disconnect();
		this.streamWatch = null;
		this.streamSizes?.disconnect();
		this.streamSizes = null;
		for (const day of this.days.values()) this.dropDay(day);
		this.days.clear();
		this.streamEl.remove();
		this.streamEl = null;
		this.contentEl.removeClass("is-stream");
		this.mainEl.scrollTop = 0;
	}

	private dropDay(day: Day) {
		day.token++;
		this.streamWatch?.unobserve(day.el);
		this.streamSizes?.unobserve(day.el);
		if (day.component) this.removeChild(day.component);
		day.el.remove();
	}

	/** Bring the list up to date. Notes already drawn are kept, and redrawn if they changed or with `force`. */
	private renderStream(force: boolean) {
		const vis = this.visible();
		if (!this.store.ready || vis.length === 0) {
			this.renderToken++;
			this.closeStream();
			this.renderEmpty();
			return;
		}
		if (!this.streamEl) {
			this.renderToken++;
			this.sections = [];
			if (this.noteComponent) this.removeChild(this.noteComponent);
			this.noteComponent = null;
			this.sheetEl.empty();
			this.mainEl.scrollTop = 0;
			this.contentEl.addClass("is-stream");
			this.streamEl = this.sheetEl.createDiv({ cls: "pnr-sheet pnr-stream" });
			this.streamWatch = new IntersectionObserver((seen) => {
				for (const s of seen) {
					const path = (s.target as HTMLElement).dataset.path ?? "";
					const day = this.days.get(path);
					if (!day) continue;
					day.near = s.isIntersecting;
					void this.drawDayBody(path, day);
				}
			}, { root: this.mainEl, rootMargin: "800px 0px" });
			// Images loading, or the pane changing width, above what's on screen: stay in place.
			this.streamSizes = new ResizeObserver((seen) => {
				const top = this.mainEl.getBoundingClientRect().top;
				let grown = 0;
				for (const s of seen) {
					const day = this.days.get((s.target as HTMLElement).dataset.path ?? "");
					if (!day) continue;
					const height = day.el.offsetHeight;
					// Where it ended before it changed.
					if (day.el.getBoundingClientRect().top - grown + day.height <= top + 1) grown += height - day.height;
					day.height = height;
				}
				if (grown && this.mainEl.scrollTop > 4) this.mainEl.scrollTop += grown;
				this.fitStreamEnd();
			});
		}
		const list = this.streamEl;
		list.toggleClass("is-cards", !!this.streamFolder);
		for (const s of ["tint", "bar", "checkbox", "none"]) {
			this.contentEl.toggleClass("pnr-highlight-" + s, s === this.settings.highlightStyle);
		}
		this.keepPlace(() => {
			const listed = new Set(vis.map((e) => e.path));
			for (const [path, day] of this.days) {
				if (listed.has(path)) continue;
				this.dropDay(day);
				this.days.delete(path);
			}
			vis.forEach((e, i) => {
				const source = e.note ?? e.scraps[0];
				let day = this.days.get(e.path);
				const isNew = !day;
				if (!day) {
					const el = createDiv({ attr: { "data-path": e.path } });
					day = {
						entry: e, source, height: 0, reviewed: !e.needsReview, armed: false, el,
						headEl: el.createDiv({ cls: "pnr-day-head" }), bodyEl: el.createDiv({ cls: "pnr-day-body" }),
						near: false, stale: true, token: 0, component: null,
					};
					// Roughly the height its items will take, so the scroll bar doesn't lurch.
					if (e.needsReview && e.open > 0) day.bodyEl.style.minHeight = `${Math.min(e.open, 30) * 30 + 30}px`;
					this.days.set(e.path, day);
				}
				if (list.children[i] !== day.el) list.insertBefore(day.el, list.children[i] ?? null);
				if (isNew) {
					this.streamWatch?.observe(day.el);
					this.streamSizes?.observe(day.el);
				}
				day.entry = e;
				if (!isNew && !force && day.source === source && day.reviewed === !e.needsReview) return;
				day.source = source;
				day.reviewed = !e.needsReview;
				day.stale = true;
				this.drawDayHead(e.path, day);
				void this.drawDayBody(e.path, day);
			});
		});
		for (const day of this.days.values()) day.height = day.el.offsetHeight;
		this.fitStreamEnd();
		if (!this.currentPath || !this.days.has(this.currentPath)) this.currentPath = this.dayAtTop();
		this.renderActions();
	}

	/** Room under the last card for it to reach the top (without cards, the last note is stretched instead). */
	private fitStreamEnd() {
		const last = this.streamEl?.lastElementChild;
		if (last instanceof HTMLElement) {
			this.streamEl!.style.setProperty("--pnr-stream-end", `${Math.max(16, this.mainEl.clientHeight - last.offsetHeight)}px`);
		}
	}

	private dayFolded(path: string, day: Day): boolean {
		return this.dayFolds.get(path) ?? day.reviewed;
	}

	/** A note's line in the list: its date (a link to it), what's left in it, crest and review button. */
	private drawDayHead(path: string, day: Day) {
		const { entry: n, headEl: head } = day;
		const scrap = n.note ? null : n.scraps[0];
		const today = this.store.today;
		const focused = head.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.act : null;
		day.armed = this.armed?.path === path;
		const folded = this.dayFolded(path, day);

		const file = this.fileAt(path);
		const css: unknown = file ? this.app.metadataCache.getFileCache(file)?.frontmatter?.cssclasses : null;
		const extra = (Array.isArray(css) ? css : typeof css === "string" ? css.split(/[\s,]+/) : [])
			.filter((c): c is string => typeof c === "string" && !!c);
		day.el.className = "pnr-day";
		for (const c of extra) day.el.addClass(c);
		day.el.toggleClass("is-band", n.kind !== "daily");
		day.el.toggleClass("is-scrap", !!scrap);
		if (scrap) day.el.style.setProperty("--pnr-scrap-color", this.scrapColor(scrap));
		day.el.toggleClass("is-reviewed", day.reviewed);
		day.el.toggleClass("is-clear", n.open === 0);
		day.el.toggleClass("is-folded", folded);

		head.empty();
		const fold = head.createEl("button", { cls: "pnr-day-fold clickable-icon", attr: { "data-act": "fold" } });
		setIcon(fold, "chevron-right");
		fold.setAttr("aria-expanded", folded ? "false" : "true");
		fold.setAttr("aria-label", folded ? "Show this note's items" : "Fold this note");
		fold.addEventListener("click", () => {
			this.dayFolds.set(path, !folded);
			this.drawDayHead(path, day);
			void this.drawDayBody(path, day);
		});

		const id = head.createDiv({ cls: "pnr-day-id" });
		const { title, sub } = streamTitle(n, this.settings, today);
		const link = id.createEl("a", { cls: "pnr-day-date", text: title, attr: { href: "#", "data-act": "open", "aria-label": `Open ${n.title}` } });
		link.addEventListener("click", (evt) => {
			evt.preventDefault();
			this.openPath(path, true);
		});
		link.addEventListener("mouseover", (event) => this.app.workspace.trigger("hover-link", {
			event, source: VIEW_TYPE, hoverParent: this, targetEl: link, linktext: path, sourcePath: path,
		}));
		const meta = id.createDiv({ cls: "pnr-day-meta" });
		if (sub) meta.createSpan({ text: sub });
		meta.createSpan({ text: longAge(n, today) });
		if (day.reviewed) {
			meta.createSpan({ cls: "pnr-day-done", text: n.open > 0 ? `Reviewed, ${n.open} left open` : "Reviewed" });
		} else if (n.open === 0) meta.createSpan({ cls: "pnr-day-done", text: "Nothing left open" });
		else meta.createSpan({ text: `${n.open} open` });

		const garden = scrap ? this.gardenFor(scrap) : null;
		if (garden) this.renderGarden(head, garden, false);
		const maskVar = cssVarName(this.settings.emblemMaskVar);
		if (!scrap && this.settings.showEmblem && maskVar && extra.length > 0) {
			const slot = head.createDiv({ cls: "pnr-day-crest has-emblem" });
			const emblem = slot.createDiv({ cls: "pnr-emblem", attr: { "aria-hidden": "true", "data-mask-var": maskVar } });
			emblem.style.setProperty("--pnr-emblem-mask", `var(${maskVar})`);
			const colorVar = cssVarName(this.settings.emblemColorVar);
			if (colorVar) emblem.style.setProperty("--pnr-emblem-color", `var(${colorVar}, var(--text-accent))`);
			this.checkEmblem(slot);
		}

		if (scrap || this.settings.kinds[n.kind].canMarkReviewed) this.drawDayButton(path, day);
		if (focused) {
			(head.querySelector<HTMLElement>(`[data-act="${focused}"]`) ?? this.contentEl).focus({ preventScroll: true });
		}
	}

	private drawDayButton(path: string, day: Day) {
		const { entry: n } = day;
		if (day.reviewed) {
			const back = day.headEl.createEl("button", {
				cls: "pnr-day-unmark clickable-icon", attr: { "data-act": "unmark", "aria-label": "Mark unreviewed" },
			});
			setIcon(back, "rotate-ccw");
			back.addEventListener("click", () => {
				this.currentPath = path;
				this.keptDays.add(path);
				void this.markUnreviewed();
			});
			return;
		}
		const mark = day.headEl.createEl("button", { cls: "pnr-btn pnr-mark pnr-day-mark", attr: { "data-act": "mark" } });
		const faces = mark.createSpan({ cls: "pnr-mark-faces" });
		const face = (icon: string, text: string, shown: boolean) => {
			const f = faces.createSpan({ cls: "pnr-mark-face" + (shown ? "" : " is-hidden") });
			if (!shown) f.setAttr("aria-hidden", "true");
			setIcon(f.createSpan(), icon);
			return f.createSpan({ cls: "pnr-mark-text", text });
		};
		face("check", "Mark reviewed", !day.armed);
		const confirm = face("check-check", "Confirm", day.armed);
		if (n.open > 0) confirm.createSpan({ cls: "pnr-mark-count", text: ` (${n.open} open)` });
		if (day.armed && this.armed) {
			mark.addClass("is-armed");
			this.addTimer(mark, CONFIRM_MS, this.armed.until - Date.now());
			mark.setAttr("aria-label", "Click again to mark reviewed. Esc cancels.");
		} else mark.setAttr("aria-label", `Mark ${n.title} reviewed`);
		mark.addEventListener("click", () => {
			this.setCurrentDay(path);
			void this.markReviewed(false);
		});
	}

	/** Draw a note's items, if it's near the screen and they aren't drawn already. */
	private async drawDayBody(path: string, day: Day) {
		if (!day.stale || !day.near || this.dayFolded(path, day)) return;
		const file = this.fileAt(path);
		if (!file) return;
		day.stale = false;
		const token = ++day.token;
		const raw = await this.app.vault.cachedRead(file);
		if (token !== day.token) return;
		const scrap = day.entry.note ? null : day.entry.scraps[0];
		const folder = scrap ? this.extraFolder(scrap.folderId) : undefined;
		const analysis = analyzeNote(raw, file.basename, this.settings, folder?.defaultType || undefined, folder?.titleFrom === "heading");
		const whole = !!scrap && this.settings.streamFolderItems === "note";
		// Type filters pick the items here, as well as the notes.
		const states = [...this.typeFilter.values()];
		const only = states.includes("include");
		const list = whole ? { text: analysis.renderText.trim(), items: analysis.renderedItems } : listOf(analysis, this.settings, {
			openOnly: !!scrap || this.settings.streamItems === "open",
			showType: (id) => (only ? this.typeFilter.get(id) === "include" : this.typeFilter.get(id) !== "exclude"),
			keep: (it) => this.ticked.some((t) => t.path === path && it.text.startsWith(t.text)),
		});
		const sec: Section = {
			file, analysis: { ...analysis, renderText: list.text, renderedItems: list.items }, itemEls: [], matched: false, counted: true,
		};
		const component = new Component();
		component.load();
		const el = createDiv({ cls: "pnr-note markdown-rendered markdown-preview-view" });
		if (list.text) await MarkdownRenderer.render(this.app, list.text, el, file.path, component);
		if (token !== day.token) {
			component.unload();
			return;
		}
		this.keepPlace(() => {
			if (day.component) this.removeChild(day.component);
			day.component = component;
			this.addChild(component);
			day.bodyEl.empty();
			day.bodyEl.style.minHeight = "";
			day.bodyEl.toggleClass("is-empty", !list.text);
			if (list.text) day.bodyEl.appendChild(el);
			this.decorate(el, sec, day.bodyEl);
		});
		day.height = day.el.offsetHeight;
	}

	/** The note at the top of the screen. */
	private dayAtTop(): string | null {
		const top = this.mainEl.getBoundingClientRect().top + 8;
		let last: string | null = null;
		for (const el of Array.from(this.streamEl?.children ?? [])) {
			last = (el as HTMLElement).dataset.path ?? null;
			if (el.getBoundingClientRect().bottom > top) break;
		}
		return last;
	}

	/** Change the list without moving what's on screen (WebKit doesn't anchor scrolling itself). */
	private keepPlace(change: () => void) {
		const main = this.mainEl;
		if (main.scrollTop <= 4 || !this.streamEl) {
			change();
			return;
		}
		const at = this.dayAtTop();
		const els = Array.from(this.streamEl.children) as HTMLElement[];
		const tops = els.slice(Math.max(0, els.findIndex((el) => el.dataset.path === at)))
			.map((el) => [el, el.getBoundingClientRect().top] as const);
		change();
		const still = tops.find(([el]) => el.isConnected);
		if (!still) return;
		// Scrolling rounds to whole pixels: carry what's left over, or many small changes drift.
		const moved = still[0].getBoundingClientRect().top - still[1] + this.scrollRest;
		const from = main.scrollTop;
		if (Math.abs(moved) >= 1) main.scrollTop += moved;
		const rest = moved - (main.scrollTop - from);
		this.scrollRest = Math.abs(rest) < 2 ? rest : 0;
	}

	private scrollToDay(path: string) {
		const el = this.days.get(path)?.el;
		if (!el) return;
		this.setCurrentDay(path);
		this.scrollRest = 0;
		this.mainEl.scrollTop += el.getBoundingClientRect().top - this.mainEl.getBoundingClientRect().top;
	}

	/** The queue's highlighted row follows the list as it scrolls. */
	private followScroll() {
		if (this.continuous && this.streamEl) this.setCurrentDay(this.dayAtTop());
	}

	private setCurrentDay(path: string | null) {
		if (path === this.currentPath) return;
		this.currentPath = path;
		this.queueEl.querySelectorAll<HTMLElement>(".pnr-row").forEach((r) => r.toggleClass("is-current", r.dataset.path === path));
		this.revealCurrentRow();
	}

	// ---------------------------------------------------------------- decorating the rendered note

	private decorate(noteEl: HTMLElement, sec: Section, sheet: HTMLElement) {
		const { analysis: a, file } = sec;
		const outsideEmbeds = (el: Element) => !el.parentElement?.closest(".internal-embed, .markdown-embed");
		const lis = Array.from(noteEl.querySelectorAll<HTMLElement>("li.task-list-item")).filter(outsideEmbeds);
		sec.itemEls = lis;
		sec.matched = lis.length === a.renderedItems.length;
		if (!sec.matched) {
			console.warn(
				`Periodic Note Review: ${file.path}: ${lis.length} rendered checkboxes, ${a.renderedItems.length} parsed. ` +
				"Highlighting and checking off are turned off for this note.",
			);
			(sheet.querySelector(".pnr-summary") ?? noteEl).createDiv({
				cls: "pnr-summary-warn",
				text: `Couldn't match the checkboxes in "${file.basename}" to the note. Open the note to change them.`,
			});
		} else {
			a.renderedItems.forEach((item, i) => this.decorateItem(lis[i], item, sec.counted));
		}

		// Label section headings with their item type
		const level = this.settings.sectionLevel;
		for (const h of Array.from(noteEl.querySelectorAll<HTMLElement>(`h${level}`)).filter(outsideEmbeds)) {
			const id = typeForHeading(h.textContent ?? "", this.settings);
			if (id === OTHER_ID) continue;
			h.addClass("pnr-section");
			h.style.setProperty("--pnr-color", this.colorFor(id));
			h.createSpan({ cls: "pnr-section-label", text: this.labelFor(id) });
		}

		// Clicks: checkboxes (captured before any other handler) and internal links
		noteEl.addEventListener("click", (evt) => this.onNoteClick(evt, sec), { capture: true });
		noteEl.addEventListener("mouseover", (evt) => {
			const link = (evt.target as HTMLElement).closest<HTMLAnchorElement>("a.internal-link");
			if (!link) return;
			this.app.workspace.trigger("hover-link", {
				event: evt, source: VIEW_TYPE, hoverParent: this, targetEl: link,
				linktext: link.getAttr("data-href") ?? link.getAttr("href") ?? "", sourcePath: file.path,
			});
		});
	}

	private decorateItem(li: HTMLElement, item: Item, sectionCounted: boolean) {
		const counted = sectionCounted && !(item.typeId === OTHER_ID && this.settings.other.hidden);
		li.addClass("pnr-item", `pnr-${item.state}`);
		li.dataset.pnrType = item.typeId;
		li.style.setProperty("--pnr-color", this.colorFor(item.typeId));
		if (item.isTask) li.addClass("pnr-task");
		if (!this.settings.allowCheckingItems) li.addClass("pnr-readonly");
		if (item.state !== "open" || !counted) return;
		li.addClass("pnr-highlight");

		// Wrap the item's own line (everything before a nested list) so the highlight
		// covers just that line, not its children.
		const line = createDiv({ cls: "pnr-line" });
		const first = Array.from(li.childNodes).find(
			(n) => n instanceof HTMLElement && (n.tagName === "UL" || n.tagName === "OL"),
		);
		while (li.firstChild && li.firstChild !== first) line.appendChild(li.firstChild);
		li.insertBefore(line, first ?? null);

		const t = this.settings.itemTypes.find((x) => x.id === item.typeId);
		if (t && Object.keys(t.domainLabels).length > 0) {
			const domain = firstLinkDomain(item.text);
			if (domain) {
				const label = domainLabel(domain, t.domainLabels) ?? domain;
				line.createSpan({ cls: "pnr-domain", text: label });
			}
		}
	}

	private onNoteClick(evt: MouseEvent, sec: Section) {
		const file = sec.file;
		const target = evt.target as HTMLElement;
		const checkbox = target.closest<HTMLInputElement>("input.task-list-item-checkbox, input[type=checkbox]");
		if (checkbox) {
			evt.preventDefault();
			evt.stopPropagation();
			evt.stopImmediatePropagation();
			const li = checkbox.closest<HTMLElement>("li.task-list-item");
			const idx = li ? sec.itemEls.indexOf(li) : -1;
			if (!this.settings.allowCheckingItems) return;
			if (!sec.matched || idx === -1) {
				new Notice("Open the note to change this item.");
				return;
			}
			void this.toggleItem(file, sec.analysis.renderedItems[idx], li!);
			return;
		}
		const link = target.closest<HTMLAnchorElement>("a.internal-link");
		if (link) {
			evt.preventDefault();
			evt.stopPropagation();
			const href = link.getAttr("data-href") ?? link.getAttr("href") ?? "";
			void this.app.workspace.openLinkText(href, file.path, Keymap.isModEvent(evt));
			return;
		}
		const tag = target.closest<HTMLAnchorElement>("a.tag");
		if (tag) evt.preventDefault();
	}

	/** Check or uncheck one item in the file, after making sure its line hasn't changed. */
	private async toggleItem(file: TFile, item: Item, li: HTMLElement) {
		const api = item.isTask && this.settings.useTasksPlugin ? tasksApi(this.app) : null;
		const newMark = item.state === "open" ? "x" : " ";
		if (this.continuous && newMark !== " ") {
			// Leave it where it is, checked, rather than have it vanish under the pointer.
			this.ticked.push({ path: file.path, text: item.text });
			this.keptDays.add(file.path);
		}
		const result = await toggleLine(this.app, file, item.line, item.raw, newMark, api);
		if (result === "failed") return;
		if (result === "stale") {
			new Notice("The note changed since this page was drawn. It's been refreshed.");
			void this.renderNote(true);
			return;
		}
		// Show the change straight away; the metadata update redraws the page after.
		const cb = li.querySelector<HTMLInputElement>("input[type=checkbox]");
		if (cb) cb.checked = newMark !== " ";
		li.toggleClass("is-checked", newMark !== " ");
		li.setAttr("data-task", newMark);
	}

	private scrollToFirst(typeId: string) {
		let li: HTMLElement | undefined;
		for (const sec of this.sections) {
			if (!sec.counted || !sec.matched) continue;
			const i = sec.analysis.renderedItems.findIndex((it) => it.typeId === typeId && it.state === "open");
			li = sec.itemEls[i];
			if (li) break;
		}
		if (!li) return;
		// Scroll only the page's own scroller, vertically.
		const main = this.mainEl;
		const y = li.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
		main.scrollTo({ top: Math.max(0, y - main.clientHeight / 3), behavior: this.reducedMotion() ? "auto" : "smooth" });
		li.removeClass("pnr-flash");
		void li.offsetWidth;
		li.addClass("pnr-flash");
	}

	private reducedMotion(): boolean {
		return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
	}

	// ---------------------------------------------------------------- review actions

	/**
	 * The notes on a page whose review state the bottom button changes. Marking reviewed:
	 * every note on it still to review that may be marked from here; but when scraps have
	 * their own buttons, only the daily note while it's still to review. Marking
	 * unreviewed: the periodic note, or the scraps when the page has no periodic note.
	 */
	private reviewTargets(e: QueueEntry, reviewing: boolean): ReviewTarget[] {
		const n = e.note;
		const noteTarget: ReviewTarget[] = n && this.settings.kinds[n.kind].canMarkReviewed
			&& (reviewing ? n.needsReview : !n.needsReview)
			? [{
				path: n.path, field: statusFieldFor(n.kind, this.settings), open: n.open,
				reviewed: reviewedValueFor(n.kind, this.settings), unreviewed: unreviewedValueFor(n.kind, this.settings),
			}]
			: [];
		if (!reviewing && n) return noteTarget;
		const scrapTargets: ReviewTarget[] = [];
		for (const x of e.scraps) {
			if (reviewing ? !x.needsReview : x.needsReview) continue;
			const f = this.extraFolder(x.folderId);
			if (!f) continue;
			scrapTargets.push({
				path: x.path, field: extraStatusField(f, this.settings), open: x.open,
				reviewed: "true", unreviewed: this.settings.unreviewedValue,
			});
		}
		if (this.separateScraps(e) && noteTarget.length > 0) return noteTarget;
		return [...noteTarget, ...scrapTargets];
	}

	/** Whether this page's scraps have their own Mark reviewed buttons. */
	private separateScraps(e: QueueEntry): boolean {
		return this.settings.scrapReview === "separate" && this.settings.extraLayout === "below" && !!e.note && e.scraps.length > 0;
	}

	/** A scrap's own button (scraps reviewed separately): mark it reviewed, or back. */
	private async markScrap(x: ExtraEntry) {
		const e = this.current();
		const f = this.extraFolder(x.folderId);
		const file = this.fileAt(x.path);
		if (!e || !f || !file || this.busy) return;
		const field = extraStatusField(f, this.settings);
		const reviewing = x.needsReview;
		this.disarm(false);
		this.busy = true;
		try {
			const index = this.visible().findIndex((v) => v.path === e.path);
			let before = "";
			let after = "";
			await this.app.vault.process(file, (raw) => {
				before = raw;
				after = withFrontmatterValue(raw, field, reviewing ? "true" : this.settings.unreviewedValue);
				return after;
			});
			if (reviewing) {
				this.clearUndo(false);
				const timer = window.setTimeout(() => this.clearUndo(), UNDO_MS);
				this.undo = {
					page: e.path, label: x.name, until: Date.now() + UNDO_MS, timer,
					writes: [{ path: x.path, field, back: this.settings.unreviewedValue, before, after }],
				};
			}
			this.store.setNeedsReview(x.path, !reviewing);
			// The last thing on the page to review: move on, as the bottom button would.
			if (!this.store.pages.get(e.path)?.needsReview && !this.settings.showReviewed) this.goToNextAfter(e, Math.max(0, index));
		} catch (err) {
			console.error("Periodic Note Review: couldn't change the scrap's review state", err);
			new Notice("Couldn't change that note. See the console for details.");
		} finally {
			this.busy = false;
			this.renderActions();
		}
	}

	/**
	 * First call arms the button; a second call within CONFIRM_MS marks the page reviewed.
	 * In the continuous view, `advance` then scrolls on to the next note to review.
	 */
	async markReviewed(advance = true) {
		const e = this.current();
		if (!e || this.busy) return;
		if (!e.needsReview) return;
		const targets = this.reviewTargets(e, true);
		if (targets.length === 0) {
			new Notice(`${e.kind[0].toUpperCase()}${e.kind.slice(1)} notes can't be marked reviewed from here (see settings).`);
			return;
		}
		if (this.armed?.path !== e.path) {
			this.arm(e.path);
			return;
		}
		this.disarm(false);
		this.busy = true;
		const writes: ReviewWrite[] = [];
		try {
			const vis = this.visible();
			const index = vis.findIndex((x) => x.path === e.path);
			for (const t of targets) {
				const file = this.fileAt(t.path);
				if (!file) continue;
				let before = "";
				let after = "";
				await this.app.vault.process(file, (raw) => {
					before = raw;
					after = withFrontmatterValue(raw, t.field, t.reviewed);
					return after;
				});
				writes.push({ path: t.path, field: t.field, back: t.unreviewed, before, after });
			}
			this.clearUndo(false);
			const timer = window.setTimeout(() => this.clearUndo(), UNDO_MS);
			const label = this.isScrapPage(e) ? this.scrapName(e.scraps[0]) : mastheadFor(e, this.settings).headline;
			this.undo = { page: e.path, label, writes, until: Date.now() + UNDO_MS, timer };
			if (this.continuous) this.keptDays.add(e.path);
			for (const w of writes) this.store.setNeedsReview(w.path, false);
			if (this.continuous) {
				if (advance) {
					const vis = this.visible();
					const next = vis.slice(vis.findIndex((x) => x.path === e.path) + 1).find((x) => x.needsReview);
					if (next) this.scrollToDay(next.path);
				}
				return;
			}
			// Scraps still to review on this page: stay, with the reviewed note out of the way.
			if (this.store.pages.get(e.path)?.needsReview) this.goTo(e.path);
			else if (this.settings.showReviewed) this.goToNextAfter(e, index + 1);
			else this.goToNextAfter(e, Math.max(0, index));
		} catch (err) {
			console.error("Periodic Note Review: couldn't mark the note reviewed", err);
			new Notice("Couldn't mark the note reviewed. See the console for details.");
			// Keep what was written undoable.
			if (writes.length > 0) {
				for (const w of writes) this.store.setNeedsReview(w.path, false);
				this.clearUndo(false);
				const timer = window.setTimeout(() => this.clearUndo(), UNDO_MS);
				this.undo = { page: e.path, label: e.title, writes, until: Date.now() + UNDO_MS, timer };
			}
		} finally {
			this.busy = false;
			this.renderActions();
		}
	}

	async markUnreviewed() {
		const e = this.current();
		if (!e || e.needsReview) return;
		for (const t of this.reviewTargets(e, false)) {
			const file = this.fileAt(t.path);
			if (!file) continue;
			await this.app.vault.process(file, (raw) => withFrontmatterValue(raw, t.field, t.unreviewed));
			this.store.setNeedsReview(t.path, true);
		}
	}

	// ---------------------------------------------------------------- input

	private registerKeys(scope: Scope) {
		// Keys belong to the view unless a field has focus. Enter and Space also go to a
		// focused button or queue row, which handle them themselves.
		const free = (key: string) => {
			const a = document.activeElement;
			if (!a || !this.contentEl.contains(a)) return true;
			if (a.matches("input, select, textarea, [contenteditable]")) return false;
			if ((key === "Enter" || key === " ") && a.matches("button, a, [role=button]")) return false;
			return true;
		};
		const bind = (key: string, fn: (evt: KeyboardEvent) => void, mods: ("Shift")[] = []) => {
			scope.register(mods, key, (evt) => {
				if (!free(key)) return true;
				fn(evt);
				return false;
			});
		};
		bind("ArrowLeft", () => this.step(-1));
		bind("k", () => this.step(-1));
		bind("ArrowRight", () => this.step(1));
		bind("j", () => this.step(1));
		bind("ArrowUp", () => this.mainEl.scrollBy({ top: -60 }));
		bind("ArrowDown", () => this.mainEl.scrollBy({ top: 60 }));
		bind(" ", () => this.mainEl.scrollBy({ top: this.mainEl.clientHeight * 0.85 }));
		bind(" ", () => this.mainEl.scrollBy({ top: -this.mainEl.clientHeight * 0.85 }), ["Shift"]);
		bind("Enter", (evt) => {
			if (!evt.repeat) void this.markReviewed();
		});
		bind("o", () => this.openInEditor(true));
		bind("Escape", () => {
			this.disarm();
			this.setQueueOpen(false);
			if (this.filtersOpen) {
				this.filtersOpen = false;
				this.renderTop();
			}
		});
		bind("u", () => void this.undoLast());
	}

	/** Mostly-horizontal swipes on the page go to the previous / next note. */
	private registerSwipe(el: HTMLElement) {
		let x0 = 0;
		let y0 = 0;
		let t0 = 0;
		let tracking = false;
		let horizontal: boolean | null = null;
		this.registerDomEvent(el, "touchstart", (evt: TouchEvent) => {
			if (evt.touches.length !== 1) {
				tracking = false;
				return;
			}
			const target = evt.target as HTMLElement;
			if (this.continuous) {
				tracking = false;
				return;
			}
			// Leave sideways scrolling of wide code blocks and tables alone.
			if (target.closest("pre, table, .pnr-chips, input, select")) {
				tracking = false;
				return;
			}
			const t = evt.touches[0];
			x0 = t.clientX;
			y0 = t.clientY;
			t0 = Date.now();
			tracking = true;
			horizontal = null;
		}, { passive: true });
		this.registerDomEvent(el, "touchmove", (evt: TouchEvent) => {
			if (!tracking) return;
			const t = evt.touches[0];
			const dx = t.clientX - x0;
			const dy = t.clientY - y0;
			if (horizontal === null && (Math.abs(dx) > 12 || Math.abs(dy) > 12)) {
				horizontal = Math.abs(dx) > Math.abs(dy) * 1.5;
				if (!horizontal) tracking = false;
			}
			// Keep Obsidian from treating our swipe as a sidebar swipe.
			if (horizontal) evt.stopPropagation();
		}, { passive: true });
		this.registerDomEvent(el, "touchend", (evt: TouchEvent) => {
			if (!tracking || !horizontal) return;
			tracking = false;
			const t = evt.changedTouches[0];
			const dx = t.clientX - x0;
			const dy = t.clientY - y0;
			if (Date.now() - t0 > 800 || Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
			evt.stopPropagation();
			this.step(dx < 0 ? 1 : -1);
		});
	}
}
