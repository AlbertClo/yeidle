import { describe, expect, it, vi } from 'vitest';

import { createMediaUrlCache } from './mediaUrls';

describe('createMediaUrlCache', () => {
    it('does not cache failed fetches so a later retry succeeds', async () => {
        let attempts = 0;
        const cache = createMediaUrlCache({
            fetchBlob: async () => {
                attempts++;

                if (attempts === 1) {
                    throw new Error('HTTP 503');
                }

                return new Blob(['ok']);
            },
            createObjectURL: () => `blob:ok-${attempts}`,
            revokeObjectURL: vi.fn(),
        });

        await expect(cache.load('/api/media/1')).rejects.toThrow('HTTP 503');
        await expect(cache.load('/api/media/1')).resolves.toBe('blob:ok-2');
        expect(attempts).toBe(2);
    });

    it('evicts least-recently-used unused URLs and revokes them', async () => {
        let counter = 0;
        const revoked: string[] = [];
        const inUse = new Set<string>(['/api/media/1']);
        const cache = createMediaUrlCache({
            maxEntries: 2,
            fetchBlob: async () => new Blob(['img']),
            isInUse: (path) => inUse.has(path),
            createObjectURL: () => `blob:${++counter}`,
            revokeObjectURL: (url) => revoked.push(url),
        });

        const url1 = await cache.load('/api/media/1');
        const url2 = await cache.load('/api/media/2');
        const url3 = await cache.load('/api/media/3');

        expect([url1, url2, url3]).toEqual(['blob:1', 'blob:2', 'blob:3']);
        // /api/media/1 is still in use, so /api/media/2 is evicted and revoked instead
        expect(revoked).toEqual(['blob:2']);
    });

    it('revokes cached URLs and discards in-flight loads when cleared', async () => {
        const revoked: string[] = [];
        let finishFetch!: (blob: Blob) => void;
        let counter = 0;
        const cache = createMediaUrlCache({
            fetchBlob: (path) =>
                path === '/api/media/slow'
                    ? new Promise<Blob>((resolve) => {
                          finishFetch = resolve;
                      })
                    : Promise.resolve(new Blob(['fast'])),
            createObjectURL: () => `blob:${++counter}`,
            revokeObjectURL: (url) => revoked.push(url),
        });

        await cache.load('/api/media/fast');
        const inflight = cache.load('/api/media/slow');

        cache.clear();
        expect(revoked).toEqual(['blob:1']);

        finishFetch(new Blob(['stale']));
        await expect(inflight).rejects.toThrow(/Workspace changed/);
        expect(revoked).toEqual(['blob:1', 'blob:2']);
    });
});
