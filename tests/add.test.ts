import { describe, expect, it } from "vitest";
import { addToDay, addToSection, formatItem } from "../src/core/add";

const names = ["2026-12-21 Mon", "2026-12-22 Tue", "2026-12-23 Wed"];
const note = "## Daily Notes\n\n- [[2026-12-21 Mon]]\n\t- [ ] a\n\t\t- deeper\n- [[2026-12-23 Wed]] \n\n## weekly planning\n\n- [ ] goal\n\t- detail\n\n## end\n";

describe("formatItem", () => {
	it("writes a task the way Tasks orders its dates", () => {
		expect(formatItem({ kind: "task", text: " Call ", taskTag: "#task", created: "2026-12-26", date: "2026-12-27" }))
			.toBe("- [ ] #task Call ➕ 2026-12-26 🛫 2026-12-27 📅 2026-12-27");
	});
	it("keeps a tag and date typed by hand", () => {
		expect(formatItem({ kind: "task", text: "#task x 📅 2027-01-02", taskTag: "#task", date: "2026-12-27" }))
			.toBe("- [ ] #task x 📅 2027-01-02 🛫 2026-12-27");
	});
	it("writes plain items on one line", () => {
		expect(formatItem({ kind: "bullet", text: "a\nb", taskTag: "#task" })).toBe("- a b");
		expect(formatItem({ kind: "checkbox", text: "c", taskTag: "#task" })).toBe("- [ ] c");
	});
});

describe("addToDay", () => {
	const lines = (s: string) => s.split("\n");
	it("adds after the day's nested lines, as a direct child", () => {
		expect(lines(addToDay(note, names[0], names, "- new")).slice(2, 6)).toEqual(["- [[2026-12-21 Mon]]", "\t- [ ] a", "\t\t- deeper", "\t- new"]);
	});
	it("indents the first line under an empty day", () => {
		expect(addToDay(note, names[2], names, "- new")).toContain("- [[2026-12-23 Wed]] \n\t- new\n");
	});
	it("adds a missing day in date order", () => {
		expect(addToDay(note, names[1], names, "- new")).toContain("\t\t- deeper\n- [[2026-12-22 Tue]]\n\t- new\n- [[2026-12-23 Wed]]");
	});
	it("starts a day list in a note without one, keeping CRLF", () => {
		expect(addToDay("# x\r\n", names[0], names, "- new")).toBe("# x\r\n\r\n## Daily Notes\r\n\r\n- [[2026-12-21 Mon]]\r\n\t- new\r\n");
	});
});

describe("addToSection", () => {
	it("adds a top-level line at the end of the section", () => {
		expect(addToSection(note, "weekly planning", "- new")).toContain("\t- detail\n- new\n\n## end");
	});
	it("adds the heading when it's missing", () => {
		expect(addToSection("# x\n", "weekly planning", "- new")).toBe("# x\n\n## weekly planning\n\n- new\n");
	});
});
