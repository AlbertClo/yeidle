import { describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/app', () => ({ App: {} }));
vi.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' },
    registerPlugin: () => ({
        setThemeIcon: vi.fn().mockResolvedValue(undefined),
    }),
    SystemBars: { setStyle: vi.fn().mockResolvedValue(undefined) },
    SystemBarsStyle: { Dark: 'DARK', Light: 'LIGHT', Default: 'DEFAULT' },
}));
vi.mock('@inertiajs/vue3', () => ({ router: { visit: vi.fn() } }));
vi.mock('@/navigation/historyNavigation', () => ({
    flushNavigationHistory: vi.fn(),
    navigateBack: vi.fn(),
}));
vi.mock('@/sync/cloud', () => ({ requestCloudExchange: vi.fn() }));
vi.mock('@/sync/documentSession', () => ({ sendAllSessions: vi.fn() }));
vi.mock('@/sync/realtime', () => ({ refreshRealtimeSync: vi.fn() }));

import {
    setupMobileLifecycle,
    type MobileLifecycleApp,
    type MobileLifecycleDeps,
} from './lifecycle';

type EventName = 'resume' | 'pause' | 'backButton';

function createFakeApp() {
    const listeners = new Map<EventName, Array<() => void>>();
    const removed: EventName[] = [];
    const minimizeApp = vi.fn().mockResolvedValue(undefined);

    const app: MobileLifecycleApp = {
        async addListener(eventName: EventName, listenerFunc: () => void) {
            const list = listeners.get(eventName) ?? [];
            list.push(listenerFunc);
            listeners.set(eventName, list);

            return {
                remove: async () => {
                    removed.push(eventName);
                    const current = listeners.get(eventName) ?? [];
                    listeners.set(
                        eventName,
                        current.filter((fn) => fn !== listenerFunc),
                    );
                },
            };
        },
        minimizeApp,
    };

    const emit = (eventName: EventName) => {
        for (const fn of listeners.get(eventName) ?? []) {
            fn();
        }
    };

    return { app, emit, minimizeApp, removed };
}

function createDeps(overrides: Partial<MobileLifecycleDeps> = {}): {
    deps: MobileLifecycleDeps;
    fakeApp: ReturnType<typeof createFakeApp>;
} {
    const fakeApp = createFakeApp();
    const deps: MobileLifecycleDeps = {
        app: fakeApp.app,
        hasOpenOverlay: vi.fn().mockReturnValue(false),
        dismissOpenOverlay: vi.fn(),
        onResume: vi.fn(),
        onPause: vi.fn(),
        navigateBack: vi.fn().mockResolvedValue(false),
        currentPathname: vi.fn().mockReturnValue('/pages'),
        visitPages: vi.fn(),
        ...overrides,
    };

    return { deps, fakeApp };
}

async function flushMicrotasks(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

describe('setupMobileLifecycle', () => {
    it('runs resume and pause hooks when app lifecycle events fire', async () => {
        const { deps, fakeApp } = createDeps();
        const cleanup = await setupMobileLifecycle(deps);

        fakeApp.emit('resume');
        expect(deps.onResume).toHaveBeenCalledOnce();

        fakeApp.emit('pause');
        expect(deps.onPause).toHaveBeenCalledOnce();

        await cleanup();
        expect(fakeApp.removed).toEqual(['resume', 'pause', 'backButton']);
    });

    it('dismisses an open overlay before navigating back', async () => {
        const { deps, fakeApp } = createDeps({
            hasOpenOverlay: vi.fn().mockReturnValue(true),
        });
        await setupMobileLifecycle(deps);

        fakeApp.emit('backButton');
        await flushMicrotasks();

        expect(deps.dismissOpenOverlay).toHaveBeenCalledOnce();
        expect(deps.navigateBack).not.toHaveBeenCalled();
        expect(deps.visitPages).not.toHaveBeenCalled();
        expect(fakeApp.minimizeApp).not.toHaveBeenCalled();
    });

    it('uses in-app back navigation when a parent history entry exists', async () => {
        const { deps, fakeApp } = createDeps({
            navigateBack: vi.fn().mockResolvedValue(true),
            currentPathname: vi.fn().mockReturnValue('/pages/123'),
        });
        await setupMobileLifecycle(deps);

        fakeApp.emit('backButton');
        await flushMicrotasks();

        expect(deps.navigateBack).toHaveBeenCalledOnce();
        expect(deps.visitPages).not.toHaveBeenCalled();
        expect(fakeApp.minimizeApp).not.toHaveBeenCalled();
    });

    it('falls back to /pages when there is no history parent on another route', async () => {
        const { deps, fakeApp } = createDeps({
            navigateBack: vi.fn().mockResolvedValue(false),
            currentPathname: vi.fn().mockReturnValue('/pages/123'),
        });
        await setupMobileLifecycle(deps);

        fakeApp.emit('backButton');
        await flushMicrotasks();

        expect(deps.navigateBack).toHaveBeenCalledOnce();
        expect(deps.visitPages).toHaveBeenCalledOnce();
        expect(fakeApp.minimizeApp).not.toHaveBeenCalled();
    });

    it('minimizes the app when already on /pages with no history parent', async () => {
        const { deps, fakeApp } = createDeps({
            navigateBack: vi.fn().mockResolvedValue(false),
            currentPathname: vi.fn().mockReturnValue('/pages'),
        });
        await setupMobileLifecycle(deps);

        fakeApp.emit('backButton');
        await flushMicrotasks();

        expect(deps.navigateBack).toHaveBeenCalledOnce();
        expect(deps.visitPages).not.toHaveBeenCalled();
        expect(fakeApp.minimizeApp).toHaveBeenCalledOnce();
    });

    it('ignores overlapping back presses while a navigation is in flight', async () => {
        let resolveBack!: (value: boolean) => void;
        const navigateBack = vi.fn(
            () =>
                new Promise<boolean>((resolve) => {
                    resolveBack = resolve;
                }),
        );
        const { deps, fakeApp } = createDeps({ navigateBack });
        await setupMobileLifecycle(deps);

        fakeApp.emit('backButton');
        fakeApp.emit('backButton');
        expect(navigateBack).toHaveBeenCalledOnce();

        resolveBack(true);
        await flushMicrotasks();
        expect(fakeApp.minimizeApp).not.toHaveBeenCalled();
    });
});
