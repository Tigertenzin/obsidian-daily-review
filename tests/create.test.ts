import { describe, expect, it } from "vitest";
import { App, TFile } from "obsidian";
import { fillPlaceholders, noteConfig } from "../src/core/create";

const app = (periodic?: object, core?: object) => ({
	plugins: { plugins: periodic ? { "periodic-notes": { settings: periodic } } : {} },
	internalPlugins: { getPluginById: () => core ? { instance: { options: core } } : undefined },
}) as unknown as App;

describe("noteConfig", () => {
	it("follows Periodic Notes, then Daily notes, then the review folder", () => {
		const p = { weekly: { enabled: true, template: "week", folder: "W/" } };
		expect(noteConfig(app(p), "weekly", "", "Notes")).toEqual({ template: "week", folder: "W" });
		expect(noteConfig(app(undefined, { template: "t/day", folder: "D" }), "daily", "", "Notes")).toEqual({ template: "t/day", folder: "D" });
		expect(noteConfig(app(), "weekly", "", "Notes")).toEqual({ template: "", folder: "Notes" });
	});
	it("prefers the template set in this plugin", () => {
		const p = { weekly: { enabled: true, template: "week" } };
		expect(noteConfig(app(p), "weekly", "mine", "").template).toBe("mine");
	});
});

describe("fillPlaceholders", () => {
	it("uses the note's name for title and date", () => {
		expect(fillPlaceholders("# {{date}} / {{ title }}", "2026-12-28 Mon")).toBe("# 2026-12-28 Mon / 2026-12-28 Mon");
	});
});
