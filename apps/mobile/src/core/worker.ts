/// <reference lib="webworker" />
import { cloudFor } from '@yeidle/core/app/cloud/index';
import { createContext, fileSettings } from '@yeidle/core/app/context';
import type { AppContext } from '@yeidle/core/app/context';
import type { Host } from '@yeidle/core/app/host';
import { createAppServer } from '@yeidle/core/app/server';
import { Workspaces } from '@yeidle/core/app/workspaces';
import type { AppResponse } from '@yeidle/core/http/http';
import type { Router } from '@yeidle/core/http/router';

import { sqliteFiles } from './files';
import { accountBackupValue, recoverFromEviction } from './recovery';
import { openStoragePool } from './sqlite';
import type {
    ClientMessage,
    CoreResponse,
    InitMessage,
    WorkerMessage,
} from './protocol';

/**
 * The core on Android, the counterpart of Electron's main process: it owns
 * the workspace databases and cloud sync, and answers the UI's requests
 * through the same app server (JSON API) the desktop windows use.
 */

declare const self: DedicatedWorkerGlobalScope;

const DATA_DIRECTORY = '/yeidle';
const ACCOUNT_FILE = `${DATA_DIRECTORY}/cloud-account.json`;
const CLOUD_URL =
    import.meta.env.VITE_YEIDLE_CLOUD_URL ?? 'https://app.yeidle.com';

const post = (message: WorkerMessage) => self.postMessage(message);

async function start(
    init: InitMessage,
): Promise<{ router: Router; context: AppContext }> {
    void navigator.storage?.persist?.().catch(() => undefined);

    const pool = await openStoragePool();
    const baseFiles = sqliteFiles(
        pool.open(`${DATA_DIRECTORY}/app-files.sqlite`),
        pool,
    );
    const mirrorAccount = (data: Uint8Array | string | null) => {
        if (data === null) {
            post({ type: 'persist-account', value: null });

            return;
        }

        const text =
            typeof data === 'string' ? data : new TextDecoder().decode(data);
        post({ type: 'persist-account', value: accountBackupValue(text) });
    };
    const files: Host['files'] = {
        ...baseFiles,
        writeFile(path, data) {
            baseFiles.writeFile(path, data);

            if (baseFiles.join(path) === ACCOUNT_FILE) {
                mirrorAccount(data);
            }
        },
        unlink(path) {
            baseFiles.unlink(path);

            if (baseFiles.join(path) === ACCOUNT_FILE) {
                mirrorAccount(null);
            }
        },
    };
    const host: Host = {
        platform: 'android',
        appVersion: import.meta.env.VITE_APP_VERSION ?? '0.1.0',
        dataDirectory: DATA_DIRECTORY,
        files,
        // Files and folders can't be handed to other apps from here yet
        openPath: () => undefined,
        showItemInFolder: () => undefined,
        openExternal: (url) => post({ type: 'open-external', url }),
        cloudUrl: CLOUD_URL,
        deviceName: 'Yeidle on Android',
        fetch: async (url) => {
            const response = await fetch(url);

            return {
                status: response.status,
                contentType: response.headers.get('content-type'),
                bytes: new Uint8Array(await response.arrayBuffer()),
            };
        },
    };
    let context: AppContext;
    const onDocumentsChanged = (documentIds: string[]) => {
        post({ type: 'documents-changed', documentIds });
        cloudFor(context).scheduler.nudge();
    };
    const workspaces = new Workspaces(
        host,
        (path) => pool.open(path),
        (workspace) => workspace.documents.onChange(onDocumentsChanged),
    );
    workspaces.onActiveChange((workspaceId) => {
        post({ type: 'workspace-changed', workspaceId });
        post({ type: 'persist-active-workspace', workspaceId });
    });
    context = createContext(host, workspaces, fileSettings(host));
    const router = createAppServer(context, {
        version: 'mobile',
        // Pages load as Inertia JSON; the WebView's index.html is the shell
        renderHtml: () => '',
    });

    await recoverFromEviction(context, {
        cloudAccount: init.cloudAccount,
        activeWorkspaceId: init.activeWorkspaceId,
    });

    const active = workspaces.active();

    // Seed native Preferences on first boot after upgrading an existing install
    if (init.cloudAccount === null && baseFiles.isFile(ACCOUNT_FILE)) {
        mirrorAccount(baseFiles.readText(ACCOUNT_FILE));
    }

    if (init.activeWorkspaceId !== active.id) {
        post({ type: 'persist-active-workspace', workspaceId: active.id });
    }

    cloudFor(context).scheduler.start();

    return { router, context };
}

let resolveInit: ((init: InitMessage) => void) | null = null;
const initialized = new Promise<InitMessage>((resolve) => {
    resolveInit = resolve;
});
const ready = initialized.then(start);

ready.then(
    () => post({ type: 'ready' }),
    (error: unknown) =>
        post({
            type: 'failed',
            message: error instanceof Error ? error.message : String(error),
        }),
);

self.onmessage = async (event: MessageEvent<ClientMessage>) => {
    const message = event.data;

    if (message.type === 'init') {
        resolveInit?.(message);
        resolveInit = null;

        return;
    }

    const request = message;
    let response: CoreResponse;

    try {
        const { router, context } = await ready;
        const result = await router.handle({
            method: request.method,
            url: new URL(request.url),
            headers: request.headers,
            body: request.body,
            files: request.files,
        });

        response = {
            type: 'response',
            id: request.id,
            status: result.status,
            headers: result.headers,
            body: await responseBody(result.body, context),
        };
    } catch (error) {
        response = {
            type: 'response',
            id: request.id,
            status: 500,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                message: error instanceof Error ? error.message : String(error),
            }),
        };
    }

    post(response);
};

/** The core's response body as bytes or text (files are read, streams joined). */
async function responseBody(
    body: AppResponse['body'],
    context: AppContext,
): Promise<Uint8Array | string | null> {
    if (
        body === null ||
        typeof body === 'string' ||
        body instanceof Uint8Array
    ) {
        return body;
    }

    if ('file' in body) {
        return context.host.files.readFile(body.file);
    }

    let text = '';

    for await (const chunk of body.stream) {
        text += chunk;
    }

    return text;
}
