import { App, moment, normalizePath, TFile } from "obsidian";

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

/** The core template placeholders, which Templater leaves alone. */
export function fillPlaceholders(text: string, title: string, now = moment()): string {
	return text.replace(/\{\{\s*(date|time|title)\s*(?::([^}]*))?\}\}/gi, (_, what: string, format?: string) => {
		const w = what.toLowerCase();
		if (w === "title") return title;
		if (w === "time") return now.format(format?.trim() || "HH:mm");
		// As Periodic Notes does it, {{date}} is the note's own name unless a format is given.
		return format?.trim() ? now.format(format.trim()) : title;
	});
}

/** Make the note, running its template through Templater when that's installed. Never overwrites. */
export async function createNote(app: App, name: string, config: { template: string; folder: string }): Promise<TFile> {
	const { folder, template } = config;
	const path = normalizePath(folder ? `${folder}/${name}.md` : `${name}.md`);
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
		await app.vault.process(file, (data) => fillPlaceholders(data, name));
		return file;
	}

	const text = source ? await app.vault.read(source) : "";
	if (text.includes("<%")) throw new Error("This template needs the Templater plugin turned on.");
	return app.vault.create(path, fillPlaceholders(text, name));
}
