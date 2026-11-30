import type { Auth } from '@/types/auth';

interface NativeWindowControls {
    minimize: () => void;
    reload: () => void;
    toggleMaximize: () => boolean;
    close: () => void;
    /** Opens another window of the app, on the same workspace. */
    newWindow: () => void;
    isMaximized: () => boolean;
    subscribeNavigationCommand: (
        callback: (direction: 'back' | 'forward') => void,
    ) => number;
    unsubscribeNavigationCommand: (id: number) => void;
    subscribeMaximizedChange: (
        callback: (maximized: boolean) => void,
    ) => number;
    unsubscribeMaximizedChange: (id: number) => void;
}

declare global {
    interface Window {
        Native?: {
            windowControls?: NativeWindowControls;
            subscribeDocumentChanges?: (
                callback: (documentIds: string[]) => void,
            ) => () => void;
            subscribeWorkspaceChange?: (
                callback: (workspaceId: string) => void,
            ) => () => void;
            /** Opens a media file in another native app (e.g. Gallery / PDF viewer). */
            openMedia?: (mediaId: string, filename: string) => Promise<void>;
            /** Opens the platform's native share / open-in-app sheet for a media file. */
            shareMedia?: (mediaId: string, filename: string) => Promise<void>;
            /** Updates the native desktop window / dock / launcher icon to match the active theme. */
            setAppIcon?: (payload: { pngDataUrl: string; svg: string }) => void;
        };
    }
}

// Extend ImportMeta interface for Vite...
declare module 'vite/client' {
    interface ImportMetaEnv {
        readonly VITE_APP_NAME: string;
        [key: string]: string | boolean | undefined;
    }

    interface ImportMeta {
        readonly env: ImportMetaEnv;
        readonly glob: <T>(pattern: string) => Record<string, () => Promise<T>>;
    }
}

declare module '@inertiajs/core' {
    export interface InertiaConfig {
        sharedPageProps: {
            name: string;
            appVersion: string;
            auth: Auth;
            sidebarOpen: boolean;
            [key: string]: unknown;
        };
    }
}

declare module 'vue' {
    interface ComponentCustomProperties {
        $inertia: typeof Router;
        $page: Page;
        $headManager: ReturnType<typeof createHeadManager>;
    }
}
