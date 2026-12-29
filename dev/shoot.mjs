/**
 * Visual check in WebKit (the engine Obsidian uses on iPhone and iPad).
 *
 *   node dev/shoot.mjs [filter]
 *
 * Builds dev/harness into dev/.local, serves it, and saves screenshots of each scenario to
 * dev/.local/shots/. Needs dev/.local/app.css: Obsidian's stylesheet, copied from the app
 * (it is not committed). Pass a filter to only run scenarios whose name contains it.
 * THEME=<name> also loads dev/.local/themes/<name>.css, a community theme's theme.css.
 * BODY=<a,b> adds body classes (a theme's Style Settings options); DARK=1 uses the dark scheme.
 */
import esbuild from "esbuild";
import { createServer } from "node:http";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { webkit } from "playwright";

const root = new URL("..", import.meta.url).pathname;
const out = join(root, "dev/.local");
const shots = join(out, "shots");
mkdirSync(shots, { recursive: true });
if (!existsSync(join(out, "app.css"))) {
	console.error("dev/.local/app.css is missing: copy app.css out of Obsidian's obsidian.asar first.");
	process.exit(1);
}

await esbuild.build({
	entryPoints: [join(root, "dev/harness/main.ts")],
	bundle: true,
	format: "esm",
	target: "es2022",
	outfile: join(out, "harness.js"),
	alias: { obsidian: join(root, "dev/harness/obsidian-mock.ts") },
	logLevel: "warning",
});
copyFileSync(join(root, "dev/harness/index.html"), join(out, "index.html"));
copyFileSync(join(root, "styles.css"), join(out, "styles.css"));
copyFileSync(join(root, "dev/harness/banner.svg"), join(out, "banner.svg"));

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
	const path = join(out, decodeURIComponent(new URL(req.url, "http://x").pathname));
	if (!path.startsWith(out) || !existsSync(path)) {
		res.writeHead(404).end();
		return;
	}
	res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
	res.end(readFileSync(path));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/index.html`;

const sizes = [
	{ name: "phone-folded", device: "phone", width: 390, height: 720, scale: 2 },
	{ name: "phone-unfolded", device: "phone", width: 820, height: 580, scale: 2 },
	{ name: "phone-landscape", device: "phone", width: 844, height: 390, scale: 2 },
	{ name: "tablet", device: "tablet", width: 1024, height: 768, scale: 2 },
	{ name: "desktop", device: "desktop", width: 1280, height: 800, scale: 1 },
];

const mark = ".pnr-actions .pnr-mark";
/** Side by side, the week's boxes reach the bottom of the tab, clear of the status bar. */
const fillsTab = async (p) => {
	const d = await p.evaluate(() => {
		const c = document.querySelector(".pnr-week"), boxes = [...c.querySelectorAll(".pnr-week-box")];
		const was = c.scrollTop;
		c.scrollTop = c.scrollHeight;
		const bottom = Math.max(...boxes.map((b) => b.getBoundingClientRect().bottom));
		const buttons = Math.max(...[...c.querySelectorAll(".pnr-week-foot button")].map((b) => b.getBoundingClientRect().bottom));
		const end = c.getBoundingClientRect().bottom - parseFloat(getComputedStyle(c).paddingBottom);
		const bar = (document.querySelector(".status-bar") ?? document.querySelector(".mobile-navbar"))?.offsetTop ?? Infinity;
		c.scrollTop = was;
		return { one: c.classList.contains("cols-1"), gap: end - bottom, over: buttons - bar, edge: c.getBoundingClientRect().bottom - bottom, phone: document.body.classList.contains("is-mobile"), heights: boxes.map((b) => Math.round(b.offsetHeight)) };
	});
	if (process.env.DEBUG) console.log(d);
	check(d.one || Math.abs(d.gap) < 2, "the week fills the tab");
	check(d.over <= 0, "scrolled to the end, no bar covers a button");
	check(d.one || d.phone || d.edge < 14, "on a computer the boxes reach the edge");
};

const states = [
	{ name: "initial", run: async () => {} },
	{ name: "armed", run: async (p) => { await p.click(mark); await p.waitForTimeout(1500); } },
	{ name: "undo", run: async (p) => { await p.click(mark); await p.waitForTimeout(300); await p.click(mark); await p.waitForTimeout(1800); } },
	{ name: "filters-open", only: (s) => s.width < 900, run: async (p) => { await p.click(".pnr-filter-toggle"); await p.waitForTimeout(300); } },
	{ name: "filtered", only: (s) => s.width < 900, run: async (p) => {
		await p.click(".pnr-filter-toggle");
		await p.evaluate(() => document.querySelectorAll(".pnr-type-row")[1].querySelectorAll(".pnr-seg")[1].click());
		await p.waitForTimeout(300);
	} },
	// The note with the most open items: long enough to scroll under the navigation bar.
	{ name: "long-note", run: async (p) => {
		await p.evaluate(() => {
			const all = [...window.pnr.store.entries.values()].sort((a, b) => b.open - a.open);
			window.pnr.view.goTo(all[0].path);
		});
		await p.waitForTimeout(400);
	} },
	// The queue, with the future notes under "Upcoming" unfolded.
	{ name: "upcoming", run: async (p) => {
		if (await p.$(".pnr-view.is-narrow")) await p.click(".pnr-queue-toggle");
		await p.waitForTimeout(250);
		await p.click(".pnr-future-toggle");
		await p.waitForTimeout(300);
	} },
	// The same note scrolled part way, so the page passes under the top bar.
	{ name: "scrolled", run: async (p) => {
		await p.evaluate(() => {
			const all = [...window.pnr.store.entries.values()].sort((a, b) => b.open - a.open);
			window.pnr.view.goTo(all[0].path);
		});
		await p.waitForTimeout(400);
		await p.evaluate(() => { document.querySelector(".pnr-main").scrollTop = 150; });
		await p.waitForTimeout(200);
	} },
	// Scraps below yesterday's daily note.
	{ name: "scraps-below", run: async (p) => {
		await p.evaluate(() => {
			const { view, store, dayName } = window.pnr;
			view.goTo(store.pageKeyFor("pnr-day:" + dayName(1)));
		});
		await p.waitForTimeout(400);
		await p.evaluate(() => {
			const main = document.querySelector(".pnr-main");
			const pile = document.querySelector(".pnr-scraps");
			main.scrollTop = pile.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop - 80;
		});
		await p.waitForTimeout(200);
	} },
	// A day with scraps and no daily note.
	{ name: "scraps-alone", run: async (p) => {
		await p.evaluate(() => window.pnr.view.goTo("pnr-day:" + window.pnr.dayName(6)));
		await p.waitForTimeout(400);
	} },
	// The queue with scraps below their notes.
	{ name: "scraps-queue", only: (s) => s.width < 900, run: async (p) => {
		await p.click(".pnr-queue-toggle");
		await p.waitForTimeout(300);
	} },
	// One icon per scrap in the queue, in each folder's colour.
	{ name: "scraps-queue-each", query: "&pile=each", run: async (p) => {
		if (await p.$(".pnr-view.is-narrow")) await p.click(".pnr-queue-toggle");
		await p.waitForTimeout(300);
	} },
	// Reviewed scraps' icons faded, with reviewed rows shown: one icon per scrap, then own pages.
	{ name: "scraps-queue-reviewed", query: "&pile=each", run: async (p) => {
		if (await p.$(".pnr-view.is-narrow")) await p.click(".pnr-queue-toggle");
		await p.evaluate(() => [...document.querySelectorAll(".pnr-queue input[type=checkbox]")][0]?.click());
		await p.waitForTimeout(400);
	} },
	{ name: "scraps-pages-reviewed", layout: "pages", run: async (p) => {
		if (await p.$(".pnr-view.is-narrow")) await p.click(".pnr-queue-toggle");
		await p.evaluate(() => [...document.querySelectorAll(".pnr-queue input[type=checkbox]")][0]?.click());
		await p.waitForTimeout(400);
	} },
	// One extra folder hidden (desktop: chips; narrow: the filter panel).
	{ name: "scraps-folder-hidden", run: async (p) => {
		if (await p.$(".pnr-view.is-narrow")) {
			await p.click(".pnr-filter-toggle");
			await p.waitForTimeout(200);
			await p.evaluate(() => [...document.querySelectorAll(".pnr-seg")].find((b) => b.textContent === "Hide" && b.closest(".pnr-type-row")?.textContent.includes("Call notes")).click());
		} else {
			await p.evaluate(() => [...document.querySelectorAll(".pnr-folder-chip")].find((b) => b.textContent.includes("Call notes")).click());
		}
		await p.waitForTimeout(500);
	} },
	// A reviewed scrap folded under a daily note still to review.
	{ name: "scraps-folded", run: async (p) => {
		await p.evaluate(() => window.pnr.view.goTo(window.pnr.store.pageKeyFor("pnr-day:" + window.pnr.dayName(2))));
		await p.waitForTimeout(400);
		await p.evaluate(() => {
			const main = document.querySelector(".pnr-main");
			main.scrollTop = main.scrollHeight;
		});
		await p.waitForTimeout(200);
	} },
	// A scrap titled by its first H1.
	{ name: "scraps-h1", only: (s) => s.device !== "tablet", run: async (p) => {
		await p.evaluate(() => window.pnr.view.goTo(window.pnr.store.pageKeyFor("pnr-day:" + window.pnr.dayName(3))));
		await p.waitForTimeout(400);
		await p.evaluate(() => { const m = document.querySelector(".pnr-main"); m.scrollTop = m.scrollHeight; });
		await p.waitForTimeout(200);
	} },
	// Daily notes hidden, reviewed shown: the scraps on their own.
	{ name: "scraps-daily-hidden", query: "&daily=hidden", run: async (p) => {
		await p.evaluate(() => window.pnr.view.goTo(window.pnr.store.pageKeyFor("pnr-day:" + window.pnr.dayName(1))));
		await p.waitForTimeout(400);
		if (await p.$(".pnr-view.is-narrow")) await p.click(".pnr-queue-toggle");
		await p.waitForTimeout(300);
	} },
	// Scraps as their own pages: one scrap, and the queue.
	{ name: "scraps-pages", layout: "pages", run: async (p) => {
		await p.evaluate(() => {
			const { view, store, dayName } = window.pnr;
			const first = [...store.pages.values()].find((e) => e.note === null && e.start === dayName(1));
			view.goTo(first.path);
		});
		await p.waitForTimeout(400);
	} },
	// A reviewed daily note left off the page while its scrap isn't.
	{ name: "scraps-hidden-note", run: async (p) => {
		await p.evaluate(() => window.pnr.view.goTo(window.pnr.store.pageKeyFor("pnr-day:" + window.pnr.dayName(4))));
		await p.waitForTimeout(400);
	} },
	// Settings tabs (the review page isn't shown).
	// Narrow but roomy (phone landscape): the queue as a drawer, then pinned beside the page.
	{ name: "queue-drawer", only: (s) => s.width >= 560 && s.width < 900, run: async (p) => {
		await p.click(".pnr-queue-toggle"); await p.waitForTimeout(400);
	} },
	{ name: "queue-pinned", only: (s) => s.width >= 560 && s.width < 900, run: async (p) => {
		await p.click(".pnr-queue-toggle"); await p.waitForTimeout(400);
		await p.click(".pnr-queue-pin"); await p.waitForTimeout(400);
	} },
	{ name: "garden-below", query: "&garden=1", run: async (p) => {
		await p.evaluate(() => {
			const { view, store, dayName } = window.pnr;
			view.goTo(store.pageKeyFor("pnr-day:" + dayName(1)));
		});
		await p.waitForTimeout(400);
		await p.evaluate(() => {
			const main = document.querySelector(".pnr-main");
			const pile = document.querySelector(".pnr-scraps");
			main.scrollTop = pile.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop - 80;
		});
		await p.waitForTimeout(200);
	} },
	{ name: "garden-pages", query: "&garden=1", layout: "pages", run: async (p) => {
		await p.evaluate(() => {
			const { view, store, dayName } = window.pnr;
			const first = [...store.pages.values()].find((e) => e.note === null && e.start === dayName(1));
			view.goTo(first.path);
		});
		await p.waitForTimeout(400);
	} },
	// Ticking an item on the review page.
	{ name: "tick", run: async (p) => {
		const lines = () => p.evaluate(() => Object.values(window.pnr.notes).join("\n").split("\n"));
		const before = await lines();
		await p.evaluate(() => document.querySelector(".pnr-item.pnr-open input").click());
		await p.waitForTimeout(400);
		const changed = (await lines()).filter((l, i) => l !== before[i]);
		check(changed.length === 1 && changed[0].includes("[x]"), "ticking changes that one line");
	} },
	// The continuous view.
	{ name: "stream-open", query: "&stream=open", run: async (p) => {
		const d = await p.evaluate(() => {
			const { store } = window.pnr, days = [...document.querySelectorAll(".pnr-day")];
			return { starts: days.map((x) => store.entries.get(x.dataset.path)?.anchor), side: document.querySelector(".pnr-main").scrollWidth > document.querySelector(".pnr-main").clientWidth };
		});
		check(d.starts.length > 5 && d.starts.every((s, i) => s && (!i || s <= d.starts[i - 1])), "periodic notes only, newest first");
		check(!d.side, "nothing sticks out sideways");
	} },
	{ name: "stream-all", query: "&stream=all", run: async (p) => {
		check(await p.evaluate(() => [...document.querySelectorAll(".pnr-day-body")].some((b) => b.textContent.includes("Went for a run"))), "settled items show too");
	} },
	{ name: "stream-scrolled", query: "&stream=all", run: async (p) => {
		await p.evaluate(() => { document.querySelector(".pnr-main").scrollTop = 260; });
		await p.waitForTimeout(300);
		const d = await p.evaluate(() => {
			const main = document.querySelector(".pnr-main"), at = document.querySelector(".pnr-row.is-current")?.dataset.path;
			const day = [...document.querySelectorAll(".pnr-day")].find((x) => x.dataset.path === at);
			return { stuck: day?.querySelector(".pnr-day-head").getBoundingClientRect().top - main.getBoundingClientRect().top };
		});
		check(Math.abs(d.stuck) < 2, "the current day's heading sticks to the top");
	} },
	{ name: "stream-jump", query: "&stream=open", run: async (p) => {
		const off = await p.evaluate(async () => {
			const rows = [...document.querySelectorAll(".pnr-row")];
			const path = rows.at(-1).dataset.path;
			rows.at(-1).click();
			await new Promise((r) => setTimeout(r, 500));
			const day = [...document.querySelectorAll(".pnr-day")].find((x) => x.dataset.path === path);
			return [day.getBoundingClientRect().top - document.querySelector(".pnr-main").getBoundingClientRect().top,
				document.querySelector(".pnr-row.is-current").dataset.path === path];
		});
		check(Math.abs(off[0]) < 2 && off[1], "a queue row scrolls to its day, even the last");
	} },
	{ name: "stream-armed", query: "&stream=open", run: async (p) => {
		await p.click(".pnr-day-mark >> nth=1"); await p.waitForTimeout(800);
	} },
	{ name: "stream-reviewed", query: "&stream=open", run: async (p) => {
		const path = await p.evaluate(() => document.querySelectorAll(".pnr-day")[1].dataset.path);
		const reviewed = () => p.evaluate((x) => window.pnr.notes[x].includes("reviewed: true"), path);
		await p.click(".pnr-day-mark >> nth=1");
		await p.waitForTimeout(100);
		await p.click(".pnr-day-mark >> nth=1");
		await p.waitForTimeout(400);
		check(await reviewed(), "the button marks its own day reviewed");
		check(await p.evaluate(() => document.querySelectorAll(".pnr-day")[1].matches(".is-reviewed.is-folded")), "the reviewed day stays, folded");
		await p.click(".pnr-undo-btn");
		await p.waitForTimeout(400);
		check(!(await reviewed()), "undo takes it back");
		await p.click(".pnr-day-mark >> nth=1");
		await p.waitForTimeout(100);
		await p.click(".pnr-day-mark >> nth=1");
		await p.waitForTimeout(400);
	} },
	{ name: "stream-keys", query: "&stream=open", run: async (p) => {
		const at = () => p.evaluate(() => document.querySelector(".pnr-row.is-current").dataset.path);
		const first = await at();
		await p.keyboard.press("j");
		await p.waitForTimeout(200);
		const second = await at();
		check(second !== first, "j goes to the next day");
		await p.keyboard.press("Enter");
		await p.waitForTimeout(100);
		await p.keyboard.press("Enter");
		await p.waitForTimeout(400);
		check(await p.evaluate((x) => window.pnr.notes[x].includes("reviewed: true"), second), "Enter twice marks the day at the top");
		check(await at() !== second, "and moves on");
	} },
	{ name: "stream-tick", query: "&stream=open", run: async (p) => {
		const count = () => p.evaluate(() => document.querySelectorAll(".pnr-day-body .task-list-item").length);
		const was = await count();
		const before = await p.evaluate(() => Object.values(window.pnr.notes).join("\n").split("\n"));
		await p.evaluate(() => document.querySelector(".pnr-day-body .pnr-open input").click());
		await p.waitForTimeout(400);
		const after = await p.evaluate(() => Object.values(window.pnr.notes).join("\n").split("\n"));
		check(after.filter((l, i) => l !== before[i]).length === 1, "ticking changes one line");
		check(await count() === was, "the ticked item stays in view");
		check(await p.evaluate(() => document.querySelector(".pnr-day").matches(".is-clear")), "a day with nothing left is faded");
	} },
	{ name: "stream-type", query: "&stream=open", only: (s) => s.device === "desktop", run: async (p) => {
		await p.evaluate(() => [...document.querySelectorAll(".pnr-type-pill")].find((b) => b.textContent.includes("Media")).click());
		await p.waitForTimeout(400);
		check(await p.evaluate(() => [...document.querySelectorAll(".pnr-day-body .pnr-item")].every((i) => i.dataset.pnrType === "media")), "a type filter shows that type's items only");
	} },
	{ name: "stream-switch", query: "", run: async (p) => {
		const pick = async (t) => {
			await p.click(".pnr-view-options");
			await p.evaluate((x) => [...document.querySelectorAll(".menu-item")].find((b) => b.textContent === x).click(), t);
			await p.waitForTimeout(400);
		};
		await pick("Continuous list");
		check(await p.isVisible(".pnr-stream"), "the menu switches to the list");
		await pick("Show reviewed");
		check(!!(await p.$(".pnr-day.is-reviewed")), "reviewed notes shown");
		await pick("One note per page");
		check(!(await p.$(".pnr-stream")) && await p.isVisible(".pnr-masthead") && await p.isVisible(".pnr-actions"), "and back to pages");
		await pick("Continuous list");
	} },
	{ name: "stream-daily", query: "&stream=open", only: (s) => s.width >= 900, run: async (p) => {
		check(!!(await p.$(".pnr-day.is-band")), "longer notes are listed");
		await p.evaluate(() => [...document.querySelectorAll(".pnr-chip")].find((b) => b.textContent.startsWith("Daily")).click());
		await p.waitForTimeout(400);
		check(!(await p.$(".pnr-day.is-band")) && !!(await p.$(".pnr-day")), "the Daily filter leaves them out");
	} },
	// One extra folder's notes in the list, picked from the chips or the filter panel, and back.
	{ name: "stream-folder", query: "&stream=open&garden=1", run: async (p) => {
		const pick = (t) => p.evaluate((x) => [...document.querySelectorAll(".pnr-chip, .pnr-seg")].find((b) => b.textContent.startsWith(x)).click(), t);
		const narrow = !!(await p.$(".pnr-view.is-narrow"));
		if (narrow) await p.click(".pnr-filter-toggle");
		await pick("Inbox");
		await p.waitForTimeout(400);
		const paths = () => p.evaluate(() => [...document.querySelectorAll(".pnr-day")].map((d) => d.dataset.path));
		check((await paths()).length > 3 && (await paths()).every((x) => x.startsWith("Inbox/")), "only that folder's notes");
		check(await p.evaluate(() => document.querySelector(".pnr-stream").textContent.includes("Something about a lighthouse")), "whole notes, prose too");
		await pick("All");
		await p.waitForTimeout(400);
		check((await paths()).every((x) => x.startsWith("Journal/")), "All goes back to the periodic notes");
		await pick("Inbox");
		await p.waitForTimeout(400);
		if (narrow) { await p.click(".pnr-filter-done"); await p.waitForTimeout(200); }
		const first = (await paths())[0];
		for (let i = 0; i < 2; i++) { await p.click(".pnr-day-mark >> nth=0"); await p.waitForTimeout(200); }
		check(await p.evaluate((x) => window.pnr.notes[x].includes("reviewed: true"), first), "its button marks that note reviewed");
	} },
	{ name: "stream-folder-jump", query: "&stream=open", only: (s) => s.width >= 900, run: async (p) => {
		await p.evaluate(() => [...document.querySelectorAll(".pnr-chip")].find((b) => b.textContent.startsWith("Inbox")).click());
		await p.waitForTimeout(400);
		await p.click(".pnr-queue .pnr-row >> nth=-1");
		await p.waitForTimeout(500);
		check(await p.evaluate(() => {
			const last = document.querySelector(".pnr-day:last-child");
			return Math.abs(last.getBoundingClientRect().top - document.querySelector(".pnr-main").getBoundingClientRect().top) < 2
				&& document.querySelector(".pnr-row.is-current").dataset.path === last.dataset.path;
		}), "the last card can be scrolled to");
	} },
	{ name: "stream-folder-panel", query: "&stream=open&nofilters=1", run: async (p) => {
		await p.click(".pnr-filter-toggle");
		await p.evaluate(() => [...document.querySelectorAll(".pnr-seg")].find((b) => b.textContent.startsWith("Call notes")).click());
		await p.waitForTimeout(400);
	} },
	// Some themes pad any pressed button like a full-size one.
	{ name: "pressed", query: "&stream=open", only: (s) => s.device === "desktop", run: async (p) => {
		await p.addStyleTag({ content: "button:not(button.clickable-icon):active { padding: 10px 12px 8px; }" });
		for (const sel of [".pnr-chip", ".pnr-folder-chip", ".pnr-type-pill", ".pnr-day-mark"]) {
			const size = async () => { const b = await p.locator(sel).first().boundingBox(); return `${b.width}x${b.height}`; };
			const was = await size();
			await p.hover(sel + " >> nth=0");
			await p.mouse.down();
			check(await size() === was, `${sel} keeps its size while pressed`);
			await p.mouse.move(5, 700);
			await p.mouse.up();
		}
	} },
	{ name: "nofilters", query: "&nofilters=1", only: (s) => s.width >= 900, run: async (p) => {
		check(!(await p.$(".pnr-chips")), "the filters are hidden");
	} },
	{ name: "nofilters-open", query: "&nofilters=1&stream=open", only: (s) => s.width >= 900, run: async (p) => {
		await p.click(".pnr-filter-toggle"); await p.waitForTimeout(300);
	} },
	// The week view: each layout, then behaviour that has broken before.
	{ name: "week-grid", query: "&week=1", run: async (p) => {
		await fillsTab(p);
		const d = await p.evaluate(() => {
			const c = document.querySelector(".pnr-week"), t = c.querySelector(".pnr-week-box.is-today"), top = c.querySelector(".pnr-week-top");
			return { one: c.classList.contains("cols-1"), scroll: c.scrollTop, max: c.scrollHeight - c.clientHeight,
				gap: t.getBoundingClientRect().top - top.getBoundingClientRect().bottom };
		});
		if (process.env.DEBUG) console.log(d);
		check(!d.one || d.gap < 40 || d.max - d.scroll < 2, "one column opens on today");
	} },
	{ name: "week-rows", query: "&week=1&wl=rows&lines=1", run: fillsTab },
	{ name: "week-navhidden", query: "&week=1&navhidden=1", only: (s) => s.device === "phone", run: fillsTab },
	{ name: "week-dragged", query: "&week=1&lines=1&sizes=1", only: (s) => s.width >= 560, run: fillsTab },
	{ name: "week-reset", query: "&week=1&lines=1&sizes=1", only: (s) => s.width >= 560, run: async (p) => {
		const shown = () => p.isVisible(".pnr-week-reset");
		check(await shown(), "dragged rows show the reset button");
		await p.click(".pnr-week-reset");
		await p.waitForTimeout(400);
		check(!(await shown()), "the reset button goes once it's used");
		const h = await p.evaluate(() => [...document.querySelectorAll(".pnr-week-box")].map((b) => b.offsetHeight));
		check(Math.max(...h) - Math.min(...h) < 2, "reset rows are even again");
		await fillsTab(p);
	} },
	{ name: "week-pages", query: "&week=1&wl=pages", only: (s) => s.width >= 900, run: fillsTab },
	{ name: "week-add", query: "&week=1", run: async (p) => {
		const input = ".pnr-week-input";
		const redraw = () => p.evaluate(() => window.pnr.week.draw());
		await p.evaluate(() => [...document.querySelectorAll(".pnr-week-box")].at(-1).querySelector(".pnr-week-outline").click());
		await p.waitForTimeout(200);
		check(await p.evaluate((s) => document.activeElement === document.querySelector(s), input), "+ Add puts the cursor in the field");
		// Typing while a redraw is under way keeps every letter and the cursor's place.
		await p.evaluate(async (s) => {
			const el = document.querySelector(s);
			let done = false;
			const drawing = window.pnr.week.draw().then(() => (done = true));
			// One letter at a time, at every step of the redraw.
			while (!done && el.isConnected) {
				el.value += "x";
				el.dispatchEvent(new Event("input"));
				window.typed = el.value;
				el.setSelectionRange(1, 1);
				await Promise.resolve();
			}
			await drawing;
		}, input);
		const typed = await p.evaluate(() => window.typed);
		check(typed.length > 3 && await p.inputValue(input) === typed, "a redraw keeps what was typed");
		check(await p.evaluate((s) => document.querySelector(s).selectionStart, input) === 1, "a redraw keeps the cursor's place");
		// A redraw while typing somewhere else leaves the cursor there.
		await p.evaluate(() => { const o = document.body.createEl("textarea"); o.id = "other"; o.focus(); });
		await redraw();
		check(await p.evaluate(() => document.activeElement.id) === "other", "a redraw doesn't take the cursor from another note");
		await p.evaluate(() => document.getElementById("other").remove());
		await p.focus(input);
		await p.keyboard.press("Enter");
		await p.waitForTimeout(500);
		check((await p.evaluate(() => window.pnr.notes[window.pnr.weekPath])).includes(`\t- [ ] ${typed}\n`), "Enter adds the item");
		check(await p.inputValue(input) === "", "the field is empty for the next item");
	} },
	{ name: "week-tick", query: "&week=1", run: async (p) => {
		await p.evaluate(() => [...document.querySelectorAll(".pnr-week-box li")].find((l) => l.textContent.includes("Clean the ice")).querySelector("input").click());
		await p.waitForTimeout(500);
		check((await p.evaluate(() => window.pnr.notes[window.pnr.weekPath])).includes("- [x] Clean the ice machine"), "ticking changes the note");
	} },
	{ name: "week-header", query: "&week=1", run: async (p) => {
		await p.click(".pnr-week-nav [aria-label='Open daily review']");
		check(await p.evaluate(() => window.pnr.reviewOpened), "the review button opens the review");
		const order = await p.evaluate(() => [...document.querySelectorAll(".pnr-week-nav button:not(.is-spare)")].map((b) => b.getAttribute("aria-label")).join());
		check(order === "Previous week,Next week,Layout,Open weekly note,Open daily review", "the heading's buttons are in order");
		const at = () => p.evaluate(() => document.querySelector(".pnr-week-nav [aria-label='Next week']").getBoundingClientRect().x);
		const here = await at();
		await p.evaluate(async () => { window.pnr.week.step(1); await new Promise((r) => setTimeout(r, 400)); });
		const next = await at();
		await p.evaluate(async () => { window.pnr.week.step(1); await new Promise((r) => setTimeout(r, 400)); });
		check(Math.abs(here - next) < 1 && Math.abs(next - (await at())) < 1, "the arrows stay put from week to week");
		await p.evaluate(async () => { window.pnr.week.step(-1); await new Promise((r) => setTimeout(r, 400)); });
		check(await p.evaluate(() => { const t = document.querySelector(".pnr-week-top"), c = t.closest(".pnr-week");
			return t.scrollWidth <= t.clientWidth + 1 && c.scrollWidth <= c.clientWidth; }), "the heading fits");
	} },
	{ name: "week-missing", query: "&week=missing", run: async (p) => {
		await p.click(".pnr-week-missing button");
		await p.waitForTimeout(500);
		check(!(await p.$(".pnr-week-missing")), "a week made in the Periodic Notes folder is found");
	} },
	{ name: "settings-week", query: "&settings=week", only: (s) => s.device === "desktop", run: async (p) => { await p.waitForTimeout(500); } },
	{ name: "settings-page", query: "&settings=page", only: (s) => s.device === "desktop", run: async (p) => { await p.waitForTimeout(500); } },
	{ name: "settings-extra", query: "&settings=extra", only: (s) => s.device !== "tablet", run: async (p) => { await p.waitForTimeout(500); } },
	{ name: "settings-notes", query: "&settings=notes", only: (s) => s.device === "desktop", run: async (p) => { await p.waitForTimeout(500); } },
	{ name: "scraps-pages-queue", layout: "pages", only: (s) => s.width < 900, run: async (p) => {
		await p.click(".pnr-queue-toggle");
		await p.waitForTimeout(300);
	} },
];

const filter = process.argv[2] ?? "";
let running = "";
function check(ok, what) {
	if (!ok) errors.push(`${running}: FAILED: ${what}`);
}
const themeQuery = (process.env.THEME ? `&css=${encodeURIComponent(process.env.THEME)}` : "")
	+ (process.env.BODY ? `&body=${encodeURIComponent(process.env.BODY)}` : "")
	+ (process.env.DARK ? "&theme=dark" : "");
const browser = await webkit.launch();
const errors = [];
for (const size of sizes) {
	for (const state of states) {
		const name = `${size.name}-${state.name}`;
		if (filter && !name.includes(filter)) continue;
		if (state.only && !state.only(size)) continue;
		running = name;
		const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale });
		page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
		page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && errors.push(`${name}: ${m.text()}`));
		const layout = state.layout ? `&layout=${state.layout}` : "";
		await page.goto(`${base}?device=${size.device}${themeQuery}${layout}${state.query ?? ""}`);
		try {
			await page.waitForFunction(() => window.pnrReady === true, null, { timeout: 10000 });
		} catch {
			errors.push(`${name}: the page never got ready`);
			await page.close();
			continue;
		}
		await page.waitForTimeout(300);
		try {
			await state.run(page);
		} catch (e) {
			errors.push(`${name}: ${e.message}`);
		}
		if (state.query?.includes("settings")) {
			// Settings: grow the window to the page's height (WebKit doesn't repaint a scrolled page here).
			const h = await page.evaluate(() => Math.ceil(document.querySelector(".pnr-harness-settings").getBoundingClientRect().height) + 40);
			await page.setViewportSize({ width: size.width, height: h });
			await page.waitForTimeout(300);
		}
		await page.screenshot({ path: join(shots, `${name}.png`) });
		console.log("saved", `dev/.local/shots/${name}.png`);
		await page.close();
	}
}
await browser.close();
server.close();
if (errors.length) {
	console.error("Page errors:\n" + errors.join("\n"));
	process.exit(1);
}
