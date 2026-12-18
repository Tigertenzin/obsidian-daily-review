/** Where a note's banner property points: a web address, or a link or path to a vault file. */
export type BannerTarget = { url: string } | { link: string };

/**
 * Reads a banner property value. Takes a plain path (`folder/image.png`), a wikilink with or
 * without `!` (`![[image.png]]`, `[[../folder/image.png|alt]]`), a markdown image
 * (`![](folder/image.png)`), or an http(s) address. A list uses its first entry.
 */
export function parseBanner(value: unknown): BannerTarget | null {
	if (Array.isArray(value)) value = value[0];
	if (typeof value !== "string") return null;
	let s = value.trim();
	if (!s) return null;
	const md = /^!?\[[^\]]*\]\(\s*<?([^)>]+?)>?\s*\)$/.exec(s);
	if (md) s = md[1].trim();
	else {
		const wiki = /^!?\[\[([^\]]+)\]\]$/.exec(s);
		if (wiki) s = wiki[1].split("|")[0].trim();
	}
	if (/^https?:\/\//i.test(s)) return { url: s };
	// Template code left unrendered (`<% ... %>`) is no path.
	if (/[<>]/.test(s)) return null;
	const link = s.split("#")[0].trim();
	if (!link) return null;
	try {
		return { link: decodeURI(link) };
	} catch {
		return { link };
	}
}

/** A `./` or `../` path, joined onto the folder of the note it's in. Null for other paths. */
export function resolveRelative(link: string, notePath: string): string | null {
	if (!/^\.\.?\//.test(link)) return null;
	const parts = notePath.split("/").slice(0, -1);
	for (const p of link.split("/")) {
		if (p === "" || p === ".") continue;
		if (p === "..") {
			if (parts.length === 0) return null;
			parts.pop();
		} else parts.push(p);
	}
	return parts.join("/");
}

/** A CSS custom property name from what's typed in settings: `hr-crest-mask` → `--hr-crest-mask`. */
export function cssVarName(input: string): string {
	const s = input.trim().replace(/^var\(\s*/, "").replace(/\s*\)$/, "").replace(/^-*/, "");
	return /^[A-Za-z0-9_-]+$/.test(s) ? `--${s}` : "";
}
