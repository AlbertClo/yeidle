import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { updatePageMeta } from '@yeidle/core/loro/pageMeta';

import {
    clearSessions,
    DocumentSession,
    sendAllSessions,
} from './documentSession';

describe('DocumentSession workspace isolation', () => {
    beforeEach(() => {
        clearSessions();
        vi.restoreAllMocks();
    });

    afterEach(() => {
        clearSessions();
    });

    it('sends its workspace_id with updates and stops sending after clearSessions()', async () => {
        const fetchMock = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValue(
                new Response(JSON.stringify({ seq: 1 }), { status: 200 }),
            );

        const session = DocumentSession.fromState({
            id: 'page-1',
            workspace_id: 'ws-a',
            snapshot: null,
            updates: [],
            seq: 0,
        });

        session.change((doc) => updatePageMeta(doc, { title: 'In A' }));
        await sendAllSessions();

        expect(fetchMock).toHaveBeenCalledOnce();
        const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
        expect(body.workspace_id).toBe('ws-a');

        clearSessions();
        expect(DocumentSession.cached('page-1')).toBeNull();

        // A stale component unmounting after workspace switch cannot push into the new workspace
        expect(
            session.change((doc) => updatePageMeta(doc, { title: 'Stale' })),
        ).toBe(false);
        expect(await session.send()).toBe(false);
        expect(await session.fetchUpdates()).toBeNull();
        expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('detaches when the server rejects an update with 409 Conflict', async () => {
        const fetchMock = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValue(
                new Response(
                    JSON.stringify({
                        message: 'The active workspace changed.',
                    }),
                    { status: 409 },
                ),
            );

        const session = DocumentSession.fromState({
            id: 'page-2',
            workspace_id: 'ws-a',
            snapshot: null,
            updates: [],
            seq: 0,
        });

        session.change((doc) => updatePageMeta(doc, { title: 'Race' }));
        expect(await session.send()).toBe(false);
        expect(fetchMock).toHaveBeenCalledOnce();

        // Detached: further sends and pulls do not hit the server
        expect(await session.send()).toBe(false);
        expect(await session.fetchUpdates()).toBeNull();
        expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('replaces a cached session when opened under another workspace', () => {
        const first = DocumentSession.fromState({
            id: 'shared-id',
            workspace_id: 'ws-a',
            snapshot: null,
            updates: [],
            seq: 1,
        });
        const second = DocumentSession.fromState({
            id: 'shared-id',
            workspace_id: 'ws-b',
            snapshot: null,
            updates: [],
            seq: 0,
        });

        expect(second).not.toBe(first);
        expect(second.workspaceId).toBe('ws-b');
        expect(
            first.change((doc) => updatePageMeta(doc, { title: 'Ignored' })),
        ).toBe(false);
    });
});
