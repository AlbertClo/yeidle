import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requestCloudExchangeMock } = vi.hoisted(() => ({
    requestCloudExchangeMock: vi.fn().mockResolvedValue(true),
}));

vi.mock('../sync/cloud', () => ({
    requestCloudExchange: requestCloudExchangeMock,
}));

import {
    fontFamilyPreference,
    fontSizePreference,
    hasSavedThemePreference,
    loadPreferences,
    preferencesChanged,
    saveThemePreference,
    saveTypographyPreference,
    saveWorkspaceStoragePreference,
    setThemeDeviceOnly,
    setTypographyDeviceOnly,
    themeDeviceOnly,
    themePreference,
    typographyDeviceOnly,
    workspaceStoragePreference,
} from './preferences';

function createMemoryStorage(): Storage {
    const data = new Map<string, string>();

    return {
        get length() {
            return data.size;
        },
        clear: () => data.clear(),
        getItem: (key: string) => data.get(key) ?? null,
        key: (index: number) => Array.from(data.keys())[index] ?? null,
        removeItem: (key: string) => {
            data.delete(key);
        },
        setItem: (key: string, value: string) => {
            data.set(key, String(value));
        },
    };
}

describe('preferences store', () => {
    beforeEach(() => {
        vi.stubGlobal('localStorage', createMemoryStorage());
        themePreference.value = 'dark';
        fontFamilyPreference.value = 'instrument-sans';
        fontSizePreference.value = 16;
        hasSavedThemePreference.value = false;
        themeDeviceOnly.value = false;
        typographyDeviceOnly.value = false;
        workspaceStoragePreference.value = null;
        requestCloudExchangeMock.mockClear();
        vi.restoreAllMocks();
    });

    it('uses Light when a workspace has no saved theme', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            new Response(
                JSON.stringify({
                    theme: null,
                }),
                { status: 200 },
            ),
        );

        await loadPreferences(true);

        expect(themePreference.value).toBe('light');
        expect(hasSavedThemePreference.value).toBe(false);
        expect(fontFamilyPreference.value).toBe('instrument-sans');
        expect(fontSizePreference.value).toBe(18);
        expect(workspaceStoragePreference.value).toBeNull();
    });

    it('persists the selected theme and requests a cloud exchange', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            new Response(
                JSON.stringify({
                    theme: 'light',
                }),
                { status: 200 },
            ),
        );

        await saveThemePreference('light');

        expect(themePreference.value).toBe('light');
        expect(hasSavedThemePreference.value).toBe(true);
        expect(fetchMock).toHaveBeenCalledWith('/api/preferences/theme', {
            method: 'PUT',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ theme: 'light' }),
        });
        expect(requestCloudExchangeMock).toHaveBeenCalledOnce();
    });

    it('persists a named theme', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            new Response(
                JSON.stringify({
                    theme: 'catppuccin-mocha',
                }),
                { status: 200 },
            ),
        );

        await saveThemePreference('catppuccin-mocha');

        expect(themePreference.value).toBe('catppuccin-mocha');
        expect(fetchMock).toHaveBeenCalledWith(
            '/api/preferences/theme',
            expect.objectContaining({
                body: JSON.stringify({ theme: 'catppuccin-mocha' }),
            }),
        );
    });

    it('persists font family and size and requests a cloud exchange', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            new Response(
                JSON.stringify({
                    theme: 'light',
                    font_family: 'jetbrains-mono',
                    font_size: 18,
                }),
                { status: 200 },
            ),
        );

        await saveTypographyPreference('jetbrains-mono', 18);

        expect(fontFamilyPreference.value).toBe('jetbrains-mono');
        expect(fontSizePreference.value).toBe(18);
        expect(fetchMock).toHaveBeenCalledWith('/api/preferences/typography', {
            method: 'PUT',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                font_family: 'jetbrains-mono',
                font_size: 18,
            }),
        });
        expect(requestCloudExchangeMock).toHaveBeenCalledOnce();
    });

    it('persists the workspace storage choice', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            new Response(
                JSON.stringify({
                    theme: 'light',
                    workspace_storage: 'local',
                }),
                { status: 200 },
            ),
        );

        await saveWorkspaceStoragePreference('local');

        expect(workspaceStoragePreference.value).toBe('local');
        expect(fetchMock).toHaveBeenCalledWith(
            '/api/preferences/workspace-storage',
            {
                method: 'PUT',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ workspace_storage: 'local' }),
            },
        );
        expect(requestCloudExchangeMock).toHaveBeenCalledOnce();
    });

    it('refreshes only for the preferences document', () => {
        expect(preferencesChanged(['user:local'])).toBe(true);
        expect(preferencesChanged(null)).toBe(true);
        expect(preferencesChanged(['a-page', 'media'])).toBe(false);
    });

    it('keeps a device-only theme local and ignores synced theme updates until re-enabled', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            new Response(
                JSON.stringify({
                    theme: 'catppuccin-mocha',
                    font_family: 'instrument-sans',
                    font_size: 16,
                }),
                { status: 200 },
            ),
        );

        await saveThemePreference('paper', { deviceOnly: true });

        expect(themeDeviceOnly.value).toBe(true);
        expect(themePreference.value).toBe('paper');
        expect(fetchMock).not.toHaveBeenCalled();
        expect(requestCloudExchangeMock).not.toHaveBeenCalled();

        // Synced remote theme does not overwrite the local-only override.
        await loadPreferences(true);
        expect(themePreference.value).toBe('paper');
        expect(themeDeviceOnly.value).toBe(true);

        // Switching back to synced restores the workspace theme.
        fetchMock.mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    theme: 'catppuccin-mocha',
                    font_family: 'instrument-sans',
                    font_size: 16,
                }),
                { status: 200 },
            ),
        );
        await setThemeDeviceOnly(false);
        expect(themeDeviceOnly.value).toBe(false);
        expect(themePreference.value).toBe('catppuccin-mocha');
    });

    it('keeps device-only typography local and ignores synced typography until re-enabled', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            new Response(
                JSON.stringify({
                    theme: 'light',
                    font_family: 'source-serif-4',
                    font_size: 15,
                }),
                { status: 200 },
            ),
        );

        await saveTypographyPreference('jetbrains-mono', 19, {
            deviceOnly: true,
        });

        expect(typographyDeviceOnly.value).toBe(true);
        expect(fontFamilyPreference.value).toBe('jetbrains-mono');
        expect(fontSizePreference.value).toBe(19);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(requestCloudExchangeMock).not.toHaveBeenCalled();

        await loadPreferences(true);
        expect(fontFamilyPreference.value).toBe('jetbrains-mono');
        expect(fontSizePreference.value).toBe(19);

        fetchMock.mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    theme: 'light',
                    font_family: 'source-serif-4',
                    font_size: 15,
                }),
                { status: 200 },
            ),
        );
        await setTypographyDeviceOnly(false);
        expect(typographyDeviceOnly.value).toBe(false);
        expect(fontFamilyPreference.value).toBe('source-serif-4');
        expect(fontSizePreference.value).toBe(15);
    });
});
