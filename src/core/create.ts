import { App, moment, normalizePath, TFile } from "obsidian";

type Moment = import("moment").Moment;

export type CreateKind = "daily" | "weekly";

interface PeriodConfig { template?: string; folder?: string; enabled?: boolean }
interface Templater {
	create_new_note_from_template(template: TFile, folder: unknown, filename: string, open: boolean): Promise<TFile | undefined>;
}
/** Parts of other plugins that Obsidian's types don't cover. */
interface Others {
	plugins?: { plugins?: Record<string, { settings?: Record<string, PeriodConfig>; templater?: Templater } | undefined> };
	internalPlugins?: { getPluginById?: (id: string) => { instance?: { options?: PeriodConfig } } | undefined };
}

/** Where this kind of note goes and what it's made from, as Periodic Notes or Daily notes have it. */
export function noteConfig(app: App, kind: CreateKind, override: string, fallbackFolder: string) {
	const others = app as unknown as Others;
	const periodic = others.plugins?.plugins?.["periodic-notes"]?.settings?.[kind];
	const own = periodic?.enabled ? periodic : undefined;
	const core = kind === "daily" ? others.internalPlugins?.getPluginById?.("daily-notes")?.instance?.options : undefined;
	const clean = (s?: string) => (s ?? "").trim().replace(/^\/+|\/+$/g, "");
	return {
		template: override.trim() || own?.template?.trim() || core?.template?.trim() || "",
		folder: clean(own?.folder) || clean(core?.folder) || clean(fallbackFolder),
	};
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/**
 * The template placeholders Periodic Notes and Daily notes fill, which Templater leaves alone.
 * Dates are the note's own (`date`: the day, or the week's first day), not the day it's made.
 */
export function fillPlaceholders(text: string, title: string, date: Moment, titleFormat: string, now = moment()): string {
	const own = date.clone().set({ hour: now.hour(), minute: now.minute(), second: now.second() });
	return text
		.replace(/\{\{\s*(date|time|title)\s*(?:([+-]\d+)([yqmwdhs]))?\s*(?::([^}]*))?\}\}/gi,
			(_, what: string, by?: string, unit?: string, format?: string) => {
				const w = what.toLowerCase();
				if (w === "title") return title;
				const f = format?.trim();
				if (!by && !f) return w === "time" ? now.format("HH:mm") : title;
				const at = by ? own.clone().add(Number(by), unit as "d") : own;
				return at.format(f || (w === "time" ? "HH:mm" : titleFormat));
			})
		.replace(/\{\{\s*(yesterday|tomorrow)\s*\}\}/gi, (_, what: string) =>
			date.clone().add(what.toLowerCase() === "tomorrow" ? 1 : -1, "day").format(titleFormat))
		.replace(/\{\{\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\s*:([^}]*)\}\}/gi, (_, day: string, format: string) =>
			date.clone().add((WEEKDAYS.indexOf(day.toLowerCase()) - date.day() + 7) % 7, "days").format(format.trim()));
}

/** Where a note of this name goes. */
export const notePath = (name: string, folder: string) => normalizePath(folder ? `${folder}/${name}.md` : `${name}.md`);

/** Make the note, running its template through Templater when that's installed. Never overwrites. */
export async function createNote(
	app: App, name: string, config: { template: string; folder: string }, date: Moment, titleFormat: string,
): Promise<TFile> {
	const { folder, template } = config;
	const path = notePath(name, folder);
	const existing = app.vault.getAbstractFileByPath(path);
	if (existing instanceof TFile) return existing;

	let source: TFile | null = null;
	if (template) {
		source = app.metadataCache.getFirstLinkpathDest(template.replace(/\.md$/i, ""), "");
		if (!source) throw new Error(`Template not found: ${template}`);
	}
	if (folder && !app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);

	const templater = (app as unknown as Others).plugins?.plugins?.["templater-obsidian"]?.templater;
	if (source && templater) {
		const parent = folder ? app.vault.getAbstractFileByPath(folder) : app.vault.getRoot();
		const file = await templater.create_new_note_from_template(source, parent, name, false);
		if (!file) throw new Error("Templater couldn't run the template.");
		await app.vault.process(file, (data) => fillPlaceholders(data, name, date, titleFormat));
		return file;
	}

	const text = source ? await app.vault.read(source) : "";
	if (text.includes("<%")) throw new Error("This template needs the Templater plugin turned on.");
	return app.vault.create(path, fillPlaceholders(text, name, date, titleFormat));
}
