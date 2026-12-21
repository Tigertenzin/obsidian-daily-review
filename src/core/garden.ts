/** A garden status read from a note's tags, such as #garden/Sapling🌱. */
export interface GardenTag {
	/** The tag without "#". */
	tag: string;
	/** The part after the prefix with its emoji taken out, e.g. "Sapling". */
	name: string;
	/** The emoji in the tag, e.g. "🌱"; empty when it has none. */
	emoji: string;
}

const EMOJI = /\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier}|‍\p{Extended_Pictographic}️?)*/gu;

/** Normalizes a prefix like "#Garden" or "garden/" to "garden/". Empty stays empty. */
export function normalizeGardenPrefix(prefix: string): string {
	const p = prefix.trim().replace(/^#/, "").replace(/\/+$/, "");
	return p ? p.toLowerCase() + "/" : "";
}

/**
 * The first tag under `prefix` (frontmatter tags come first in `tags`), split into its name and
 * emoji. Null when no tag has the prefix.
 */
export function gardenTag(tags: string[], prefix: string): GardenTag | null {
	const p = normalizeGardenPrefix(prefix);
	if (!p) return null;
	for (const raw of tags) {
		const tag = raw.trim().replace(/^#/, "");
		if (!tag.toLowerCase().startsWith(p) || tag.length === p.length) continue;
		const rest = tag.slice(p.length);
		const emoji = (rest.match(EMOJI) ?? []).join("");
		const name = rest.replace(EMOJI, "").replace(/[-_]+/g, " ").trim() || rest;
		return { tag, name, emoji };
	}
	return null;
}
