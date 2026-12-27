/** Writing new items into a weekly note: pure text in, text out. */
import { parseWeekNote } from "./week";

export type ItemKind = "task" | "checkbox" | "bullet";

export interface NewItem {
	kind: ItemKind;
	text: string;
	/** Tasks' global filter, put in front of a task. */
	taskTag: string;
	/** YYYY-MM-DD. Set as ➕ on a task when given. */
	created?: string;
	/** YYYY-MM-DD. Set as 🛫 and 📅 on a task when given. */
	date?: string;
}

/** The markdown for a new item, without indent. Dates the text already has aren't repeated. */
export function formatItem({ kind, text, taskTag, created, date }: NewItem): string {
	const body = text.replace(/\s*[\r\n]+\s*/g, " ").trim();
	if (kind === "bullet") return `- ${body}`;
	if (kind === "checkbox") return `- [ ] ${body}`;
	const tag = taskTag.trim();
	const parts = ["- [ ]"];
	if (tag && !body.split(/\s+/).includes(tag)) parts.push(tag);
	parts.push(body);
	if (created && !body.includes("➕")) parts.push(`➕ ${created}`);
	if (date && !body.includes("🛫")) parts.push(`🛫 ${date}`);
	if (date && !body.includes("📅")) parts.push(`📅 ${date}`);
	return parts.join(" ");
}


function insert(text: string, at: number, added: string[]): string {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = text.split(/\r?\n/);
	lines.splice(at, 0, ...added);
	return lines.join(eol);
}

/** Append `lines` as a new section at the end of the note. */
function appendSection(text: string, heading: string, added: string[]): string {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	return `${text.replace(/\s+$/, "")}${eol}${eol}## ${heading}${eol}${eol}${added.join(eol)}${eol}`;
}

/**
 * Put `item` under the day named `name`, after what's already there. A day that isn't
 * listed yet is added in date order; `names` is the week's seven day names.
 */
export function addToDay(text: string, name: string, names: string[], item: string): string {
	const { days } = parseWeekNote(text, "");
	const day = days.get(name);
	if (day) {
		const last = day.lines.length ? day.lines[day.lines.length - 1].line : day.line;
		// Match the indent of the day's first line, so the new one is its sibling.
		const indent = day.lines[0] ? /^[ \t]*/.exec(day.lines[0].raw)![0] : "\t";
		return insert(text, last + 1, [indent + item]);
	}
	const added = [`- [[${name}]]`, `\t${item}`];
	const want = names.indexOf(name);
	const listed = names.map((n, i) => ({ i, block: days.get(n) })).filter((x) => x.block);
	const next = listed.find((x) => x.i > want);
	if (next) return insert(text, next.block!.line, added);
	const prev = listed.pop()?.block;
	if (prev) {
		const last = prev.lines.length ? prev.lines[prev.lines.length - 1].line : prev.line;
		return insert(text, last + 1, added);
	}
	const lines = text.split(/\r?\n/);
	const heading = lines.findIndex((l) => /^#{1,6}[ \t]+daily notes[ \t]*$/i.test(l));
	return heading >= 0 ? insert(text, heading + 1, ["", ...added]) : appendSection(text, "Daily Notes", added);
}

/** Put `item` at the end of the list under `heading`, adding the heading if it's missing. */
export function addToSection(text: string, heading: string, item: string): string {
	const { goals } = parseWeekNote(text, heading);
	if (goals.length) return insert(text, goals[goals.length - 1].line + 1, [item]);
	const want = heading.trim().toLowerCase();
	const lines = text.split(/\r?\n/);
	const at = lines.findIndex((l) => /^#{1,6}[ \t]+/.test(l) && l.replace(/^#+[ \t]+|[ \t#]+$/g, "").toLowerCase() === want);
	return at >= 0 ? insert(text, at + 1, ["", item]) : appendSection(text, heading.trim(), [item]);
}

