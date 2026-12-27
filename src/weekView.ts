import {
	Component, debounce, ItemView, Keymap, MarkdownRenderer, Menu, moment, normalizePath, Notice, setIcon, TFile,
	ViewStateResult, WorkspaceLeaf, Platform,
} from "obsidian";
import { addToDay, addToSection, formatItem, ItemKind } from "./core/add";
import { createNote, CreateKind, noteConfig, notePath } from "./core/create";
import { parseBanner, resolveRelative } from "./core/banner";
import { parseTitle, periodFor } from "./core/periods";
import { rangeLabel, weekHeading, weekNumber } from "./core/queue";
import { DayButton, Settings, WEEK_DIVIDERS, WEEK_LAYOUTS, WEEK_SIDES } from "./core/settings";
import { coveredBottom } from "./bottomBar";
import { columnTemplate, GridSizes, mirrorPages, moveColumn, moveRow, rowTemplate } from "./core/sizes";
import { tasksApi, toggleLine } from "./core/toggle";
import { connectionList, displayMarkdown, parseWeekNote, property, WeekLine, WeekNote } from "./core/week";
import type PeriodicNoteReviewPlugin from "./main";

export const WEEK_VIEW_TYPE = "periodic-note-review-week";

type Moment = import("moment").Moment;

/** Daily Journal Atlas, which opens (or offers to create) the entry for any day. */
interface JournalPlugin {
	openJournal?: (date: string, options: { pane?: unknown; confirm?: boolean }) => unknown;
	settings?: { journalConfirmCreate?: boolean };
}
interface Internal {
	plugins?: { plugins?: Record<string, unknown> };
	commands?: { executeCommandById: (id: string) => boolean };
}

/** "Meeting {YYYY-MM-DD}" for a given day. */
const withDate = (pattern: string, date: Moment) => pattern.replace(/\{([^}]+)\}/g, (_, format: string) => date.format(format));

const ISO = "YYYY-MM-DD";
const GOALS = "goals";
const KINDS: { id: ItemKind; label: string }[] = [
	{ id: "checkbox", label: "Checkbox" }, { id: "bullet", label: "Note" },
];

/** The first day of the week a weekly note's title names, or null if it isn't one. */
export function weekStartOf(title: string, s: Settings): string | null {
	const { titleFormat } = s.kinds.weekly;
	const date = parseTitle(title, titleFormat, s.titlePrefixMatch);
	return date ? periodFor("weekly", date, titleFormat).start : null;
}

/** The first day of this week, whatever the title format can or can't read back. */
export function currentWeek(s: Settings): string {
	return periodFor("weekly", moment(), s.kinds.weekly.titleFormat).start;
}

export class WeekView extends ItemView {
	private week = "";
	private component: Component | null = null;
	/** Paths whose changes redraw the view. */
	private watched = new Set<string>();
	/** Note names that would matter if they were created. */
	private awaited = new Set<string>();
	/** Boxes folded or unfolded by hand on a narrow screen, against how they start. */
	private flipped = new Set<string>();
	private token = 0;
	/** The add box that's open: which box, what's typed so far. Survives redraws. */
	private composing: { key: string; kind: ItemKind; text: string } | null = null;
	private saving = false;
	private creating = false;
	/** The missing daily note whose button has been pressed once. */
	private confirming = "";
	/** "+ Add" was just pressed: the next drawing puts the cursor in its field. */
	private focusInput = false;
	private scrollToToday = true;
	private drawnDay = "";
	private boxSizes: ResizeObserver | null = null;
	private dragging = false;
	private redrawSoon = debounce(() => void this.draw(), 250, true);

	constructor(leaf: WorkspaceLeaf, private plugin: PeriodicNoteReviewPlugin) {
		super(leaf);
	}

	getViewType() { return WEEK_VIEW_TYPE; }
	getDisplayText() { return "Week view"; }
	getIcon() { return "calendar-days"; }
	private get settings() { return this.plugin.settings; }

	getState(): Record<string, unknown> {
		return { week: this.week };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const week = (state as { week?: unknown } | null)?.week;
		if (typeof week === "string" && week) this.week = week;
		await super.setState(state, result);
		this.scrollToToday = true;
		await this.draw();
	}

	async onOpen() {
		const root = this.contentEl;
		root.addClass("pnr-week");
		const ro = new ResizeObserver(() => this.updateColumns());
		ro.observe(root);
		this.register(() => ro.disconnect());
		this.boxSizes = new ResizeObserver(() => this.placeResizers());
		this.register(() => this.boxSizes?.disconnect());

		const touched = (path: string, name: string) => {
			if (this.watched.has(path) || this.awaited.has(name)) this.redrawSoon();
		};
		this.registerEvent(this.app.metadataCache.on("changed", (f) => touched(f.path, f.basename)));
		this.registerEvent(this.app.vault.on("delete", (f) => touched(f.path, "")));
		this.registerEvent(this.app.vault.on("rename", (f, old) => touched(old, f instanceof TFile ? f.basename : "")));
		this.registerInterval(window.setInterval(() => {
			if (this.drawnDay && this.drawnDay !== moment().format(ISO)) void this.draw();
		}, 60_000));
		this.registerSwipe(root);
		await this.draw();
	}

	async onClose() {
		// A drawing still under way must not finish into a closed view.
		this.token++;
		this.redrawSoon.cancel();
		this.component?.unload();
		this.component = null;
	}

	/** Redraw after a settings change. */
	refresh() {
		this.redrawSoon();
	}

	step(weeks: number) {
		this.week = moment(this.week, ISO).add(weeks, "weeks").format(ISO);
		this.flipped.clear();
		this.composing = null;
		this.confirming = "";
		this.scrollToToday = true;
		this.app.workspace.requestSaveLayout();
		void this.draw();
	}

	private updateColumns() {
		const w = this.contentEl.clientWidth;
		if (!w) return;
		this.contentEl.toggleClass("cols-4", w >= 900);
		this.contentEl.toggleClass("cols-2", w >= 560 && w < 900);
		this.contentEl.toggleClass("cols-1", w < 560);
		this.contentEl.toggleClass("cols-tight", w < 360);
		// Two facing pages need the width for both; with less, the days and notes stack as rows.
		const { layout, notesSide } = this.settings.week;
		const shown = layout === "pages" && w < 900 ? "rows" : layout;
		for (const id of Object.keys(WEEK_LAYOUTS)) this.contentEl.toggleClass(`layout-${id}`, shown === id);
		this.contentEl.toggleClass("notes-left", notesSide === "left");
		this.clearBottomBar();
		this.applySizes();
		this.fitCalendar();
		this.placeResizers();
	}

	/**
	 * Obsidian's bars float over the bottom of the tab. On phones the page ends above the bar.
	 * The desktop's is slim, so boxes run on to the edge beside it and only their buttons move up.
	 */
	private clearBottomBar() {
		const root = this.contentEl;
		if (root.ownerDocument.body.hasClass("is-phone")) {
			const covered = coveredBottom(root, ".mobile-navbar");
			// It goes away for the keyboard and returns after: keep its space meanwhile.
			if (covered !== null) root.style.setProperty("--pnr-week-bottom", covered ? `${covered + 8}px` : "0px");
		} else root.style.setProperty("--pnr-week-status-bar", `${coveredBottom(root, ".status-bar") ?? 0}px`);
	}

	/** Try a layout without going to settings. */
	private layoutMenu(evt: MouseEvent) {
		const w = this.settings.week;
		const menu = new Menu();
		const add = <K extends "layout" | "dividers">(key: K, options: Record<(typeof w)[K], string>) => {
			for (const [id, title] of Object.entries(options) as [(typeof w)[K], string][]) {
				menu.addItem((i) => i.setTitle(title).setChecked(w[key] === id).onClick(async () => {
					w[key] = id;
					await this.plugin.saveSettings(false);
				}));
			}
		};
		add("layout", WEEK_LAYOUTS);
		menu.addSeparator();
		add("dividers", WEEK_DIVIDERS);
		if (w.layout === "pages") {
			menu.addSeparator();
			for (const [id, title] of Object.entries(WEEK_SIDES) as [keyof typeof WEEK_SIDES, string][]) {
				menu.addItem((i) => i.setTitle(title).setChecked(w.notesSide === id).onClick(() => void this.setNotesSide(id)));
			}
		}
		if (w.sizes[this.sizeKey()]) {
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("Reset sizes").onClick(() => void this.saveSizes(null)));
		}
		menu.showAtMouseEvent(evt);
	}

	private async setNotesSide(side: keyof typeof WEEK_SIDES): Promise<void> {
		const w = this.settings.week;
		if (w.notesSide === side) return;
		w.notesSide = side;
		w.sizes = mirrorPages(w.sizes);
		await this.plugin.saveSettings(false);
	}

	/** Sizes are kept apart for each layout and column count. */
	private sizeKey(): string {
		const shown = Object.keys(WEEK_LAYOUTS).find((id) => this.contentEl.hasClass(`layout-${id}`));
		return `${shown}-${this.contentEl.hasClass("cols-4") ? 4 : 2}`;
	}

	private tracks(grid: HTMLElement, axis: "cols" | "rows"): number[] {
		const style = getComputedStyle(grid);
		return (axis === "cols" ? style.gridTemplateColumns : style.gridTemplateRows).split(" ").map(parseFloat);
	}

	/** Put hand-set sizes back on the grid. One column (phones) always sizes itself. */
	private applySizes() {
		const grid = this.contentEl.querySelector<HTMLElement>(".pnr-week-grid");
		if (!grid || this.dragging) return;
		grid.style.gridTemplateColumns = "";
		grid.style.gridTemplateRows = "";
		grid.removeClass("has-rows");
		if (this.contentEl.hasClass("cols-1")) return;
		const saved = this.settings.week.sizes[this.sizeKey()];
		// A count that no longer matches (another layout shape) is left alone.
		if (saved?.cols && saved.cols.length === this.tracks(grid, "cols").length) {
			grid.style.gridTemplateColumns = columnTemplate(saved.cols);
		}
		if (saved?.rows && saved.rows.length === this.tracks(grid, "rows").length) {
			grid.addClass("has-rows");
			grid.style.gridTemplateRows = rowTemplate(saved.rows);
		}
		this.contentEl.querySelector(".pnr-week-reset")?.toggleClass("is-spare", !grid.hasClass("has-rows"));
	}

	private async saveSizes(sizes: GridSizes | null): Promise<void> {
		const w = this.settings.week;
		const all = { ...w.sizes };
		if (sizes) all[this.sizeKey()] = sizes;
		else delete all[this.sizeKey()];
		w.sizes = all;
		this.applySizes();
		this.fitCalendar();
		this.placeResizers();
		await this.plugin.saveSettings(false);
	}

	/** Back to the layout's own heights or widths, leaving the other as it is. */
	private async resetSizes(axis: "cols" | "rows"): Promise<void> {
		const saved = { ...this.settings.week.sizes[this.sizeKey()] };
		delete saved[axis];
		await this.saveSizes(saved.cols || saved.rows ? saved : null);
	}

	/** A drag strip along each edge a box shares with its neighbour. */
	private placeResizers() {
		const grid = this.contentEl.querySelector<HTMLElement>(".pnr-week-grid");
		if (!grid || this.dragging) return;
		grid.querySelectorAll(".pnr-week-resizer").forEach((r) => r.remove());
		if (this.contentEl.hasClass("cols-1")) return;
		const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
		const ends = (axis: "cols" | "rows") => {
			let at = -gap;
			return this.tracks(grid, axis).map((size) => (at += gap + size));
		};
		const cols = ends("cols");
		const rows = ends("rows");
		const line = (ends: number[], edge: number) => ends.findIndex((e) => Math.abs(e - edge) < 2);
		for (const box of Array.from(grid.querySelectorAll<HTMLElement>(":scope > .pnr-week-box"))) {
			const col = line(cols, box.offsetLeft + box.offsetWidth);
			const row = line(rows, box.offsetTop + box.offsetHeight);
			if (col >= 0 && col < cols.length - 1) {
				this.resizer(grid, "cols", col, cols[col] + gap / 2, box.offsetTop, box.offsetHeight);
			}
			if (row >= 0 && row < rows.length - 1) {
				this.resizer(grid, "rows", row, rows[row] + gap / 2, box.offsetLeft, box.offsetWidth);
			}
		}
	}

	private resizer(grid: HTMLElement, axis: "cols" | "rows", index: number, at: number, from: number, length: number) {
		const across = axis === "cols";
		const el = grid.createDiv({
			cls: `pnr-week-resizer is-${axis}`,
			attr: { "aria-label": "Drag to resize. Double-click to reset." },
		});
		el.style.left = `${across ? at : from}px`;
		el.style.top = `${across ? from : at}px`;
		el.style[across ? "height" : "width"] = `${length}px`;
		el.addEventListener("dblclick", () => {
			void this.resetSizes(axis);
		});
		el.addEventListener("pointerdown", (down) => {
			if (down.button !== 0) return;
			down.preventDefault();
			const start = this.tracks(grid, axis);
			const origin = across ? down.clientX : down.clientY;
			let next: number[] | null = null;
			this.dragging = true;
			el.addClass("is-dragging");
			el.setPointerCapture(down.pointerId);
			const move = (evt: PointerEvent) => {
				const delta = (across ? evt.clientX : evt.clientY) - origin;
				if (!next && Math.abs(delta) < 3) return;
				next = (across ? moveColumn : moveRow)(start, index, delta, across ? 140 : 90);
				if (across) grid.style.gridTemplateColumns = columnTemplate(next);
				else {
					grid.addClass("has-rows");
					grid.style.gridTemplateRows = rowTemplate(next);
				}
				const moved = next[index] - start[index];
				el.style[across ? "left" : "top"] = `${at + moved}px`;
			};
			const up = () => {
				el.removeEventListener("pointermove", move);
				el.removeEventListener("pointerup", up);
				el.removeEventListener("pointercancel", up);
				el.removeClass("is-dragging");
				this.dragging = false;
				// A click without a drag saves nothing, so a double-click can reset.
				if (next) void this.saveSizes({ ...this.settings.week.sizes[this.sizeKey()], [axis]: next });
			};
			el.addEventListener("pointermove", move);
			el.addEventListener("pointerup", up);
			el.addEventListener("pointercancel", up);
		});
	}

	/** A second month only where the week box has room for it. */
	private fitCalendar() {
		const box = this.contentEl.querySelector<HTMLElement>(".pnr-week-goals");
		if (!box?.clientWidth) return;
		const short = !this.contentEl.hasClass("cols-1") && box.clientHeight < 400;
		// Side by side, a second month costs width and no height.
		this.contentEl.toggleClass("cal-one", box.clientWidth < 260);
		this.contentEl.toggleClass("cal-short", short);
	}

	/** The note with this name, wherever Obsidian would take a link to it. */
	private noteNamed(name: string, from = ""): TFile | null {
		return this.app.metadataCache.getFirstLinkpathDest(name, from);
	}

	private weekFile(): TFile | null {
		const s = this.settings;
		const folder = s.folder.trim().replace(/^\/+|\/+$/g, "");
		const title = moment(this.week, ISO).format(s.kinds.weekly.titleFormat);
		const files = this.app.vault.getMarkdownFiles().filter((f) => !folder || f.path.startsWith(folder + "/"));
		const named = files.find((f) => f.basename === title);
		if (named) return named;
		// New weeks go where Periodic Notes puts them, which can be outside the review's folder.
		const made = this.app.vault.getAbstractFileByPath(notePath(title, noteConfig(this.app, "weekly", s.week.weeklyTemplate, s.folder).folder));
		if (made instanceof TFile) return made;
		return files.find((f) => weekStartOf(f.basename, s) === this.week) ?? null;
	}

	private async draw(): Promise<void> {
		if (!this.week) this.week = currentWeek(this.settings);
		const token = ++this.token;
		const s = this.settings;
		const start = moment(this.week, ISO);
		const today = moment().format(ISO);
		const file = this.weekFile();
		const note: WeekNote = file
			? parseWeekNote(await this.app.vault.cachedRead(file), s.week.goalsHeading)
			: { days: new Map(), goals: [] };
		if (token !== this.token) return;

		const component = new Component();
		component.load();
		const watched = new Set<string>(file ? [file.path] : []);
		const awaited = new Set<string>([start.format(s.kinds.weekly.titleFormat)]);
		const top = createDiv({ cls: "pnr-week-top" });
		const grid = createDiv({ cls: "pnr-week-grid" });
		const renders: Promise<void>[] = [];

		// Laid out like a paper planner: the month in one corner, the week and year in the other.
		const h = weekHeading(this.week, s.kinds.weekly.titleFormat);
		const range = rangeLabel(this.week, start.clone().add(6, "days").format(ISO), true);
		const month = top.createDiv({ cls: "pnr-week-month", attr: { "aria-label": range } });
		month.createSpan({ cls: "pnr-week-big", text: h.month });
		month.createSpan({ cls: "pnr-week-long", text: h.name });
		month.createSpan({ cls: "pnr-week-short", text: h.shortName });
		const nav = top.createDiv({ cls: "pnr-week-nav" });
		const button = (icon: string, label: string, run: () => void) => {
			const b = nav.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", run);
			return b;
		};
		// Buttons that come and go are on the left, so the arrows stay put from week to week.
		const thisWeek = currentWeek(s);
		// Only there once rows have been dragged; applySizes shows it.
		button("rotate-ccw", "Reset row heights", () => void this.resetSizes("rows")).addClass("pnr-week-reset", "is-spare");
		if (this.week !== thisWeek) {
			button("locate-fixed", "This week", () => this.step(moment(thisWeek, ISO).diff(start, "weeks")));
		}
		button("chevron-left", "Previous week", () => this.step(-1));
		button("chevron-right", "Next week", () => this.step(1));
		const layout = button("layout-panel-left", "Layout", () => {});
		layout.addEventListener("click", (evt) => this.layoutMenu(evt));
		// Greyed out rather than gone without a note, so nothing beside it moves.
		const open = button("file-text", "Open weekly note", () => file && void this.openNote(file.path, "", false));
		open.addClass("pnr-week-note");
		open.disabled = !file;
		button("calendar-check", "Open daily review", () => void this.plugin.openView());
		const year = top.createDiv({ cls: "pnr-week-year" });
		year.createSpan({ text: `${h.week}-week/` });
		year.createSpan({ cls: "pnr-week-big", text: h.year });

		const weekName = start.format(s.kinds.weekly.titleFormat);
		const missing = file ? null : createDiv({ cls: "pnr-week-missing" });
		if (missing) {
			missing.createSpan({ text: `The weekly note ${weekName} doesn't exist yet.` });
			const b = missing.createEl("button", { cls: "mod-cta", text: "Create weekly note" });
			b.addEventListener("click", () => void this.create("weekly", weekName));
		}

		const goals = grid.createDiv({ cls: "pnr-week-box pnr-week-goals" });
		goals.createDiv({ cls: "pnr-week-head" }).createSpan({ cls: "pnr-week-name", text: `Week ${weekNumber({ start: this.week }, s.kinds.weekly.titleFormat)}` });
		const goalsKey = `${this.week}-goals`;
		goals.addClass("is-foldable");
		this.addFold(goals, goals.querySelector<HTMLElement>(".pnr-week-head")!, goalsKey, note.goals, true);
		const goalsBody = goals.createDiv({ cls: "pnr-week-body markdown-rendered" });
		if (file) renders.push(this.renderLines(goalsBody.createDiv(), note.goals, file, component));
		if (s.week.calendar) this.renderCalendars(goals, start, today);
		if (file) {
			const foot = goals.createDiv({ cls: "pnr-week-foot" });
			this.renderAdd(goals, goalsBody, foot, GOALS, file);
			this.iconButton(foot.createDiv({ cls: "pnr-week-icons" }), "file-text", "Weekly note",
				(evt) => void this.openNote(file.path, "", Keymap.isModEvent(evt)));
		}

		for (let n = 0; n < 7; n++) {
			const date = start.clone().add(n, "days");
			const iso = date.format(ISO);
			const name = date.format(s.kinds.daily.titleFormat);
			const day = note.days.get(name);
			const daily = this.noteNamed(day?.link ?? name, file?.path);
			if (daily) watched.add(daily.path);
			else awaited.add(name);

			const box = grid.createDiv({ cls: "pnr-week-box" });
			box.toggleClass("is-today", iso === today);
			box.toggleClass("is-foldable", iso < today);
			const src = this.bannerSrc(date, daily);
			if (src) {
				const img = box.createEl("img", {
					cls: "pnr-week-banner", attr: { src, alt: "", loading: "lazy", decoding: "async", draggable: "false" },
				});
				img.toggleClass("is-faded", s.week.bannerEdge === "fade");
				const height = Platform.isMobile ? s.week.bannerHeightMobile : s.week.bannerHeight;
				img.style.setProperty("--pnr-week-banner-height", `${height}px`);
				img.addEventListener("error", () => img.remove());
			}
			const head = box.createDiv({ cls: "pnr-week-head" });
			// Only an existing note is a link, so a tap never leaves a blank one behind.
			if (daily) {
				const link = head.createEl("a", { cls: "pnr-week-name", text: date.format("ddd D") });
				link.addEventListener("click", (evt) => {
					evt.preventDefault();
					void this.openNote(daily.path, "", Keymap.isModEvent(evt));
				});
			} else head.createSpan({ cls: "pnr-week-name", text: date.format("ddd D") });
			this.renderChips(head, date.format(s.week.journalTitleFormat), watched, awaited);
			if (iso < today) this.addFold(box, head, iso, day?.lines ?? [], thisWeek === this.week);
			const body = box.createDiv({ cls: "pnr-week-body markdown-rendered" });
			if (file && day) renders.push(this.renderLines(body.createDiv(), day.lines, file, component));
			const foot = box.createDiv({ cls: "pnr-week-foot" });
			if (file) this.renderAdd(box, body, foot, iso, file);
			const icons = foot.createDiv({ cls: "pnr-week-icons" });
			for (const config of s.week.dayButtons) this.dayButton(icons, config, date, name, daily, awaited);
		}

		await Promise.all(renders);
		if (token !== this.token) return component.unload();

		const scroll = this.contentEl.scrollTop;
		// Each box keeps its own place too, so ticking far down a long list doesn't jump.
		const bodies = () => Array.from(this.contentEl.querySelectorAll<HTMLElement>(".pnr-week-body"));
		const places = this.scrollToToday ? [] : bodies().map((b) => b.scrollTop);
		// A redraw while typing (a sync, a tick) keeps the cursor in the add box, and one while
		// typing in another note leaves the cursor there.
		const field = () => this.contentEl.querySelector<HTMLInputElement>(".pnr-week-input");
		const old = field();
		const typing = !!old && old.ownerDocument.activeElement === old;
		const at = typing ? [old.selectionStart, old.selectionEnd] : null;
		this.component?.unload();
		this.component = component;
		this.watched = watched;
		this.awaited = awaited;
		this.drawnDay = today;
		this.contentEl.empty();
		this.contentEl.appendChild(top);
		if (missing) this.contentEl.appendChild(missing);
		this.contentEl.appendChild(grid);
		for (const id of Object.keys(WEEK_DIVIDERS)) this.contentEl.toggleClass(`dividers-${id}`, s.week.dividers === id);
		this.dragging = false;
		this.updateColumns();
		this.boxSizes?.disconnect();
		grid.querySelectorAll(":scope > .pnr-week-box").forEach((b) => this.boxSizes?.observe(b));
		const todayBox = grid.querySelector<HTMLElement>(".pnr-week-box.is-today");
		if (this.scrollToToday && todayBox && this.contentEl.hasClass("cols-1")) {
			this.contentEl.scrollTop += todayBox.getBoundingClientRect().top - this.contentEl.getBoundingClientRect().top - top.offsetHeight - 8;
		} else this.contentEl.scrollTop = this.scrollToToday ? 0 : scroll;
		this.scrollToToday = false;
		bodies().forEach((b, i) => (b.scrollTop = places[i] ?? 0));
		const input = field();
		// What was typed after the new field was made only reached the old one.
		if (input && this.composing) input.value = this.composing.text;
		if (input && (typing || this.focusInput)) {
			input.focus({ preventScroll: true });
			input.parentElement!.scrollIntoView({ block: "nearest" });
			const end = input.value.length;
			input.setSelectionRange(at?.[0] ?? end, at?.[1] ?? end);
		}
		this.focusInput = false;
	}

	private footButton(foot: HTMLElement, text: string, run: (evt: MouseEvent) => void) {
		foot.createEl("button", { cls: "pnr-week-outline", text }).addEventListener("click", run);
	}

	private iconButton(into: HTMLElement, icon: string, label: string, run: (evt: MouseEvent) => void): HTMLElement {
		const b = into.createEl("button", { cls: "clickable-icon pnr-week-icon", attr: { "aria-label": label } });
		setIcon(b, icon);
		b.addEventListener("click", run);
		return b;
	}

	/** One of the buttons at the foot of a day. Faded when its note doesn't exist yet. */
	private dayButton(into: HTMLElement, c: DayButton, date: Moment, name: string, daily: TFile | null, awaited: Set<string>) {
		const s = this.settings;
		const icon = c.icon.trim() || "circle";
		if (c.type === "daily") {
			const label = c.label || "Daily note";
			if (daily) {
				this.iconButton(into, icon, label, (evt) => void this.openNote(daily.path, "", Keymap.isModEvent(evt)));
				return;
			}
			const sure = this.confirming === name;
			const b = this.iconButton(into, sure ? "check" : icon, sure ? `Press again to create ${name}` : `Create ${label.toLowerCase()}`, () => {
				if (sure) return void this.create("daily", name);
				this.confirming = name;
				new Notice(`Press again to create ${name}.`);
				void this.draw();
			});
			b.addClass(sure ? "is-confirming" : "is-missing");
		} else if (c.type === "journal") {
			const title = date.format(s.week.journalTitleFormat);
			const entry = this.noteNamed(title);
			if (!entry) awaited.add(title);
			const b = this.iconButton(into, icon, c.label || "Journal entry", (evt) => {
				const atlas = (this.app as unknown as Internal).plugins?.plugins?.["symbol-atlas"] as JournalPlugin | undefined;
				if (atlas?.openJournal) {
					void atlas.openJournal(date.format(ISO), {
						pane: Keymap.isModEvent(evt), confirm: atlas.settings?.journalConfirmCreate ?? true,
					});
				} else if (entry) void this.openNote(entry.path, "", Keymap.isModEvent(evt));
				else new Notice(`There's no journal entry called ${title} yet.`);
			});
			if (!entry) b.addClass("is-missing");
		} else if (c.type === "note") {
			const target = withDate(c.value, date).trim();
			if (!target) return;
			const found = this.noteNamed(target);
			if (!found) awaited.add(target.split("/").pop()!);
			const b = this.iconButton(into, icon, c.label || target, (evt) => {
				if (found) void this.openNote(found.path, "", Keymap.isModEvent(evt));
				else new Notice(`There's no note called ${target} yet.`);
			});
			if (!found) b.addClass("is-missing");
		} else if (c.value) {
			this.iconButton(into, icon, c.label || c.value, () => {
				if (!(this.app as unknown as Internal).commands?.executeCommandById(c.value)) new Notice("That command isn't available.");
			});
		}
	}

	private async create(kind: CreateKind, name: string): Promise<void> {
		if (this.creating) return;
		this.creating = true;
		const s = this.settings;
		try {
			const override = kind === "weekly" ? s.week.weeklyTemplate : s.week.dailyTemplate;
			const format = s.kinds[kind].titleFormat;
			const date = kind === "weekly" ? moment(this.week, ISO) : parseTitle(name, format, false) ?? moment();
			await createNote(this.app, name, noteConfig(this.app, kind, override, s.folder), date, format);
		} catch (err) {
			console.error("Periodic Note Review: couldn't create the note", err);
			new Notice(`Couldn't create ${name}. ${err instanceof Error ? err.message : ""}`.trim());
		} finally {
			this.creating = false;
			this.confirming = "";
			await this.draw();
		}
	}

	/** "+ Add" at the foot of a box, opening to a text field and the item types. */
	private renderAdd(box: HTMLElement, body: HTMLElement, foot: HTMLElement, key: string, file: TFile) {
		const c = this.composing?.key === key ? this.composing : null;
		if (!c) {
			this.footButton(foot, "+ Add", () => {
				this.composing = { key, kind: this.settings.week.addKind, text: "" };
				this.focusInput = true;
				void this.draw();
			});
			return;
		}
		box.removeClass("is-closed");
		const form = body.createDiv({ cls: "pnr-week-form" });
		const input = form.createEl("input", {
			cls: "pnr-week-input", attr: { type: "text", placeholder: "Add an item", enterkeyhint: "done" },
		});
		input.value = c.text;
		input.addEventListener("input", () => (c.text = input.value));
		input.addEventListener("keydown", (evt) => {
			// Enter while an input method is composing picks a word, not the item.
			if (evt.isComposing) return;
			if (evt.key === "Enter") {
				evt.preventDefault();
				void this.add(file, c);
			} else if (evt.key === "Escape") {
				evt.preventDefault();
				evt.stopPropagation();
				this.composing = null;
				void this.draw();
			}
		});
		const row = form.createDiv({ cls: "pnr-week-actions" });
		const kinds = row.createDiv({ cls: "pnr-week-switch" });
		const actions = row.createDiv({ cls: "pnr-week-icons" });
		// Keep the keyboard up on phones: don't take focus from the field.
		const keepFocus = (b: HTMLElement) => b.addEventListener("pointerdown", (evt) => evt.preventDefault());
		for (const k of KINDS) {
			const b = kinds.createEl("button", { cls: "pnr-week-kind", text: k.label });
			b.toggleClass("mod-cta", c.kind === k.id);
			keepFocus(b);
			b.addEventListener("click", () => {
				c.kind = k.id;
				kinds.querySelectorAll(".pnr-week-kind").forEach((x) => x.removeClass("mod-cta"));
				b.addClass("mod-cta");
			});
		}
		const icon = (name: string, label: string, cls: string, run: () => void) => {
			const b = this.iconButton(actions, name, label, run);
			b.addClass(cls);
			keepFocus(b);
		};
		if (this.settings.useTasksPlugin && tasksApi(this.app)?.editTaskLineModal) {
			icon("list-todo", "Make a task in the Tasks editor", "pnr-week-modal", () => void this.addWithTasks(file, c));
		}
		icon("x", "Cancel", "pnr-week-cancel", () => {
			this.composing = null;
			void this.draw();
		});
		icon("check", "Add", "pnr-week-save", () => void this.add(file, c));
	}

	private async add(file: TFile, c: { key: string; kind: ItemKind; text: string }): Promise<void> {
		if (!c.text.trim() || this.saving) return;
		if (await this.write(file, c.key, this.lineFor(c.key, c.kind, c.text))) {
			// Stay open for the next one.
			c.text = "";
			await this.draw();
		}
	}

	private lineFor(key: string, kind: ItemKind, text: string): string {
		const s = this.settings;
		return formatItem({
			kind, text, taskTag: s.taskTag, created: moment().format(ISO),
			date: key !== GOALS && s.week.addDates ? key : undefined,
		});
	}

	/** Make a task in Tasks' own editor, starting from what's typed and the box's day. */
	private async addWithTasks(file: TFile, c: { key: string; text: string }): Promise<void> {
		const line = await tasksApi(this.app)?.editTaskLineModal?.(this.lineFor(c.key, "task", c.text));
		if (!line?.trim()) return;
		if (await this.write(file, c.key, line.trim())) {
			this.composing = null;
			await this.draw();
		}
	}

	private async write(file: TFile, key: string, line: string): Promise<boolean> {
		const s = this.settings;
		const start = moment(this.week, ISO);
		const names = [0, 1, 2, 3, 4, 5, 6].map((n) => start.clone().add(n, "days").format(s.kinds.daily.titleFormat));
		this.saving = true;
		try {
			await this.app.vault.process(file, (data) => key === GOALS
				? addToSection(data, s.week.goalsHeading, line)
				: addToDay(data, moment(key, ISO).format(s.kinds.daily.titleFormat), names, line));
			return true;
		} catch (err) {
			console.error("Periodic Note Review: couldn't add the item", err);
			new Notice("Couldn't add that item. It's still in the box.");
			return false;
		} finally {
			this.saving = false;
		}
	}

	/** This week's month and the next, with this week marked. A date goes to its week. */
	private renderCalendars(box: HTMLElement, start: Moment, today: string) {
		const wrap = box.createDiv({ cls: "pnr-week-cals" });
		// A week belongs to the month holding its fourth day, as ISO weeks do.
		const first = start.clone().add(3, "days").startOf("month");
		for (const month of [first, first.clone().add(1, "month")]) {
			const cal = wrap.createDiv({ cls: "pnr-week-cal" });
			cal.createDiv({ cls: "pnr-week-cal-title", text: month.format("MMMM") });
			const grid = cal.createDiv({ cls: "pnr-week-cal-grid" });
			const lead = (month.day() - start.day() + 7) % 7;
			for (let n = 0; n < 7; n++) grid.createSpan({ cls: "pnr-week-cal-dow", text: start.clone().add(n, "days").format("dd").charAt(0) });
			for (let n = 0; n < lead; n++) grid.createSpan();
			for (let n = 0; n < month.daysInMonth(); n++) {
				const date = month.clone().add(n, "days");
				const iso = date.format(ISO);
				const weeks = Math.floor(date.diff(start, "days") / 7);
				const d = grid.createSpan({ cls: "pnr-week-cal-day", text: String(n + 1) });
				d.toggleClass("is-week", weeks === 0);
				d.toggleClass("is-today", iso === today);
				d.addEventListener("click", () => {
					if (weeks !== 0) this.step(weeks);
				});
			}
		}
	}

	/** The open count and chevron that fold a box in the one-column layout; `folded` is how it starts. */
	private addFold(box: HTMLElement, head: HTMLElement, key: string, lines: WeekLine[], folded: boolean) {
		box.toggleClass("is-closed", folded !== this.flipped.has(key));
		const open = lines.filter((l) => l.mark === " ").length;
		const fold = head.createEl("button", { cls: "pnr-week-fold clickable-icon", attr: { "aria-label": "Show or hide" } });
		fold.createSpan({ text: open ? `${open} open` : "" });
		setIcon(fold.createSpan(), "chevron-down");
		fold.addEventListener("click", () => {
			const closed = !box.hasClass("is-closed");
			box.toggleClass("is-closed", closed);
			if (closed === folded) this.flipped.delete(key);
			else this.flipped.add(key);
		});
	}

	private async renderLines(el: HTMLElement, lines: WeekLine[], file: TFile, component: Component): Promise<void> {
		if (lines.length === 0) return;
		await MarkdownRenderer.render(this.app, displayMarkdown(lines, this.settings.taskTag), el, file.path, component);
		const tasks = lines.filter((l) => l.mark !== null);
		el.addEventListener("click", (evt) => {
			const target = evt.target as HTMLElement;
			if (target.matches("input[type=checkbox]")) {
				evt.preventDefault();
				evt.stopPropagation();
				const boxes = Array.from(el.querySelectorAll("input[type=checkbox]"));
				const line = boxes.length === tasks.length ? tasks[boxes.indexOf(target)] : undefined;
				if (!line || !this.settings.allowCheckingItems) {
					if (!line) new Notice("Open the note to change this item.");
					return;
				}
				void this.toggle(file, line);
				return;
			}
			const a = target.closest<HTMLAnchorElement>("a.internal-link");
			if (a) {
				evt.preventDefault();
				void this.openNote(a.getAttr("data-href") ?? a.getAttr("href") ?? "", file.path, Keymap.isModEvent(evt));
			} else if (target.closest("a.tag")) evt.preventDefault();
		}, true);
	}

	private async toggle(file: TFile, line: WeekLine): Promise<void> {
		// Tasks knows its own global filter and date settings, so it handles every checkbox.
		const api = this.settings.useTasksPlugin ? tasksApi(this.app) : null;
		const newMark = line.mark === " " ? "x" : " ";
		const result = await toggleLine(this.app, file, line.line, line.raw, newMark, api);
		if (result === "stale") new Notice("The note changed since this page was drawn. It's been refreshed.");
		if (result !== "failed") await this.draw();
	}

	private async openNote(link: string, from: string, newLeaf: boolean | "tab" | "split" | "window"): Promise<void> {
		await this.app.workspace.openLinkText(link, from, newLeaf);
	}

	private fileUrl(path: string): string | null {
		const f = this.app.vault.getAbstractFileByPath(normalizePath(path));
		return f instanceof TFile ? this.app.vault.getResourcePath(f) : null;
	}

	/** The day's image: from the weekday setting, or the daily note's banner. A thumbnail wins. */
	private bannerSrc(date: Moment, daily: TFile | null): string | null {
		const s = this.settings;
		if (s.week.banners === "off" || (s.week.banners === "desktop" && Platform.isMobile)) return null;
		let value: unknown;
		let from = "";
		if (s.week.dayBanner.trim()) {
			value = withDate(s.week.dayBanner, date);
		} else if (daily) {
			value = this.app.metadataCache.getFileCache(daily)?.frontmatter?.[s.bannerField.trim()];
			from = daily.path;
		}
		const target = parseBanner(value);
		if (!target) return null;
		if ("url" in target) return target.url;
		const rel = resolveRelative(target.link, from);
		const found = (rel !== null ? this.app.vault.getAbstractFileByPath(normalizePath(rel)) : null)
			?? this.app.metadataCache.getFirstLinkpathDest(target.link, from);
		if (!(found instanceof TFile)) return null;
		const folder = s.week.thumbnailFolder.trim().replace(/\/+$/, "");
		const small = folder ? this.fileUrl(`${folder}/${found.path.split("/").pop()}`) : null;
		return small ?? this.app.vault.getResourcePath(found);
	}

	/** Mood and people icons, from the day's journal entry properties. */
	private renderChips(head: HTMLElement, name: string, watched: Set<string>, awaited: Set<string>) {
		const w = this.settings.week;
		const folder = w.journalFolder.trim().replace(/^\/+|\/+$/g, "");
		if (!folder) return;
		const entry = this.noteNamed(name);
		if (!entry || !entry.path.startsWith(folder + "/")) {
			awaited.add(name);
			return;
		}
		watched.add(entry.path);
		const fm = this.app.metadataCache.getFileCache(entry)?.frontmatter;
		const row = head.createDiv({ cls: "pnr-week-chips" });
		const chip = (label: string, src: string | null): HTMLElement => {
			const el = row.createSpan({ cls: "pnr-week-chip", attr: { "aria-label": label } });
			if (src) {
				el.addClass("is-framed");
				el.createEl("img", { attr: { src, alt: label, loading: "lazy" } });
			} else el.setText(label);
			return el;
		};
		const moods = property(fm, w.moodField);
		for (const mood of new Set((Array.isArray(moods) ? moods.flat(Infinity) : [moods]).map((m) => String(m ?? "").trim()))) {
			if (mood) chip(mood, w.moodIconFolder ? this.fileUrl(`${w.moodIconFolder}/${w.moodIconPrefix}${mood}.png`) : null);
		}
		const people = connectionList(property(fm, w.peopleField));
		// A line between how the day felt and who was in it, only when there's both.
		if (row.childElementCount && people.length) row.createSpan({ cls: "pnr-week-chip-divider" });
		for (const target of people) {
			const person = this.noteNamed(target, entry.path);
			if (person) watched.add(person.path);
			const pfm = person ? this.app.metadataCache.getFileCache(person)?.frontmatter : undefined;
			let icon = property(pfm, w.personIconField);
			while (Array.isArray(icon)) icon = icon[0];
			const full = person?.basename ?? target.split("/").pop()!;
			const src = typeof icon === "string" && icon.trim() && w.personIconFolder
				? this.fileUrl(`${w.personIconFolder}/${icon.trim()}${w.personIconSuffix}.png`) : null;
			const el = chip(src ? full : full.split(" ")[0], src);
			// As with the days: only an existing note is a link, so a tap never leaves a blank one behind.
			if (!person) continue;
			el.addClass("is-person");
			el.addEventListener("click", (evt) => void this.openNote(person.path, entry.path, Keymap.isModEvent(evt)));
		}
	}

	private registerSwipe(el: HTMLElement) {
		let from: { x: number; y: number; t: number } | null = null;
		this.registerDomEvent(el, "touchstart", (evt: TouchEvent) => {
			const t = evt.touches[0];
			from = evt.touches.length === 1 && !(evt.target as HTMLElement).closest("pre, table, input, .pnr-week-form, .pnr-week-resizer")
				? { x: t.clientX, y: t.clientY, t: Date.now() } : null;
		}, { passive: true });
		this.registerDomEvent(el, "touchmove", (evt: TouchEvent) => {
			const t = evt.touches[0];
			// Keep Obsidian from treating a sideways swipe as a sidebar swipe.
			if (from && Math.abs(t.clientX - from.x) > Math.abs(t.clientY - from.y) * 1.5) evt.stopPropagation();
		}, { passive: true });
		this.registerDomEvent(el, "touchend", (evt: TouchEvent) => {
			if (!from) return;
			const dx = evt.changedTouches[0].clientX - from.x;
			const dy = evt.changedTouches[0].clientY - from.y;
			const quick = Date.now() - from.t < 800;
			from = null;
			if (!quick || Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
			evt.stopPropagation();
			this.step(dx < 0 ? 1 : -1);
		});
	}
}
