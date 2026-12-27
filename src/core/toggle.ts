import { App, Notice, TFile } from "obsidian";
import { withMark } from "./parse";

export interface TasksApi {
	executeToggleTaskDoneCommand(line: string, path: string): string;
	/** Tasks' edit window, filled in from a line. Resolves to "" if it's cancelled. */
	editTaskLineModal?(line: string): Promise<string>;
}

export function tasksApi(app: App): TasksApi | null {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const plugins = (app as any).plugins;
	const tasks = plugins?.enabledPlugins?.has("obsidian-tasks-plugin") ? plugins.plugins["obsidian-tasks-plugin"] : null;
	const api = tasks?.apiV1;
	return api && typeof api.executeToggleTaskDoneCommand === "function" ? api : null;
}

/**
 * Replace one line of a file, only if it still reads as `raw`. Returns "stale" when it
 * doesn't, so the caller can redraw.
 */
export async function toggleLine(
	app: App, file: TFile, line: number, raw: string, newMark: string, api: TasksApi | null,
): Promise<"done" | "stale" | "failed"> {
	let stale = false;
	try {
		await app.vault.process(file, (data) => {
			const parts = data.split(/(\r?\n)/);
			const idx = line * 2;
			if (parts[idx] !== raw) {
				stale = true;
				return data;
			}
			const eol = parts[1] ?? "\n";
			const replaced = api ? api.executeToggleTaskDoneCommand(raw, file.path) : withMark(raw, newMark);
			parts[idx] = replaced.replace(/\r?\n$/, "").replace(/\r?\n/g, eol);
			return parts.join("");
		});
	} catch (err) {
		console.error("Periodic Note Review: couldn't update the item", err);
		new Notice("Couldn't update that item. See the console for details.");
		return "failed";
	}
	return stale ? "stale" : "done";
}
