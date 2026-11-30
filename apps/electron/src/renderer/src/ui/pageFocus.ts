let pendingPageFocusId: string | null = null;

export function requestInitialPageFocus(pageId: string): void {
    pendingPageFocusId = pageId;
}

export function consumeInitialPageFocus(pageId: string): boolean {
    if (pendingPageFocusId !== pageId) {
        return false;
    }

    pendingPageFocusId = null;

    return true;
}
