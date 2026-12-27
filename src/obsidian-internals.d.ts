import "obsidian";

/**
 * Members Obsidian's views really have but its published types leave out. Declaring them
 * makes the compiler refuse a view that reuses one of these names by accident, which
 * silently replaces Obsidian's own (it happened with `actionsEl` and with `open`).
 */
declare module "obsidian" {
	interface View {
		open(containerEl: HTMLElement): Promise<void>;
		close(): Promise<void>;
		handleCopy(evt: ClipboardEvent): void;
		handleCut(evt: ClipboardEvent): void;
		handlePaste(evt: ClipboardEvent): void;
		onHeaderMenu(menu: Menu): void;
		onTabMenu(menu: Menu): void;
		getSideTooltipPlacement(): string | undefined;
	}
	interface ItemView {
		actionsEl: HTMLElement;
		headerEl: HTMLElement;
		titleEl: HTMLElement;
		titleContainerEl: HTMLElement;
		titleParentEl: HTMLElement;
		backButtonEl: HTMLElement;
		forwardButtonEl: HTMLElement;
		moreOptionsButtonEl: HTMLElement;
		canDropAnywhere: boolean;
		updateNavButtons(): void;
		handleDrop(evt: DragEvent, draggable: unknown, dragging: boolean): unknown;
		onGroupChange(): void;
		onMoreOptions(evt: MouseEvent): void;
		onMoreOptionsMenu(menu: Menu): void;
	}
}
