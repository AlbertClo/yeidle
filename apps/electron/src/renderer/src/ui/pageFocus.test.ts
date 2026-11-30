import { describe, expect, it } from 'vitest';
import { consumeInitialPageFocus, requestInitialPageFocus } from './pageFocus';

describe('pageFocus', () => {
    it('consumes a requested focus once for the matching page', () => {
        requestInitialPageFocus('page-1');

        expect(consumeInitialPageFocus('page-2')).toBe(false);
        expect(consumeInitialPageFocus('page-1')).toBe(true);
        expect(consumeInitialPageFocus('page-1')).toBe(false);
    });
});
