import Echo from 'laravel-echo';
import Pusher from 'pusher-js';
import type { ChannelAuthorizationOptions } from 'pusher-js/types/src/core/auth/options';
import { reactive, readonly } from 'vue';

import { requestCloudExchange } from './cloud';

/**
 * Pusher's default ajax transport uses XMLHttpRequest, which bypasses mobile's
 * fetch-intercepting worker bridge. Authorize private/presence channels via
 * fetch() so both Electron and Capacitor route through the local core.
 */
export function fetchChannelAuthorization(
    endpoint: string,
): ChannelAuthorizationOptions {
    return {
        customHandler: ({ socketId, channelName }, callback) => {
            void fetch(endpoint, {
                method: 'POST',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    socket_id: socketId,
                    channel_name: channelName,
                }),
            })
                .then(async (response) => {
                    if (!response.ok) {
                        const error = Object.assign(
                            new Error(
                                `Realtime channel authorization failed (${response.status}).`,
                            ),
                            { status: response.status },
                        );
                        callback(error, null);

                        return;
                    }

                    callback(null, await response.json());
                })
                .catch((error: unknown) => {
                    callback(
                        error instanceof Error
                            ? error
                            : new Error(String(error)),
                        null,
                    );
                });
        },
    };
}

interface RealtimeConfig {
    enabled: boolean;
    workspace_id?: string;
    app_key?: string;
    host?: string;
    port?: number;
    scheme?: 'http' | 'https';
    /** Who this window is signed in as, for labelling its cursor elsewhere. */
    user?: { id: string; name: string | null } | null;
    device_name?: string | null;
}

/** The live connection, for page presence channels. */
export interface RealtimeConnection {
    echo: Echo<'reverb'>;
    workspaceId: string;
    user: { id: string; name: string | null } | null;
    deviceName: string | null;
}

export type RealtimeConnectionState =
    | 'disabled'
    | 'connecting'
    | 'connected'
    | 'unavailable'
    | 'failed'
    | 'disconnected'
    | 'error';

export interface RealtimeHealth {
    state: RealtimeConnectionState;
    error: string | null;
}

const mutableRealtimeHealth = reactive<RealtimeHealth>({
    state: 'disabled',
    error: null,
});

export const realtimeHealth = readonly(mutableRealtimeHealth);

let echo: Echo<'reverb'> | null = null;
let activeConfig = '';
let connection: RealtimeConnection | null = null;

/** The connection once its workspace channel is subscribed, else null. */
export function realtimeConnection(): RealtimeConnection | null {
    return realtimeHealth.state === 'connected' ? connection : null;
}
let configRequest: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let onlineListenerAttached = false;

function setRealtimeHealth(
    state: RealtimeConnectionState,
    error: string | null = null,
): void {
    mutableRealtimeHealth.state = state;
    mutableRealtimeHealth.error = error;
}

function stopRealtimeSync(
    state: RealtimeConnectionState = 'disabled',
    error: string | null = null,
): void {
    echo?.disconnect();
    echo = null;
    connection = null;
    activeConfig = '';
    setRealtimeHealth(state, error);
}

function clearConfigRetry(): void {
    if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
    }
}

function scheduleConfigRetry(error: string): void {
    setRealtimeHealth('error', error);

    if (retryTimer !== null) {
        return;
    }

    retryTimer = setTimeout(() => {
        retryTimer = null;
        void refreshRealtimeSync();
    }, 15000);
}

function isUsableConfig(
    config: RealtimeConfig,
): config is Required<RealtimeConfig> {
    return (
        config.enabled === true &&
        typeof config.workspace_id === 'string' &&
        config.workspace_id.length > 0 &&
        typeof config.app_key === 'string' &&
        config.app_key.length > 0 &&
        typeof config.host === 'string' &&
        config.host.length > 0 &&
        typeof config.port === 'number' &&
        (config.scheme === 'http' || config.scheme === 'https')
    );
}

function connectionErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message) {
        return error.message;
    }

    if (typeof error === 'object' && error !== null) {
        const record = error as Record<string, unknown>;
        const message = record.message;

        if (typeof message === 'string' && message) {
            return message;
        }

        const nestedError = record.error;

        if (typeof nestedError === 'object' && nestedError !== null) {
            const nested = nestedError as Record<string, unknown>;
            const data = nested.data;

            if (typeof data === 'object' && data !== null) {
                const detail = (data as Record<string, unknown>).message;

                if (typeof detail === 'string' && detail) {
                    return detail;
                }
            }
        }
    }

    return 'Realtime connection failed.';
}

function updateConnectionState(state: string): void {
    switch (state) {
        case 'initialized':
        case 'connecting':
        case 'connected':
            // The private channel still has to authenticate before realtime
            // delivery is genuinely available.
            setRealtimeHealth('connecting');
            break;
        case 'unavailable':
            setRealtimeHealth('unavailable');
            break;
        case 'failed':
            setRealtimeHealth('failed', 'WebSockets are not available.');
            break;
        case 'disconnected':
            setRealtimeHealth('disconnected');
            break;
    }
}

async function configureRealtimeSync(): Promise<void> {
    try {
        const response = await fetch('/api/cloud/realtime-config', {
            headers: { Accept: 'application/json' },
        });

        if (!response.ok) {
            scheduleConfigRetry(
                `Could not load realtime configuration (${response.status}).`,
            );

            return;
        }

        const config = (await response.json()) as RealtimeConfig;

        if (!config.enabled) {
            stopRealtimeSync();
            clearConfigRetry();

            return;
        }

        if (!isUsableConfig(config)) {
            scheduleConfigRetry('The realtime configuration is incomplete.');

            return;
        }

        clearConfigRetry();

        const signature = JSON.stringify(config);
        const healthy =
            realtimeHealth.state === 'connected' ||
            realtimeHealth.state === 'connecting';

        if (echo !== null && signature === activeConfig && healthy) {
            return;
        }

        stopRealtimeSync('connecting');
        activeConfig = signature;
        echo = new Echo<'reverb'>({
            broadcaster: 'reverb',
            key: config.app_key,
            wsHost: config.host,
            wsPort: config.port,
            wssPort: config.port,
            forceTLS: config.scheme === 'https',
            enabledTransports: ['ws', 'wss'],
            channelAuthorization: fetchChannelAuthorization(
                '/api/cloud/broadcasting-auth',
            ),
            Pusher,
        });

        connection = {
            echo,
            workspaceId: config.workspace_id,
            user: config.user ?? null,
            deviceName: config.device_name ?? null,
        };
        const socket = echo.connector.pusher.connection;
        socket.bind('state_change', ({ current }: { current: string }) => {
            updateConnectionState(current);
        });
        socket.bind('error', (error: unknown) => {
            setRealtimeHealth('error', connectionErrorMessage(error));
        });

        echo.private(`workspaces.${config.workspace_id}.sync`)
            // The cloud's document log grew: the app pulls (and skips this
            // device's own updates)
            .listen('.updates.committed', () => {
                void requestCloudExchange();
            })
            .subscribed(() => {
                setRealtimeHealth('connected');
                void requestCloudExchange();
            })
            .error((error: Record<string, unknown>) => {
                const status = error.status;
                const suffix = typeof status === 'number' ? ` (${status})` : '';
                const message = `Realtime channel authorization failed${suffix}.`;
                stopRealtimeSync('error', message);
                scheduleConfigRetry(message);
            });
    } catch (error) {
        const message = connectionErrorMessage(error);
        stopRealtimeSync('error', message);
        scheduleConfigRetry(message);
    }
}

export function refreshRealtimeSync(): Promise<void> {
    if (configRequest === null) {
        configRequest = configureRealtimeSync().finally(() => {
            configRequest = null;
        });
    }

    return configRequest;
}

export function initializeRealtimeSync(): void {
    void refreshRealtimeSync();

    if (typeof window !== 'undefined' && !onlineListenerAttached) {
        onlineListenerAttached = true;
        window.addEventListener('online', () => {
            void requestCloudExchange();
            void refreshRealtimeSync();
        });
    }
}
