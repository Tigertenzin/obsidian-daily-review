import { describe, expect, it } from "vitest";
import { gardenTag, normalizeGardenPrefix } from "../src/core/garden";

describe("gardenTag", () => {
	it("splits the name and emoji", () => {
		expect(gardenTag(["#journal", "#garden/Sapling🌱"], "garden/")).toEqual({ tag: "garden/Sapling🌱", name: "Sapling", emoji: "🌱" });
	});
	it("takes the first match, ignoring case and the bare prefix", () => {
		expect(gardenTag(["#garden", "#Garden/Stone🪨", "#garden/Sprout🌷"], "#garden")?.name).toBe("Stone");
	});
	it("keeps multi-part emoji and works without one", () => {
		expect(gardenTag(["#garden/Grove🦉"], "garden")?.emoji).toBe("🦉");
		expect(gardenTag(["#garden/Heart❤️"], "garden")?.emoji).toBe("❤️");
		expect(gardenTag(["#garden/needs-work"], "garden")).toEqual({ tag: "garden/needs-work", name: "needs work", emoji: "" });
	});
	it("doesn't match other tags or an empty prefix", () => {
		expect(gardenTag(["#gardening/x", "#gardenx"], "garden")).toBeNull();
		expect(gardenTag(["#garden/x"], "  ")).toBeNull();
	});
	it("normalizes prefixes", () => {
		expect(normalizeGardenPrefix("#Garden//")).toBe("garden/");
	});
});
