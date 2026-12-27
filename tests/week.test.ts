import { describe, expect, it } from "vitest";
import { connectionList, displayMarkdown, parseWeekNote } from "../src/core/week";

const note = [
	"---", "tags:", "  - weekly", "---", "# 2026-W52", "",
	"## Daily Notes", "",
	"- [[2026-12-21 Mon]]", "\t- [x] #task Check the Mail 🛫 2026-12-21 📅 2026-12-21 ✅ 2026-12-22",
	"- [[2026-12-22 Tue]]",
	"- [[2026-12-26 Sat]] ", "\t- [ ] Clean the ice machine", "\t\t- and descale", "",
	"## weekly planning", "",
	"- [ ] plan the week", "- bills [[2026-12-24 Thu]]:", "\t- detail", "",
	"## weekly outlinks", "```dataviewjs", "- [[2026-12-27 Sun]]", "```",
].join("\n");

describe("parseWeekNote", () => {
	const w = parseWeekNote(note, "Weekly Planning");
	it("reads each day with the lines under it", () => {
		expect([...w.days.keys()]).toEqual(["2026-12-21 Mon", "2026-12-22 Tue", "2026-12-26 Sat"]);
		expect(w.days.get("2026-12-22 Tue")!.lines).toEqual([]);
		expect(w.days.get("2026-12-26 Sat")!.lines.map((l) => [l.line, l.mark])).toEqual([[12, " "], [13, null]]);
	});
	it("takes the goals section, not the lists after it", () => {
		expect(w.goals.map((l) => l.line)).toEqual([17, 18, 19]);
	});
	it("keeps a day linked among the goals as a goal", () => {
		const again = parseWeekNote("- [[2026-12-22 Tue]]\n\t- a\n\n## goals\n- [[2026-12-22 Tue]]\n\t- b\n", "goals");
		expect(again.days.get("2026-12-22 Tue")!.lines.map((l) => l.line)).toEqual([1]);
		expect(again.goals.map((l) => l.line)).toEqual([4, 5]);
	});
	it("shows tasks without their dates and tag", () => {
		expect(displayMarkdown(w.days.get("2026-12-21 Mon")!.lines, "#task")).toBe("- [x] Check the Mail");
		expect(displayMarkdown(w.days.get("2026-12-26 Sat")!.lines, "#task")).toBe("- [ ] Clean the ice machine\n    - and descale");
	});
});

describe("connectionList", () => {
	it("reads quoted, unquoted and aliased links", () => {
		expect(connectionList(["[[a/Lexy Wyne|Lexy]]", [["Barry Chen"]], "Meg", ""])).toEqual(["a/Lexy Wyne", "Barry Chen", "Meg"]);
	});
});
