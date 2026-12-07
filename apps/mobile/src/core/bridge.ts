import { Browser } from '@capacitor/browser';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Preferences } from '@capacitor/preferences';
import { Share } from '@capacitor/share';
import { toBase64 } from '@yeidle/core/support/base64';

interface FileOpenerPlugin {
    open(options: { uri: string; mimeType?: string }): Promise<void>;
}

const FileOpener = registerPlugin<FileOpenerPlugin>('FileOpener');

import { createMediaUrlCache } from './mediaUrls';
import type {
    CoreRequest,
    CoreResponse,
    InitMessage,
    UploadedFile,
    WorkerMessage,
} from './protocol';
import CoreWorker from './worker?worker';

const ACCOUNT_PREFERENCE_KEY = 'cloud-account';
const ACTIVE_WORKSPACE_PREFERENCE_KEY = 'active-workspace-id';

/**
 * Connects the desktop renderer to the core worker, standing in for what
 * Electron provides: requests the renderer makes to the app (the JSON API
 * and Inertia's page requests) are answered by the core instead of the
 * network, and `window.Native` reports document changes.
 */

const worker = new CoreWorker();
const pending = new Map<number, (response: CoreResponse) => void>();
const changeListeners = new Set<(documentIds: string[]) => void>();
const workspaceListeners = new Set<(workspaceId: string) => void>();
let nextId = 1;
let markReady: () => void;
let markFailed: (error: Error) => void;

export const coreReady = new Promise<void>((resolve, reject) => {
    markReady = resolve;
    markFailed = reject;
});

void Promise.all([
    Preferences.get({ key: ACCOUNT_PREFERENCE_KEY })
        .then((result) => result.value)
        .catch(() => null),
    Preferences.get({ key: ACTIVE_WORKSPACE_PREFERENCE_KEY })
        .then((result) => result.value)
        .catch(() => null),
]).then(([cloudAccount, activeWorkspaceId]) => {
    const init: InitMessage = {
        type: 'init',
        cloudAccount,
        activeWorkspaceId,
    };
    worker.postMessage(init);
});

worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
    const message = event.data;

    switch (message.type) {
        case 'ready':
            markReady();
            break;
        case 'failed':
            markFailed(new Error(message.message));
            break;
        case 'open-external': {
            let url = message.url;
            try {
                const parsed = new URL(url);
                if (parsed.pathname.startsWith('/device/authorize/')) {
                    parsed.searchParams.set('return_to', 'app');
                    url = parsed.toString();
                }
            } catch {
                // Keep the original URL if it cannot be parsed.
            }
            void Browser.open({ url });
            break;
        }
        case 'documents-changed':
            changeListeners.forEach((listener) =>
                listener(message.documentIds),
            );
            break;
        case 'workspace-changed':
            workspaceListeners.forEach((listener) =>
                listener(message.workspaceId),
            );
            break;
        case 'persist-account':
            void (
                message.value === null
                    ? Preferences.remove({ key: ACCOUNT_PREFERENCE_KEY })
                    : Preferences.set({
                          key: ACCOUNT_PREFERENCE_KEY,
                          value: message.value,
                      })
            ).catch(() => undefined);
            if (message.value !== null) {
                // Closes SFSafariViewController on iOS; Android returns via yeidle://auth-complete.
                void Browser.close().catch(() => undefined);
            }
            break;
        case 'persist-active-workspace':
            void Preferences.set({
                key: ACTIVE_WORKSPACE_PREFERENCE_KEY,
                value: message.workspaceId,
            }).catch(() => undefined);
            break;
        case 'response':
            pending.get(message.id)?.(message);
            pending.delete(message.id);
            break;
    }
};

// The app's own routes; everything else goes to the network
const APP_PATHS =
    /^\/(api\/|pages(\/|$)|navigation-history(\/|$)|reminders(\/|$)|$)/;

function isCoreRequest(request: Request): boolean {
    const url = new URL(request.url);

    return (
        url.origin === window.location.origin && APP_PATHS.test(url.pathname)
    );
}

/** Sends one request to the core, as Electron's protocol handler does. */
export async function coreFetch(request: Request): Promise<Response> {
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
    });

    let body: Record<string, unknown> = {};
    const files: Record<string, UploadedFile> = {};
    const contentType = headers['content-type'] ?? '';

    if (request.method !== 'GET' && request.method !== 'HEAD') {
        if (contentType.includes('multipart/form-data')) {
            for (const [key, value] of (await request.formData()).entries()) {
                if (typeof value === 'string') {
                    body[key] = value;
                } else {
                    files[key] = {
                        name: value.name,
                        type: value.type,
                        bytes: new Uint8Array(await value.arrayBuffer()),
                    };
                }
            }
        } else {
            const text = await request.text();

            if (contentType.includes('application/x-www-form-urlencoded')) {
                body = Object.fromEntries(new URLSearchParams(text));
            } else if (text !== '') {
                try {
                    const parsed: unknown = JSON.parse(text);
                    body =
                        parsed !== null &&
                        typeof parsed === 'object' &&
                        !Array.isArray(parsed)
                            ? (parsed as Record<string, unknown>)
                            : {};
                } catch {
                    body = {};
                }
            }
        }
    }

    await coreReady;

    const id = nextId++;
    const message: CoreRequest = {
        type: 'request',
        id,
        method: request.method,
        url: request.url,
        headers,
        body,
        files,
    };
    const response = await new Promise<CoreResponse>((resolve) => {
        pending.set(id, resolve);
        worker.postMessage(message);
    });

    return new Response(
        response.body === null || request.method === 'HEAD'
            ? null
            : (response.body as BodyInit),
        { status: response.status, headers: response.headers },
    );
}

/** Routes the renderer's fetches for app URLs to the core. */
export function installCoreFetch(): void {
    const networkFetch = window.fetch.bind(window);

    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);

        return isCoreRequest(request)
            ? coreFetch(request)
            : networkFetch(request);
    };
}

async function cacheMediaFile(
    mediaId: string,
    filename: string,
): Promise<{ uri: string; mimeType: string }> {
    const response = await coreFetch(
        new Request(
            new URL(
                `/api/media/${encodeURIComponent(mediaId)}`,
                window.location.origin,
            ),
        ),
    );

    if (!response.ok) {
        throw new Error(
            `Could not load media ${mediaId} (HTTP ${response.status}).`,
        );
    }

    const mimeType =
        response.headers.get('content-type')?.split(';')[0]?.trim() || '*/*';
    const bytes = new Uint8Array(await response.arrayBuffer());
    const safeName = filename.replace(/[/\\?%*:|"<>]/g, '_').trim() || 'file';
    const written = await Filesystem.writeFile({
        path: `yeidle-share/${safeName}`,
        data: toBase64(bytes),
        directory: Directory.Cache,
        recursive: true,
    });

    return { uri: written.uri, mimeType };
}

/** `window.Native` as the renderer expects it; there are no window controls. */
export function installNative(): void {
    window.Native = {
        subscribeDocumentChanges(callback: (documentIds: string[]) => void) {
            changeListeners.add(callback);

            return () => changeListeners.delete(callback);
        },
        subscribeWorkspaceChange(callback: (workspaceId: string) => void) {
            workspaceListeners.add(callback);

            return () => workspaceListeners.delete(callback);
        },
        async openMedia(mediaId: string, filename: string) {
            const { uri, mimeType } = await cacheMediaFile(mediaId, filename);

            if (
                Capacitor.isNativePlatform() &&
                Capacitor.getPlatform() === 'android'
            ) {
                await FileOpener.open({ uri, mimeType });

                return;
            }

            await Share.share({ title: filename, files: [uri] });
        },
        async shareMedia(mediaId: string, filename: string) {
            const { uri } = await cacheMediaFile(mediaId, filename);

            await Share.share({
                title: filename,
                files: [uri],
            });
        },
    };
}

/**
 * Media elements point at /api/media/<id>, which only the core can answer
 * and which isn't a fetch: load each file through the core and show it from
 * a blob URL.
 */
export function installMediaUrls(): void {
    const MEDIA = /^\/api\/media\/[^/]+$/;
    const cache = createMediaUrlCache({
        fetchBlob: async (path) => {
            const response = await coreFetch(
                new Request(new URL(path, window.location.origin)),
            );

            if (!response.ok) {
                throw new Error(
                    `Could not load media ${path} (HTTP ${response.status}).`,
                );
            }

            return response.blob();
        },
        isInUse: (path) =>
            document.querySelector(`[data-media-src="${CSS.escape(path)}"]`) !==
            null,
    });

    window.addEventListener('yeidle:workspace-changed', () => cache.clear());

    const rewrite = (element: Element) => {
        const src = element.getAttribute('src');

        if (src && MEDIA.test(src)) {
            element.setAttribute('data-media-src', src);
            element.removeAttribute('src');
            void cache
                .load(src)
                .then((url) => {
                    if (element.getAttribute('data-media-src') === src) {
                        element.setAttribute('src', url);
                    }
                })
                .catch(() => undefined);
        }
    };

    new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            if (mutation.type === 'attributes') {
                rewrite(mutation.target as Element);
            }

            for (const node of mutation.addedNodes) {
                if (node instanceof Element) {
                    rewrite(node);
                    node.querySelectorAll('[src]').forEach(rewrite);
                }
            }
        }
    }).observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['src'],
    });
}
