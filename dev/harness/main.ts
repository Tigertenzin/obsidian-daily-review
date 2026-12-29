/**
 * Visual test page: runs the real ReviewView and NoteStore against the Obsidian mock and
 * a few generic example notes. URL parameters:
 *   device=phone|tablet|desktop   body classes Obsidian would set (phone adds the floating nav)
 *   theme=light|dark
 *   css=<name>                    also load dev/.local/themes/<name>.css (a community theme)
 *   body=<a,b>                    extra body classes (a theme's Style Settings options)
 */
import { parse as parseYaml } from "yaml";
import { Events, installDomHelpers, moment, Platform, Scope, setIcon, TFile, TFolder } from "./obsidian-mock";
import { mergeSettings } from "../../src/core/settings";
import { NoteStore } from "../../src/store";
import { ReviewView } from "../../src/view";
import { currentWeek, WeekView } from "../../src/weekView";
import { ReviewSettingTab } from "../../src/settingsTab";

installDomHelpers();

const params = new URLSearchParams(location.search);
const device = params.get("device") ?? "desktop";
const theme = params.get("theme") ?? "light";
document.body.addClass(theme === "dark" ? "theme-dark" : "theme-light");
for (const cls of (params.get("body") ?? "").split(",").filter(Boolean)) document.body.addClass(cls);
const themeCss = params.get("css");
if (themeCss) {
	const link = document.head.createEl("link", { attr: { rel: "stylesheet", href: `themes/${themeCss}.css` } });
	await new Promise((r) => link.addEventListener("load", r, { once: true }));
}
if (device !== "desktop") {
	document.body.addClass("is-mobile");
	Platform.isMobile = true;
	Platform.isDesktop = false;
}
if (device === "phone") {
	document.body.addClass("is-phone", "is-floating-nav");
	Platform.isPhone = true;
}
if (device === "tablet") {
	document.body.addClass("is-tablet");
	Platform.isTablet = true;
}

// ------------------------------------------------------------------ example notes

const D = "YYYY-MM-DD";
const today = moment().startOf("day");
const notes: Record<string, string> = {};
/** Days whose note has a banner and an emblem class (see index.html). */
const DRESSED = new Set([1, 4, 12]);
function daily(daysAgo: number, body: string, reviewed = false) {
	const d = today.clone().subtract(daysAgo, "days");
	const dress = DRESSED.has(daysAgo) ? "banner: \"[[banner.svg]]\"\ncssclasses:\n  - crest-star\n" : "";
	notes[`Journal/${d.format("YYYY-MM-DD ddd")}.md`] =
		`---\ntags:\n  - journal\nreviewed: ${reviewed}\n${dress}---\n\n# ${d.format("YYYY-MM-DD ddd")}\n\n` +
		`[[${d.clone().subtract(1, "day").format("YYYY-MM-DD ddd")}|◀︎ Prev]] | [[${d.clone().add(1, "day").format("YYYY-MM-DD ddd")}|Next ▶︎]]\n\n` +
		"## Tasks\n```tasks\nnot done\n```\n----\n" + body;
}
daily(1, `## Work Log
- [ ] Send the quarterly report to the team #task
- [x] Review pull requests #task
- [ ] Book a meeting room for Thursday

## Fun Stuff
- [ ] Finally fix the bike's rear brake
	- all I could do was drop it off and wait for a call
- [ ] Re-evaluate how I take notes: make it a better place to dump thoughts to sort out later, with a much longer line so it wraps on narrow screens
	- [x] Already sorted this part
	- [ ] This might need some adjustments elsewhere too
	- [ ] And a third sub-item, long enough that it wraps onto a second line on a phone screen
- [-] Cancelled plan

## Media
- [ ] [A documentary about lighthouses](https://www.example.com/watch/lighthouses)
- [ ] [Some article](https://news.example.org/article)
`);
daily(2, "## Fun Stuff\n- [ ] Call a friend back\n- [x] Water the plants\n");
daily(3, "## Work Log\n- [ ] Update the budget spreadsheet #task\n- [ ] Tidy desk\n## Media\n- [ ] [A podcast episode](https://pods.example.net/ep/1)\n");
daily(5, "## Fun Stuff\n- [x] Went for a run\n");
daily(9, "## Work Log\n- [ ] Draft the project plan #task\n## Fun Stuff\n- [ ] Plan the weekend trip\n- [ ] Try the new bakery\n");
daily(12, "## Media\n- [ ] [Old bookmark](https://example.com/old)\n");
daily(0, "## Fun Stuff\n- [ ] Something for today\n");
daily(4, "## Fun Stuff\n- [x] Done already\n", true);
// Notes made ahead of time: folded away under "Upcoming" by default.
daily(-1, "## Work Log\n- [ ] Prepare for tomorrow's review #task\n");
daily(-3, "## Fun Stuff\n- [ ] Dinner with friends\n");
const lastWeek = today.clone().subtract(7, "days");
notes[`Journal/${lastWeek.format("GGGG-[W]WW")}.md`] =
	`---\ntags: [journal, weekly]\nreviewed: false\n---\n# ${lastWeek.format("GGGG-[W]WW")} ( notes )\n\n## Daily Notes\n- [ ] Check the mail #task\n- [x] Pay rent #task\n`;
const lastMonth = today.clone().subtract(1, "month");
notes[`Journal/${lastMonth.format("YYYY-MM MMM")}.md`] =
	`---\ntags: [journal, monthly]\n---\n# ${lastMonth.format("YYYY-MM")} (${lastMonth.format("MMM")})\n\n## Goals\n- [ ] Read two books\n`;
const lastYear = today.clone().subtract(1, "year");
notes[`Journal/Year ${lastYear.format("YYYY")}.md`] = `---\ntags: [journal, yearly]\n---\n## Highlights\n- [ ] Write the year review\n`;

// This week's note, for the week view (?week=1), and a journal entry with a mood and a person.
const monday = today.clone().startOf("isoWeek");
const weekDay = (n: number) => monday.clone().add(n, "days").format("YYYY-MM-DD ddd");
const weekPath = `Journal/${monday.format("GGGG-[W]WW")}.md`;
if (params.get("week") && params.get("week") !== "missing") {
	notes[weekPath] = `---\ntags: [journal, weekly]\n---\n## Daily Notes\n\n- [[${weekDay(0)}]]\n\t- [x] #task Check the mail 📅 2026-01-01\n\t- [ ] Call the bank\n`
		+ `- [[${weekDay(2)}]]\n\t- [ ] A longer item, written so that it wraps onto a second line in a narrow box\n\t\t- with a detail\n`
		+ `- [[${weekDay(5)}]]\n\t- [ ] Clean the ice machine\n\n## weekly planning\n\n- [ ] Plan the trip\n- [[${weekDay(2)}]]\n\t- bills are due\n`;
	for (const n of [0, 2, 5]) notes[`Entries/Journal ${weekDay(n)}.md`] = "---\nstateOfMind: calm\nPersonalConnections: [Sam Doe, Nobody]\n---\n";
	notes["People/Sam Doe.md"] = "---\n---\n";
}

// Scraps: notes in extra folders with a date in their name.
const dayName = (n: number) => today.clone().subtract(n, "days").format(D);
notes[`Inbox/${dayName(1)} call with the plumber.md`] =
	"---\ntags:\n  - garden/Sapling🌱\n---\nSaid they can come **Thursday morning**. Bring the old part.\n\n- [ ] Text back to confirm the time\n- [ ] Clear under the sink\n";
notes[`Inbox/${dayName(1)} grocery list.md`] = "---\ntags: garden/Toolbox🧰\n---\n- [ ] Oat milk\n- [x] Coffee\n- [ ] Lemons\n";
notes[`Inbox/${dayName(6)} idea dump.md`] =
	"A day with no daily note, only this.\n\n- [ ] Look into a better backup setup\n- [ ] Write up the trip idea\n";
notes[`Inbox/${dayName(2)} already seen.md`] = "---\nreviewed: true\n---\n- [ ] Not counted: reviewed\n";
notes[`Inbox/${dayName(1)} 2008 a dream text rn.md`] = "Something about a lighthouse again.\n\n- [ ] Look up what it means\n";
// A reviewed daily note (4 days ago) whose day still has a scrap to review.
notes[`Inbox/${dayName(4)} 0915 parking spot.md`] = "Level 3, row F.\n\n- [ ] Pay the parking fine\n";
notes[`Calls/Call ${dayName(1)} with the landlord.md`] = "---\ntags: garden/Thriving🌺\n---\n- [ ] Send photos of the window\n";
notes["Inbox/Ideas.md"] = "No date in this name, so it isn't a scrap.\n";
notes[`Calls/Call ${dayName(3)} with Sam.md`] = "# Venue and slides with Sam\n\n## Follow up\n- [ ] Send Sam the slides #task\n- [ ] Ask about the venue\n";

// ------------------------------------------------------------------ mock app

function cacheFor(text: string) {
	const fm = text.match(/^---\n([\s\S]*?)\n---/);
	const frontmatter = fm ? (parseYaml(fm[1]) as Record<string, unknown>) : undefined;
	const raw = frontmatter?.tags;
	const tags = (Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : []).map((t) => "#" + t);
	return { frontmatter, tags };
}

const files = new Map(Object.keys(notes).map((p) => [p, new TFile(p)]));
const metadataEvents = new Events();
const app: any = {
	scope: null,
	vault: {
		getMarkdownFiles: () => [...files.values()],
		getAllLoadedFiles: () => [...new Set([...files.keys()].map((p) => p.split("/").slice(0, -1).join("/")).filter(Boolean))]
			.map((p) => new TFolder(p)),
		getAbstractFileByPath: (p: string) => files.get(p) ?? null,
		cachedRead: async (f: TFile) => notes[f.path],
		getResourcePath: (f: TFile) => f.path,
		on: () => ({}),
		getRoot: () => new TFolder("/"),
		createFolder: async () => {},
		create: async (p: string, text: string) => {
			const f = new TFile(p);
			files.set(p, f);
			notes[p] = text;
			setTimeout(() => metadataEvents.trigger("changed", f, text), 30);
			return f;
		},
		process: async (f: TFile, fn: (s: string) => string) => {
			notes[f.path] = fn(notes[f.path]);
			setTimeout(() => metadataEvents.trigger("changed", f, notes[f.path]), 30);
			return notes[f.path];
		},
	},
	metadataCache: {
		getFileCache: (f: TFile) => (notes[f.path] ? cacheFor(notes[f.path]) : null),
		// The only non-note file: the example banner.
		getFirstLinkpathDest: (link: string) => (link === "banner.svg" ? new TFile("banner.svg")
			: files.get(link) ?? [...files.values()].find((f) => f.basename === link.split("/").pop()) ?? null),
		on: (name: string, cb: (...a: any[]) => any) => metadataEvents.on(name, cb),
	},
	workspace: {
		trigger: () => {},
		requestSaveLayout: () => {},
		on: () => ({}),
		getLeavesOfType: () => [],
		openLinkText: async (l: string) => {
			if (typeof l !== "string") throw new TypeError("openLinkText needs a link");
			console.log("[open link]", l);
		},
		getLeaf: () => ({ openFile: async (f: TFile) => console.log("[open file]", f.path) }),
	},
	plugins: { enabledPlugins: new Set(), plugins: {} },
};

const settings = mergeSettings({ folder: "Journal", membershipTag: "journal", titlePrefixMatch: true });
settings.kinds.daily.titleFormat = "YYYY-MM-DD ddd";
settings.kinds.monthly.titleFormat = "YYYY-MM MMM";
settings.kinds.quarterly.enabled = false;
settings.emblemMaskVar = "--demo-emblem";
settings.emblemColorVar = "";
settings.kinds.yearly.titleFormat = "[Year ]YYYY";
settings.itemTypes = [
	{ id: "work", label: "Work", color: "#e5484d", headings: ["work log"], match: "contains", enabled: true, domainLabels: {} },
	{ id: "fun", label: "Fun Stuff", color: "#46a758", headings: ["fun stuff"], match: "contains", enabled: true, domainLabels: {} },
	{ id: "media", label: "Media", color: "#d4a72c", headings: ["media"], match: "contains", enabled: true,
		domainLabels: { "example.com": "Video" } },
];

settings.extraFolders = [
	{ id: "inbox", folder: "Inbox", label: "", color: "", enabled: true, subfolders: true, dateFormat: "YYYY-MM-DD HHmm | YYYY-MM-DD",
		pattern: "{date}.*", statusField: "", missingStatus: "unreviewed", defaultType: "", titleFrom: "filename", showGarden: false },
	{ id: "calls", folder: "Calls", label: "Call notes", color: "#4f8fe8", enabled: true, subfolders: true,
		dateFormat: "YYYY-MM-DD", pattern: "Call {date}.*", statusField: "", missingStatus: "unreviewed", defaultType: "work",
		titleFrom: "heading", showGarden: false },
];
// ?garden=1: scraps show their garden status tag.
if (params.get("garden")) for (const f of settings.extraFolders) f.showGarden = true;
if (params.get("layout") === "pages") settings.extraLayout = "pages";
if (params.get("review") === "together") settings.scrapReview = "together";
if (params.get("pile") === "each") settings.scrapQueueStyle = "each";
if (params.get("daily") === "hidden") { settings.hideDailyNotes = true; settings.showReviewed = true; }

// ?stream=open|all: the continuous view. ?nofilters=1: filters folded away.
const stream = params.get("stream");
if (stream) { settings.viewMode = "continuous"; settings.streamItems = stream as "open" | "all"; }
if (params.get("nofilters")) settings.hideFilters = true;

const store = new NoteStore(app, () => settings);
metadataEvents.on("changed", (f: TFile, data: string) => void store.update(f, data));
const plugin: any = {
	settings,
	store,
	saveViewOptions: async () => {},
	openView: async () => { (window as any).pnr.reviewOpened = true; },
	saveSettings: async (rebuild = true) => {
		store.invalidatePages();
		if (rebuild) await store.rebuild();
		else store.trigger("changed", null);
		weekView?.refresh();
	},
};

// ------------------------------------------------------------------ Obsidian-like page

const appContainer = document.body.createDiv({ cls: "app-container" });
const leafEl = appContainer.createDiv({ cls: "workspace-split mod-root" }).createDiv({ cls: "workspace-leaf mod-active" });
const header = leafEl.createDiv({ cls: "view-header" });
header.createDiv({ cls: "view-header-title-container" }).createDiv({ cls: "view-header-title", text: "Periodic Note Review" });
const leafContent = leafEl.createDiv({ cls: "workspace-leaf-content", attr: { "data-type": "periodic-note-review" } });
if (device === "phone") {
	const nav = document.body.createDiv({ cls: "mobile-navbar" });
	// Obsidian slides the bar away while a page scrolls down.
	if (params.get("navhidden")) document.body.addClass("is-hidden-nav");
	const actions = nav.createDiv({ cls: "mobile-navbar-actions" });
	for (const i of ["‹", "›", "⌕", "+", "3", "≡"]) actions.createDiv({ cls: "mobile-navbar-action", text: i });
}

let weekView: WeekView | null = null;
const view = new ReviewView({ app, containerEl: leafContent }, plugin);
(window as any).pnr = { view, store, settings, notes, setIcon, dayName };
document.addEventListener("keydown", (e) => view.scope?.handle(e as KeyboardEvent));

await store.rebuild();
const settingsTab = params.get("settings");
if (settingsTab) {
	// The settings tab instead of the review page.
	const modal = document.body.createDiv({ cls: "pnr-harness-settings" });
	modal.style.cssText = "position: absolute; top: 0; left: 0; right: 0; max-width: 720px; margin: 0 auto; padding: 16px; background: var(--background-primary);";
	const tab = new ReviewSettingTab(app, { ...plugin, manifest: { version: "dev" } });
	(tab as any).tab = settingsTab;
	modal.appendChild(tab.containerEl);
	tab.display();
	appContainer.remove();
} else if (params.get("week")) {
	// The week view instead, opened the way Obsidian does it.
	if (!params.get("device") || params.get("device") === "desktop") {
		const bar = document.body.createDiv({ cls: "status-bar" });
		bar.createDiv({ cls: "status-bar-item", text: "0 backlinks" });
	}
	// Any week settings, as JSON.
	Object.assign(settings.week, JSON.parse(params.get("set") ?? "{}"));
	if (params.get("sizes")) settings.week.sizes = { "grid-4": { rows: [300, 300] }, "grid-2": { rows: [300, 300, 300, 300] } };
	leafContent.empty();
	leafContent.dataset.type = "periodic-note-review-week";
	settings.week.journalFolder = "Entries";
	settings.week.dayBanner = "banner.svg";
	const layout = params.get("wl");
	if (layout) settings.week.layout = layout as typeof settings.week.layout;
	if (params.get("lines")) settings.week.dividers = "lines";
	// Periodic Notes set to a folder outside the review folder.
	if (params.get("week") === "missing") app.plugins.plugins["periodic-notes"] = { settings: { weekly: { enabled: true, folder: "Weeks" } } };
	weekView = new WeekView({ app, containerEl: leafContent } as any, plugin);
	(window as any).pnr.week = weekView;
	(window as any).pnr.weekPath = weekPath;
	await (weekView as any).open(leafEl);
	await weekView.setState({ week: currentWeek(settings) }, {} as any);
} else {
	await (view as any).open(leafEl);
}
(window as any).pnrReady = true;
