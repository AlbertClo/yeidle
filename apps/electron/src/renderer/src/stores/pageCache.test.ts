import { beforeEach, describe, expect, it } from 'vitest';

import type { Node } from '@/types/node';

import {
    clearPageCache,
    getCachedPage,
    invalidateCachedPage,
    invalidateInactiveCachedPages,
    markCachedPageActive,
    markCachedPageInactive,
    setCachedPage,
} from './pageCache';

const children: Node[] = [];

beforeEach(() => {
    for (const pageId of ['page-1', 'page-2']) {
        markCachedPageInactive(pageId);
        invalidateCachedPage(pageId);
    }
});

describe('remote page cache invalidation', () => {
    it('invalidates a remotely changed page while its editor is closed', () => {
        setCachedPage('page-1', 'old title', children);

        invalidateInactiveCachedPages(['page-1']);

        expect(getCachedPage('page-1')).toBeUndefined();
    });

    it('keeps pages whose documents did not change', () => {
        setCachedPage('page-1', 'kept', children);

        invalidateInactiveCachedPages(['page-2']);

        expect(getCachedPage('page-1')?.title).toBe('kept');
    });

    it('preserves the active editor cache for live merging', () => {
        setCachedPage('page-1', 'local title', children);
        markCachedPageActive('page-1');

        invalidateInactiveCachedPages(['page-1']);

        expect(getCachedPage('page-1')?.title).toBe('local title');
    });

    it('invalidates every inactive page when anything may have changed', () => {
        setCachedPage('page-1', 'stale', children);
        setCachedPage('page-2', 'active', children);
        markCachedPageActive('page-2');

        invalidateInactiveCachedPages(null);

        expect(getCachedPage('page-1')).toBeUndefined();
        expect(getCachedPage('page-2')?.title).toBe('active');
    });

    it('clears both active and inactive pages on workspace switch', () => {
        setCachedPage('page-1', 'one', children);
        setCachedPage('page-2', 'two', children);
        markCachedPageActive('page-2');

        clearPageCache();

        expect(getCachedPage('page-1')).toBeUndefined();
        expect(getCachedPage('page-2')).toBeUndefined();
    });
});
