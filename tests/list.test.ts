import { describe, expect, it } from "vitest";
import { listOf, ListOptions } from "../src/core/list";
import { analyzeNote } from "../src/core/parse";
import { example } from "./fixtures";

const S = example();
const list = (md: string, opts: Partial<ListOptions> = {}) => listOf(analyzeNote(md, "x", S), S, { openOnly: true, ...opts });

const NOTE = `# Title
Some prose.
## Work Log
- [ ] open
	- a detail
	- [x] done under it
- [x] done
	- its detail
	- [ ] open under done
### Later
- plain
## Fun
- [x] ran
- just a thought

A paragraph.
`;

describe("lists for the continuous view", () => {
	it("keeps open items, what they sit under, and their plain sub-points", () => {
		const l = list(NOTE);
		expect(l.text).toBe("## Work Log\n\n- [ ] open\n\t- a detail\n- [x] done\n\t- [ ] open under done");
		expect(l.items.map((i) => i.text)).toEqual(["open", "done", "open under done"]);
	});
	it("shows every list item, without prose or empty headings, when asked", () => {
		const l = list(NOTE, { openOnly: false });
		expect(l.text).toContain("### Later\n\n- plain");
		expect(l.text).toContain("- just a thought");
		expect(l.text).not.toMatch(/prose|paragraph|Title/);
		expect(l.items).toHaveLength(5);
	});
	it("shows only the types asked for", () => {
		expect(list(NOTE, { openOnly: false, showType: (t) => t === "fun" }).text).toBe("## Fun\n\n- [x] ran\n- just a thought");
	});
	it("keeps an item just checked off", () => {
		expect(list(NOTE, { keep: (i) => i.text === "ran" }).text).toContain("## Fun\n\n- [x] ran");
	});
	it("moves indented and quoted lists out to the margin", () => {
		expect(list("## Fun\n\t- [x] a\n\n\t- [ ] b\n\t\t- [ ] c").text).toBe("## Fun\n\n- [ ] b\n\t- [ ] c");
		expect(list("> [!todo] Call\n> - [ ] a\n>   - b").text).toBe("- [ ] a\n  - b");
		expect(list("- [ ] z\n> [!todo] Call\n> - [ ] a\n> [!note] Next\n> text\n- [ ] y").text).toBe("- [ ] z\n- [ ] a\n- [ ] y");
		expect(list("- [ ] z\n  > said").text).toBe("- [ ] z\n  > said");
	});
	it("carries text and code that belongs to an item, and drops what doesn't", () => {
		const l = list("- [ ] a\n  more\n\n  ```sh\n  # not a heading\n  - [ ] not an item\n  ```\n- [x] b\n  gone\n\nend\n```\n- [ ] code\n```\n- [ ] c");
		expect(l.text).toBe("- [ ] a\n  more\n\n  ```sh\n  # not a heading\n  - [ ] not an item\n  ```\n- [ ] c");
		expect(l.items.map((i) => i.text)).toEqual(["a", "c"]);
	});
	it("ends a list at a rule", () => {
		expect(list("- [ ] a\n---\ntext").text).toBe("- [ ] a");
	});
});
