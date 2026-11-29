/**
 * Bounded LRU cache of blob URLs for `/api/media/*` resources fetched from
 * the core worker. Failed responses are never cached, evicted entries are
 * revoked with `URL.revokeObjectURL`, and `clear()` releases everything on
 * workspace switch.
 */
export type MediaUrlCache = {
    load(path: string): Promise<string>;
    clear(): void;
};

export function createMediaUrlCache(options: {
    fetchBlob: (path: string) => Promise<Blob>;
    maxEntries?: number;
    isInUse?: (path: string) => boolean;
    createObjectURL?: (blob: Blob) => string;
    revokeObjectURL?: (url: string) => void;
}): MediaUrlCache {
    const maxEntries = options.maxEntries ?? 100;
    const isInUse = options.isInUse ?? (() => false);
    const createObjectURL =
        options.createObjectURL ?? ((blob) => URL.createObjectURL(blob));
    const revokeObjectURL =
        options.revokeObjectURL ?? ((url) => URL.revokeObjectURL(url));

    const pending = new Map<string, Promise<string>>();
    const urls = new Map<string, string>();
    let generation = 0;

    const evictIfNeeded = () => {
        for (const [path, url] of urls) {
            if (urls.size <= maxEntries) {
                break;
            }

            if (isInUse(path)) {
                continue;
            }

            urls.delete(path);
            pending.delete(path);
            revokeObjectURL(url);
        }
    };

    return {
        load(path: string): Promise<string> {
            const existing = pending.get(path);

            if (existing) {
                // Move to MRU position
                pending.delete(path);
                pending.set(path, existing);
                const resolved = urls.get(path);

                if (resolved !== undefined) {
                    urls.delete(path);
                    urls.set(path, resolved);
                }

                return existing;
            }

            const currentGeneration = generation;
            const request = options
                .fetchBlob(path)
                .then((blob) => {
                    const url = createObjectURL(blob);

                    if (currentGeneration !== generation) {
                        revokeObjectURL(url);

                        throw new Error(
                            'Workspace changed while loading media.',
                        );
                    }

                    urls.set(path, url);
                    evictIfNeeded();

                    return url;
                })
                .catch((error) => {
                    if (pending.get(path) === request) {
                        pending.delete(path);
                    }

                    throw error;
                });

            pending.set(path, request);

            return request;
        },

        clear(): void {
            generation++;

            for (const url of urls.values()) {
                revokeObjectURL(url);
            }

            urls.clear();
            pending.clear();
        },
    };
}
