import {
    CLOUD,
    fakeRelay,
    signInDevice,
    WORKSPACE,
} from '@yeidle/core/app/cloud/fakeCloud';
import { cloudFor } from '@yeidle/core/app/cloud/index';
import { testContext } from '@yeidle/core/app/testing';
import { createPage } from '@yeidle/core/documents/testing';
import { uuidv7 } from '@yeidle/core/support/ids';
import { afterEach, describe, expect, it } from 'vitest';

import { accountBackupValue, recoverFromEviction } from './recovery';

const cleanups: (() => void)[] = [];

afterEach(() => {
    while (cleanups.length > 0) {
        cleanups.pop()!();
    }
});

describe('accountBackupValue', () => {
    it('returns the JSON when signed in and null when signed out or malformed', () => {
        const signedIn = JSON.stringify({
            version: 1,
            account: { token: 'tok', user: { id: '1' } },
            pending: null,
        });
        const signedOut = JSON.stringify({
            version: 1,
            account: null,
            pending: null,
        });

        expect(accountBackupValue(signedIn)).toBe(signedIn);
        expect(accountBackupValue(signedOut)).toBeNull();
        expect(accountBackupValue('not-json')).toBeNull();
    });
});

describe('recoverFromEviction', () => {
    it('restores the cloud account, selects the previous workspace, and resyncs notes', async () => {
        const relay = fakeRelay();
        const cloudFetch: typeof fetch = async (input, init) => {
            const url = new URL(String(input));

            if (url.pathname === '/api/workspaces') {
                return new Response(
                    JSON.stringify({
                        workspaces: [
                            {
                                id: WORKSPACE,
                                name: 'Synced Notes',
                                role: 'owner',
                                owned: true,
                            },
                        ],
                    }),
                    { status: 200 },
                );
            }

            if (url.pathname === '/api/user/preferences') {
                return new Response(JSON.stringify({ key_bindings: {} }), {
                    status: 200,
                });
            }

            return relay.fetch(String(input), init);
        };

        const source = testContext();
        source.host.cloudUrl = CLOUD;
        source.host.cloudFetch = cloudFetch;
        cleanups.push(source.cleanup);

        // Device A signs in, writes a note in the synced workspace, and pushes it
        signInDevice(source);
        await cloudFor(source).account.refresh();
        source.workspaces.activate(WORKSPACE);
        await cloudFor(source).account.syncActiveWorkspace();
        createPage(source.documents(), 'Recovered Note', {
            blocks: [{ text: 'Still in the cloud' }],
        });
        await cloudFor(source).sync().exchange();

        // Capture what native Preferences would have mirrored on the phone
        const accountBackup = source.host.files.readText(
            source.host.files.join(
                source.host.dataDirectory,
                'cloud-account.json',
            ),
        );

        // Phone restarts after OPFS eviction: completely empty data directory
        const phone = testContext();
        phone.host.cloudUrl = CLOUD;
        phone.host.cloudFetch = cloudFetch;
        cleanups.push(phone.cleanup);

        const recovered = await recoverFromEviction(phone, {
            cloudAccount: accountBackup,
            activeWorkspaceId: WORKSPACE,
        });

        expect(recovered).toBe(true);
        expect(cloudFor(phone).account.status().signed_in).toBe(true);
        expect(phone.workspace().id).toBe(WORKSPACE);
        expect(
            phone.db().get<{ title: string }>('SELECT title FROM pages'),
        ).toEqual({ title: 'Recovered Note' });
    });

    it('falls back to cached workspaces when recovering offline', async () => {
        const offlineFetch = () =>
            Promise.reject(new Error('Network unavailable'));
        const phone = testContext();
        phone.host.cloudUrl = 'https://cloud.example';
        phone.host.cloudFetch = offlineFetch;
        cleanups.push(phone.cleanup);

        const workspaceId = uuidv7();
        const backup = JSON.stringify({
            version: 1,
            pending: null,
            account: {
                cloud_url: 'https://cloud.example',
                token: 'tok-offline',
                user: { id: '42', name: 'Albert', email: 'a@example.com' },
                workspaces: [
                    {
                        id: workspaceId,
                        name: 'Personal Cloud',
                        role: 'owner',
                        owned: true,
                    },
                ],
                preferences: { key_bindings: {} },
            },
        });

        const recovered = await recoverFromEviction(phone, {
            cloudAccount: backup,
            activeWorkspaceId: workspaceId,
        });

        expect(recovered).toBe(true);
        expect(cloudFor(phone).account.status().signed_in).toBe(true);
        expect(phone.workspace().id).toBe(workspaceId);
        expect(phone.workspace().name).toBe('Personal Cloud');
    });

    it('does nothing when OPFS already has local data', async () => {
        const phone = testContext();
        cleanups.push(phone.cleanup);

        // Trigger normal workspace creation so workspaces.json exists
        const existingId = phone.workspace().id;
        const backup = JSON.stringify({
            version: 1,
            pending: null,
            account: {
                cloud_url: 'https://cloud.example',
                token: 'tok',
                user: { id: '1' },
                workspaces: [],
                preferences: {},
            },
        });

        const recovered = await recoverFromEviction(phone, {
            cloudAccount: backup,
            activeWorkspaceId: uuidv7(),
        });

        expect(recovered).toBe(false);
        expect(phone.workspace().id).toBe(existingId);
        expect(cloudFor(phone).account.status().signed_in).toBe(false);
    });
});
