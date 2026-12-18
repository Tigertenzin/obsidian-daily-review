import { describe, expect, it } from "vitest";
import { cssVarName, parseBanner, resolveRelative } from "../src/core/banner";

describe("parseBanner", () => {
	it("reads plain paths, links, embeds and markdown images", () => {
		expect(parseBanner("attachments/day.gif")).toEqual({ link: "attachments/day.gif" });
		expect(parseBanner("![[attachments/day.gif]]")).toEqual({ link: "attachments/day.gif" });
		expect(parseBanner("[[../Utilities/day.png|alt]]")).toEqual({ link: "../Utilities/day.png" });
		expect(parseBanner("![alt](images/a%20b.png)")).toEqual({ link: "images/a b.png" });
		expect(parseBanner(["first.png", "second.png"])).toEqual({ link: "first.png" });
	});
	it("keeps web addresses", () => {
		expect(parseBanner("https://example.com/a.png?w=1")).toEqual({ url: "https://example.com/a.png?w=1" });
	});
	it("ignores empty values and unrendered template code", () => {
		expect(parseBanner("")).toBeNull();
		expect(parseBanner(null)).toBeNull();
		expect(parseBanner(42)).toBeNull();
		expect(parseBanner("![[x/<% tp.date.now() %>.png]]")).toBeNull();
	});
});

describe("resolveRelative", () => {
	it("joins ./ and ../ onto the note's folder", () => {
		expect(resolveRelative("../Utilities/a.png", "Daily/2026/note.md")).toBe("Daily/Utilities/a.png");
		expect(resolveRelative("./a.png", "Daily/note.md")).toBe("Daily/a.png");
		expect(resolveRelative("../a.png", "Daily/note.md")).toBe("a.png");
	});
	it("leaves other paths and paths above the vault alone", () => {
		expect(resolveRelative("Utilities/a.png", "Daily/note.md")).toBeNull();
		expect(resolveRelative("../../a.png", "Daily/note.md")).toBeNull();
	});
});

describe("cssVarName", () => {
	it("accepts names with or without dashes or var()", () => {
		expect(cssVarName("--hr-crest-mask")).toBe("--hr-crest-mask");
		expect(cssVarName("hr-crest-mask")).toBe("--hr-crest-mask");
		expect(cssVarName("var(--x)")).toBe("--x");
		expect(cssVarName("")).toBe("");
		expect(cssVarName("bad name;")).toBe("");
	});
});
