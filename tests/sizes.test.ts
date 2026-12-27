import { describe, expect, it } from "vitest";
import { columnTemplate, mirrorPages, moveColumn, moveRow, rowTemplate } from "../src/core/sizes";

describe("grid sizes", () => {
	it("trades width between the two columns at a line", () => {
		expect(moveColumn([200, 200, 200], 0, 50, 90)).toEqual([250, 150, 200]);
		expect(moveColumn([200, 200], 0, 500, 90)).toEqual([310, 90]);
		expect(moveColumn([200, 200], 0, -500, 90)).toEqual([90, 310]);
	});
	it("changes only the row above the line", () => {
		expect(moveRow([300, 300], 0, 40, 80)).toEqual([340, 300]);
		expect(moveRow([300, 300], 1, -500, 80)).toEqual([300, 80]);
		expect(moveRow([60, 300], 0, -10, 80)).toEqual([60, 300]);
	});
	it("mirrors only the two-page widths", () => {
		expect(mirrorPages({ "pages-4": { cols: [6, 4], rows: [100] }, "grid-4": { cols: [1, 2] } }))
			.toEqual({ "pages-4": { cols: [4, 6], rows: [100] }, "grid-4": { cols: [1, 2] } });
	});
	it("writes grid templates", () => {
		expect(columnTemplate([250.4, 150])).toBe("minmax(0, 250fr) minmax(0, 150fr)");
		expect(rowTemplate([120.6, 80])).toBe("121px minmax(80px, 1fr)");
		expect(rowTemplate([400, 700])).toBe("400px minmax(260px, 1fr)");
		expect(rowTemplate([133, 219, 203])).toBe("133px 219px minmax(133px, 1fr)");
	});
});
