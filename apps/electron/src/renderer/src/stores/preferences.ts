import { ref } from 'vue';
import type { Appearance, Theme } from '@/types';
import {
    getSystemTheme,
    updateAppearance,
    useAppearance,
} from '../composables/useAppearance';
import {
    activeFontFamily,
    activeFontSize,
    updateTypography,
} from '../composables/useTypography';
import { requestCloudExchange } from '../sync/cloud';

import { userDocumentChanged } from '@/sync/documentChanges';
import { DEFAULT_APPEARANCE, isTheme } from '../types/theme';
import {
    DEFAULT_FONT_FAMILY,
    DEFAULT_FONT_SIZE,
    isFontFamily,
    isFontSize,
} from '../types/typography';
import type { FontFamily } from '../types/typography';

const DEVICE_THEME_STORAGE_KEY = 'yeidle.device_theme';
const DEVICE_TYPOGRAPHY_STORAGE_KEY = 'yeidle.device_typography';

type LocalTypographyOverride = {
    font_family: FontFamily;
    font_size: number;
};

function readLocalThemeOverride(): Theme | null {
    if (typeof localStorage === 'undefined') {
        return null;
    }

    const stored = localStorage.getItem(DEVICE_THEME_STORAGE_KEY);

    return isTheme(stored) ? stored : null;
}

function writeLocalThemeOverride(theme: Theme | null): void {
    if (typeof localStorage === 'undefined') {
        return;
    }

    if (theme === null) {
        localStorage.removeItem(DEVICE_THEME_STORAGE_KEY);
    } else {
        localStorage.setItem(DEVICE_THEME_STORAGE_KEY, theme);
    }
}

function readLocalTypographyOverride(): LocalTypographyOverride | null {
    if (typeof localStorage === 'undefined') {
        return null;
    }

    const raw = localStorage.getItem(DEVICE_TYPOGRAPHY_STORAGE_KEY);

    if (!raw) {
        return null;
    }

    try {
        const parsed = JSON.parse(raw) as Partial<LocalTypographyOverride>;

        if (isFontFamily(parsed.font_family) && isFontSize(parsed.font_size)) {
            return {
                font_family: parsed.font_family,
                font_size: parsed.font_size,
            };
        }
    } catch {
        // Ignore malformed local overrides.
    }

    return null;
}

function writeLocalTypographyOverride(
    override: LocalTypographyOverride | null,
): void {
    if (typeof localStorage === 'undefined') {
        return;
    }

    if (override === null) {
        localStorage.removeItem(DEVICE_TYPOGRAPHY_STORAGE_KEY);
    } else {
        localStorage.setItem(
            DEVICE_TYPOGRAPHY_STORAGE_KEY,
            JSON.stringify(override),
        );
    }
}

const { appearance, resolvedAppearance } = useAppearance();
const initialAppearance = appearance.value;

export const themePreference = ref<Theme>(
    readLocalThemeOverride() ??
        (initialAppearance === 'system'
            ? resolvedAppearance.value
            : initialAppearance),
);
export const fontFamilyPreference = activeFontFamily;
export const fontSizePreference = activeFontSize;
export const hasSavedThemePreference = ref(readLocalThemeOverride() !== null);
export const themeDeviceOnly = ref(readLocalThemeOverride() !== null);
export const typographyDeviceOnly = ref(readLocalTypographyOverride() !== null);
export type WorkspaceStoragePreference = 'local' | 'cloud';
export const workspaceStoragePreference =
    ref<WorkspaceStoragePreference | null>(null);

let loaded = false;
let loadRequest: Promise<void> | null = null;

type PreferenceResponse = {
    theme: Theme | null;
    font_family: FontFamily | null;
    font_size: number | null;
    workspace_storage: WorkspaceStoragePreference | null;
};

export async function loadPreferences(force = false): Promise<void> {
    if (loadRequest !== null) {
        await loadRequest;

        if (force) {
            return loadPreferences(true);
        }

        return;
    }

    if (loaded && !force) {
        return;
    }

    loadRequest = fetch('/api/preferences', {
        headers: { Accept: 'application/json' },
    })
        .then(async (response) => {
            if (!response.ok) {
                throw new Error('Could not load preferences.');
            }

            const payload = (await response.json()) as PreferenceResponse;
            const localTheme = readLocalThemeOverride();
            const localTypography = readLocalTypographyOverride();

            themeDeviceOnly.value = localTheme !== null;
            typographyDeviceOnly.value = localTypography !== null;
            hasSavedThemePreference.value =
                localTheme !== null || isTheme(payload.theme);
            workspaceStoragePreference.value =
                payload.workspace_storage === 'local' ||
                payload.workspace_storage === 'cloud'
                    ? payload.workspace_storage
                    : null;

            if (localTheme !== null) {
                themePreference.value = localTheme;
                updateAppearance(localTheme);
            } else if (isTheme(payload.theme)) {
                themePreference.value = payload.theme;
                updateAppearance(payload.theme);
            } else {
                themePreference.value = getSystemTheme();
                updateAppearance(DEFAULT_APPEARANCE);
            }

            if (localTypography !== null) {
                updateTypography(
                    localTypography.font_family,
                    localTypography.font_size,
                );
            } else {
                updateTypography(
                    isFontFamily(payload.font_family)
                        ? payload.font_family
                        : DEFAULT_FONT_FAMILY,
                    isFontSize(payload.font_size)
                        ? payload.font_size
                        : DEFAULT_FONT_SIZE,
                );
            }

            loaded = true;
        })
        .finally(() => {
            loadRequest = null;
        });

    return loadRequest;
}

export async function saveTypographyPreference(
    fontFamily: FontFamily,
    fontSize: number,
    options?: { deviceOnly?: boolean },
): Promise<void> {
    const deviceOnly = options?.deviceOnly ?? typographyDeviceOnly.value;
    const previousFontFamily = fontFamilyPreference.value;
    const previousFontSize = fontSizePreference.value;

    updateTypography(fontFamily, fontSize);

    if (deviceOnly) {
        typographyDeviceOnly.value = true;
        writeLocalTypographyOverride({
            font_family: fontFamily,
            font_size: fontSize,
        });

        return;
    }

    try {
        const response = await fetch('/api/preferences/typography', {
            method: 'PUT',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                font_family: fontFamily,
                font_size: fontSize,
            }),
        });

        if (!response.ok) {
            throw new Error('Could not save the typography preference.');
        }

        typographyDeviceOnly.value = false;
        writeLocalTypographyOverride(null);
        loaded = true;
        void requestCloudExchange();
    } catch (error) {
        updateTypography(previousFontFamily, previousFontSize);

        throw error;
    }
}

export async function setTypographyDeviceOnly(
    deviceOnly: boolean,
): Promise<void> {
    if (deviceOnly) {
        await saveTypographyPreference(
            fontFamilyPreference.value,
            fontSizePreference.value,
            { deviceOnly: true },
        );

        return;
    }

    typographyDeviceOnly.value = false;
    writeLocalTypographyOverride(null);
    await loadPreferences(true);
}

export async function saveThemePreference(
    theme: Theme,
    options?: { deviceOnly?: boolean },
): Promise<void> {
    const deviceOnly = options?.deviceOnly ?? themeDeviceOnly.value;
    const previousAppearance: Appearance = appearance.value;
    const previousTheme = themePreference.value;
    const previouslySaved = hasSavedThemePreference.value;

    themePreference.value = theme;
    updateAppearance(theme);

    if (deviceOnly) {
        themeDeviceOnly.value = true;
        hasSavedThemePreference.value = true;
        writeLocalThemeOverride(theme);

        return;
    }

    try {
        const response = await fetch('/api/preferences/theme', {
            method: 'PUT',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ theme }),
        });

        if (!response.ok) {
            throw new Error('Could not save the theme preference.');
        }

        themeDeviceOnly.value = false;
        writeLocalThemeOverride(null);
        hasSavedThemePreference.value = true;
        loaded = true;
        void requestCloudExchange();
    } catch (error) {
        themePreference.value = previousTheme;
        hasSavedThemePreference.value = previouslySaved;
        updateAppearance(previousAppearance);

        throw error;
    }
}

export async function setThemeDeviceOnly(deviceOnly: boolean): Promise<void> {
    if (deviceOnly) {
        await saveThemePreference(themePreference.value, { deviceOnly: true });

        return;
    }

    themeDeviceOnly.value = false;
    writeLocalThemeOverride(null);
    await loadPreferences(true);
}

export async function saveWorkspaceStoragePreference(
    storage: WorkspaceStoragePreference,
): Promise<void> {
    const previousStorage = workspaceStoragePreference.value;
    workspaceStoragePreference.value = storage;

    try {
        const response = await fetch('/api/preferences/workspace-storage', {
            method: 'PUT',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ workspace_storage: storage }),
        });

        if (!response.ok) {
            throw new Error('Could not save the workspace storage preference.');
        }

        const payload = (await response.json()) as PreferenceResponse;
        workspaceStoragePreference.value = payload.workspace_storage;
        loaded = true;
        void requestCloudExchange();
    } catch (error) {
        workspaceStoragePreference.value = previousStorage;

        throw error;
    }
}

/** Whether a change could affect this store: preferences live in the user document. */
export function preferencesChanged(documentIds: string[] | null): boolean {
    return userDocumentChanged(documentIds);
}
