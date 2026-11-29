import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    echoes: [] as Array<Record<string, any>>,
    requestCloudExchange: vi.fn().mockResolvedValue(true),
}));

vi.mock('laravel-echo', () => {
    class FakeConnection {
        handlers = new Map<string, Array<(payload?: any) => void>>();

        bind(event: string, callback: (payload?: any) => void): void {
            const handlers = this.handlers.get(event) ?? [];
            handlers.push(callback);
            this.handlers.set(event, handlers);
        }

        emit(event: string, payload?: any): void {
            for (const handler of this.handlers.get(event) ?? []) {
                handler(payload);
            }
        }
    }

    class FakeChannel {
        subscribedCallback: (() => void) | null = null;
        errorCallback: ((error: Record<string, unknown>) => void) | null = null;

        listen(): this {
            return this;
        }

        subscribed(callback: () => void): this {
            this.subscribedCallback = callback;

            return this;
        }

        error(callback: (error: Record<string, unknown>) => void): this {
            this.errorCallback = callback;

            return this;
        }
    }

    return {
        default: class FakeEcho {
            connection = new FakeConnection();
            channel = new FakeChannel();
            privateChannel = '';
            disconnected = false;
            connector = { pusher: { connection: this.connection } };

            constructor(public options: Record<string, unknown>) {
                mocks.echoes.push(this);
            }

            private(name: string): FakeChannel {
                this.privateChannel = name;

                return this.channel;
            }

            disconnect(): void {
                this.disconnected = true;
            }
        },
    };
});

vi.mock('pusher-js', () => ({ default: class FakePusher {} }));

vi.mock('./cloud', () => ({
    requestCloudExchange: mocks.requestCloudExchange,
}));

const enabledConfig = {
    enabled: true,
    workspace_id: 'workspace-1',
    app_key: 'app-key',
    host: 'localhost',
    port: 8080,
    scheme: 'http',
};

beforeEach(() => {
    mocks.echoes.length = 0;
    mocks.requestCloudExchange.mockClear();
});

afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
});

describe('realtime health', () => {
    it('becomes connected only after the private channel subscribes', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve(enabledConfig),
            }),
        );
        const { realtimeHealth, refreshRealtimeSync } =
            await import('./realtime');

        await refreshRealtimeSync();

        expect(realtimeHealth.state).toBe('connecting');
        expect(mocks.echoes).toHaveLength(1);
        const echo = mocks.echoes[0];
        expect(echo.privateChannel).toBe('workspaces.workspace-1.sync');

        echo.connection.emit('connected');
        expect(mocks.requestCloudExchange).not.toHaveBeenCalled();
        expect(realtimeHealth.state).toBe('connecting');

        echo.channel.subscribedCallback?.();
        expect(realtimeHealth.state).toBe('connected');
        expect(realtimeHealth.error).toBeNull();
        expect(mocks.requestCloudExchange).toHaveBeenCalledOnce();
    });

    it('reports when realtime delivery is unavailable', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve(enabledConfig),
            }),
        );
        const { realtimeHealth, refreshRealtimeSync } =
            await import('./realtime');

        await refreshRealtimeSync();
        mocks.echoes[0].connection.emit('state_change', {
            previous: 'connecting',
            current: 'unavailable',
        });

        expect(realtimeHealth.state).toBe('unavailable');
        expect(realtimeHealth.error).toBeNull();
    });

    it('reports private-channel authorization errors', async () => {
        vi.useFakeTimers();
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve(enabledConfig),
            }),
        );
        const { realtimeHealth, refreshRealtimeSync } =
            await import('./realtime');

        await refreshRealtimeSync();
        mocks.echoes[0].channel.errorCallback?.({ status: 403 });

        expect(realtimeHealth.state).toBe('error');
        expect(realtimeHealth.error).toBe(
            'Realtime channel authorization failed (403).',
        );
        expect(mocks.echoes[0].disconnected).toBe(true);

        await vi.advanceTimersByTimeAsync(15000);
        expect(mocks.echoes).toHaveLength(2);
        expect(realtimeHealth.state).toBe('connecting');
    });

    it('stays disabled when cloud realtime is not configured', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({ enabled: false }),
            }),
        );
        const { realtimeHealth, refreshRealtimeSync } =
            await import('./realtime');

        await refreshRealtimeSync();

        expect(realtimeHealth.state).toBe('disabled');
        expect(mocks.echoes).toHaveLength(0);
    });

    it('reconnects on refresh when the previous socket is disconnected or unavailable', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve(enabledConfig),
            }),
        );
        const { realtimeHealth, refreshRealtimeSync } =
            await import('./realtime');

        await refreshRealtimeSync();
        mocks.echoes[0].channel.subscribedCallback?.();
        expect(realtimeHealth.state).toBe('connected');

        // A healthy socket with the same config is kept as-is.
        await refreshRealtimeSync();
        expect(mocks.echoes).toHaveLength(1);

        // Once the socket drops, refreshRealtimeSync() tears it down and reconnects.
        mocks.echoes[0].connection.emit('state_change', {
            previous: 'connected',
            current: 'unavailable',
        });
        expect(realtimeHealth.state).toBe('unavailable');

        await refreshRealtimeSync();
        expect(mocks.echoes[0].disconnected).toBe(true);
        expect(mocks.echoes).toHaveLength(2);
        expect(realtimeHealth.state).toBe('connecting');
    });

    it('exchanges with the cloud and reconnects when the window comes back online', async () => {
        const listeners = new Map<string, Array<() => void>>();
        vi.stubGlobal('window', {
            addEventListener: (event: string, listener: () => void) => {
                const list = listeners.get(event) ?? [];
                list.push(listener);
                listeners.set(event, list);
            },
        });
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({
                ok: true,
                json: () => Promise.resolve(enabledConfig),
            }),
        );

        const { initializeRealtimeSync } = await import('./realtime');

        initializeRealtimeSync();
        await vi.waitFor(() => {
            expect(mocks.echoes).toHaveLength(1);
        });
        await new Promise((resolve) => setTimeout(resolve, 0));

        mocks.echoes[0].connection.emit('state_change', {
            previous: 'connecting',
            current: 'disconnected',
        });

        for (const listener of listeners.get('online') ?? []) {
            listener();
        }

        await vi.waitFor(() => {
            expect(mocks.echoes).toHaveLength(2);
        });
        expect(mocks.requestCloudExchange).toHaveBeenCalledOnce();
    });

    it('authorizes private channels through fetch instead of XHR', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce({
                ok: true,
                json: () => Promise.resolve(enabledConfig),
            })
            .mockResolvedValueOnce({
                ok: true,
                json: () => Promise.resolve({ auth: 'app-key:sig' }),
            })
            .mockResolvedValueOnce({
                ok: false,
                status: 403,
            });
        vi.stubGlobal('fetch', fetchMock);

        const { refreshRealtimeSync } = await import('./realtime');
        await refreshRealtimeSync();

        const { customHandler } = mocks.echoes[0].options.channelAuthorization;
        const okCallback = vi.fn();
        customHandler(
            {
                socketId: '123.456',
                channelName: 'private-workspaces.workspace-1.sync',
            },
            okCallback,
        );
        await vi.waitFor(() => {
            expect(okCallback).toHaveBeenCalledWith(null, {
                auth: 'app-key:sig',
            });
        });
        expect(fetchMock).toHaveBeenCalledWith('/api/cloud/broadcasting-auth', {
            method: 'POST',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                socket_id: '123.456',
                channel_name: 'private-workspaces.workspace-1.sync',
            }),
        });

        const errCallback = vi.fn();
        customHandler(
            {
                socketId: '123.456',
                channelName: 'private-workspaces.workspace-1.sync',
            },
            errCallback,
        );
        await vi.waitFor(() => {
            expect(errCallback).toHaveBeenCalledOnce();
        });
        const [error, data] = errCallback.mock.calls[0];
        expect(error).toBeInstanceOf(Error);
        expect(error.status).toBe(403);
        expect(data).toBeNull();
    });
});
