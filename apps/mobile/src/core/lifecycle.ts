import { App } from '@capacitor/app';
import {
    Capacitor,
    registerPlugin,
    SystemBars,
    SystemBarsStyle,
    type PluginListenerHandle,
} from '@capacitor/core';

interface AppIconPlugin {
    setThemeIcon(options: { theme: string }): Promise<void>;
}

const AppIcon = registerPlugin<AppIconPlugin>('AppIcon');
import { router } from '@inertiajs/vue3';
import {
    flushNavigationHistory,
    navigateBack,
} from '@/navigation/historyNavigation';
import { requestCloudExchange } from '@/sync/cloud';
import { sendAllSessions } from '@/sync/documentSession';
import { refreshRealtimeSync } from '@/sync/realtime';

const OPEN_OVERLAY_SELECTOR = [
    '[data-slot="dialog-content"][data-state="open"]',
    '[data-slot="sheet-content"][data-state="open"]',
    '[data-sidebar="sidebar"][data-mobile="true"][data-state="open"]',
    '[data-slot="mobile-radial-menu"][data-state="open"]',
    '[data-slot="popover-content"][data-state="open"]',
    '[data-slot="dropdown-menu-content"][data-state="open"]',
    '[data-slot="alert-dialog-content"][data-state="open"]',
].join(', ');

export interface MobileLifecycleApp {
    addListener(
        eventName: 'resume',
        listenerFunc: () => void,
    ): Promise<PluginListenerHandle>;
    addListener(
        eventName: 'pause',
        listenerFunc: () => void,
    ): Promise<PluginListenerHandle>;
    addListener(
        eventName: 'backButton',
        listenerFunc: () => void,
    ): Promise<PluginListenerHandle>;
    minimizeApp(): Promise<void>;
}

export interface MobileLifecycleDeps {
    app: MobileLifecycleApp;
    hasOpenOverlay: () => boolean;
    dismissOpenOverlay: () => void;
    onResume: () => void;
    onPause: () => void;
    navigateBack: () => Promise<boolean>;
    currentPathname: () => string;
    visitPages: () => void;
}

/**
 * Registers foreground/background sync hooks and Android back-button
 * navigation. Separated from Capacitor/DOM globals so it can be unit-tested
 * directly.
 */
export async function setupMobileLifecycle(
    deps: MobileLifecycleDeps,
): Promise<() => Promise<void>> {
    let backInFlight = false;

    const handleBackButton = async (): Promise<void> => {
        if (backInFlight) {
            return;
        }

        backInFlight = true;

        try {
            if (deps.hasOpenOverlay()) {
                deps.dismissOpenOverlay();

                return;
            }

            if (await deps.navigateBack()) {
                return;
            }

            if (deps.currentPathname() !== '/pages') {
                deps.visitPages();

                return;
            }

            await deps.app.minimizeApp().catch(() => undefined);
        } finally {
            backInFlight = false;
        }
    };

    const handles = await Promise.all([
        deps.app.addListener('resume', () => {
            deps.onResume();
        }),
        deps.app.addListener('pause', () => {
            deps.onPause();
        }),
        deps.app.addListener('backButton', () => {
            void handleBackButton();
        }),
    ]);

    return async () => {
        await Promise.all(handles.map((handle) => handle.remove()));
    };
}

function syncThemeToNative(): void {
    const dark = document.documentElement.classList.contains('dark');
    void SystemBars.setStyle({
        style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
    }).catch(() => undefined);

    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
        const theme = document.documentElement.dataset.theme ?? 'default';
        void AppIcon.setThemeIcon({ theme }).catch(() => undefined);
    }
}

/** Installs mobile lifecycle listeners once the renderer is mounted. */
export async function installMobileLifecycle(): Promise<() => Promise<void>> {
    syncThemeToNative();
    const themeObserver = new MutationObserver(syncThemeToNative);
    themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'data-theme'],
    });

    const cleanup = await setupMobileLifecycle({
        app: App,
        hasOpenOverlay: () =>
            document.querySelector(OPEN_OVERLAY_SELECTOR) !== null,
        dismissOpenOverlay: () => {
            document.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Escape',
                    code: 'Escape',
                    bubbles: true,
                    cancelable: true,
                }),
            );
        },
        onResume: () => {
            void requestCloudExchange();
            void refreshRealtimeSync();
        },
        onPause: () => {
            void sendAllSessions().catch(() => undefined);
            void flushNavigationHistory().catch(() => undefined);
        },
        navigateBack,
        currentPathname: () => window.location.pathname,
        visitPages: () => {
            router.visit('/pages');
        },
    });

    return async () => {
        themeObserver.disconnect();
        await cleanup();
    };
}
