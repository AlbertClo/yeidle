import type { Database } from '@yeidle/core/db/database';
import type { Files } from '@yeidle/core/app/host';

import type { StoragePool } from './sqlite';

/**
 * The core's Files interface in the WebView: files (workspace index,
 * settings, account, media, schema backups) are stored as rowid-backed
 * chunks in one SQLite table so large blobs spill into overflow pages and
 * chunked appends/renames stay O(1). Active workspace databases live in the
 * OPFS storage pool; moving one aside (e.g. `.sqlite.old`) exports its bytes
 * into this table and frees the pool slot.
 */
export function sqliteFiles(db: Database, pool: StoragePool): Files {
    db.transaction(() => {
        db.exec(`
            CREATE TABLE IF NOT EXISTS file_chunks (
                id   INTEGER PRIMARY KEY,
                path TEXT NOT NULL,
                data BLOB NOT NULL
            );
            CREATE INDEX IF NOT EXISTS file_chunks_path ON file_chunks (path, id);
        `);

        if (
            db.get(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'files'",
            ) !== undefined
        ) {
            db.exec(`
                INSERT INTO file_chunks (path, data) SELECT path, data FROM files;
                DROP TABLE files;
            `);
        }
    });

    const isDatabase = (path: string) =>
        /\.sqlite(-journal|-wal|-shm)?$/.test(path);

    const hasChunks = (normalized: string) =>
        db.get('SELECT 1 FROM file_chunks WHERE path = ? LIMIT 1', [
            normalized,
        ]) !== undefined;

    const read = (path: string): Uint8Array => {
        const rows = db.all<{ data: Uint8Array }>(
            'SELECT data FROM file_chunks WHERE path = ? ORDER BY id',
            [normalize(path)],
        );

        if (rows.length === 0) {
            throw new Error(`ENOENT: no such file, open '${path}'`);
        }

        if (rows.length === 1) {
            return rows[0].data;
        }

        const total = rows.reduce((sum, row) => sum + row.data.byteLength, 0);
        const combined = new Uint8Array(total);
        let offset = 0;

        for (const row of rows) {
            combined.set(row.data, offset);
            offset += row.data.byteLength;
        }

        return combined;
    };

    const isFile = (path: string) => {
        const normalized = normalize(path);

        return isDatabase(normalized)
            ? pool.exists(normalized)
            : hasChunks(normalized);
    };

    const isDirectory = (path: string) => {
        const prefix = `${normalize(path).replace(/\/$/, '')}/`;

        return (
            db.get(
                'SELECT 1 FROM file_chunks WHERE path >= ? AND path < ? LIMIT 1',
                [prefix, `${prefix}\ufffd`],
            ) !== undefined ||
            pool.fileNames().some((name) => name.startsWith(prefix))
        );
    };

    const write = (path: string, data: Uint8Array | string) => {
        const normalized = normalize(path);
        const bytes =
            typeof data === 'string' ? new TextEncoder().encode(data) : data;

        db.transaction(() => {
            db.run('DELETE FROM file_chunks WHERE path = ?', [normalized]);
            db.run('INSERT INTO file_chunks (path, data) VALUES (?, ?)', [
                normalized,
                bytes,
            ]);
        });
    };

    const copyChunks = (from: string, to: string) => {
        const source = normalize(from);
        const target = normalize(to);

        if (!hasChunks(source)) {
            throw new Error(`ENOENT: no such file, copy '${from}'`);
        }

        if (source === target) {
            return;
        }

        db.transaction(() => {
            db.run('DELETE FROM file_chunks WHERE path = ?', [target]);
            db.run(
                'INSERT INTO file_chunks (path, data) SELECT ?, data FROM file_chunks WHERE path = ? ORDER BY id',
                [target, source],
            );
        });
    };

    return {
        exists: (path) => isFile(path) || isDirectory(path),
        isFile,
        isDirectory,
        readFile: read,
        readText: (path) => new TextDecoder().decode(read(path)),
        writeFile: write,
        appendFile(path, data) {
            db.run('INSERT INTO file_chunks (path, data) VALUES (?, ?)', [
                normalize(path),
                data,
            ]);
        },
        // Directories exist as soon as something is written under them
        mkdir: () => undefined,
        rename(from, to) {
            const source = normalize(from);
            const target = normalize(to);

            if (isDatabase(source)) {
                if (isDatabase(target)) {
                    throw new Error(
                        'Renaming an active workspace database to another database path is not supported on Android.',
                    );
                }

                if (!pool.exists(source)) {
                    throw new Error(`ENOENT: no such file, rename '${from}'`);
                }

                write(target, pool.exportFile(source));
                pool.unlink(source);

                return;
            }

            if (!hasChunks(source)) {
                throw new Error(`ENOENT: no such file, rename '${from}'`);
            }

            if (source === target) {
                return;
            }

            db.transaction(() => {
                db.run('DELETE FROM file_chunks WHERE path = ?', [target]);
                db.run('UPDATE file_chunks SET path = ? WHERE path = ?', [
                    target,
                    source,
                ]);
            });
        },
        link: copyChunks,
        copy: copyChunks,
        unlink(path) {
            const normalized = normalize(path);

            if (isDatabase(normalized)) {
                if (pool.exists(normalized)) {
                    pool.unlink(normalized);
                }

                return;
            }

            db.run('DELETE FROM file_chunks WHERE path = ?', [normalized]);
        },
        removeDirectory(path) {
            const prefix = `${normalize(path).replace(/\/$/, '')}/`;
            db.run('DELETE FROM file_chunks WHERE path >= ? AND path < ?', [
                prefix,
                `${prefix}\ufffd`,
            ]);

            for (const name of pool.fileNames()) {
                if (name.startsWith(prefix)) {
                    pool.unlink(name);
                }
            }
        },
        size(path) {
            const normalized = normalize(path);

            if (isDatabase(normalized)) {
                if (!pool.exists(normalized)) {
                    throw new Error(`ENOENT: no such file, stat '${path}'`);
                }

                return pool.exportFile(normalized).byteLength;
            }

            const row = db.get<{ parts: number; total: number }>(
                'SELECT COUNT(*) AS parts, COALESCE(SUM(length(data)), 0) AS total FROM file_chunks WHERE path = ?',
                [normalized],
            );

            if (!row || row.parts === 0) {
                throw new Error(`ENOENT: no such file, stat '${path}'`);
            }

            return Number(row.total);
        },
        list(path) {
            const prefix = `${normalize(path).replace(/\/$/, '')}/`;
            const names = new Set<string>();

            for (const candidate of [
                ...db
                    .all<{ path: string }>(
                        'SELECT DISTINCT path FROM file_chunks WHERE path >= ? AND path < ?',
                        [prefix, `${prefix}\ufffd`],
                    )
                    .map((row) => row.path),
                ...pool.fileNames().filter((name) => name.startsWith(prefix)),
            ]) {
                names.add(candidate.slice(prefix.length).split('/')[0]);
            }

            return [...names];
        },
        join: (...parts) => normalize(parts.join('/')),
        dirname: (path) => {
            const normalized = normalize(path);
            const at = normalized.lastIndexOf('/');

            return at <= 0 ? '/' : normalized.slice(0, at);
        },
        basename: (path) => normalize(path).split('/').pop() ?? '',
    };
}

/** Absolute POSIX path with `.` and `..` resolved and no duplicate slashes. */
function normalize(path: string): string {
    const parts: string[] = [];

    for (const part of path.split('/')) {
        if (part === '' || part === '.') {
            continue;
        }

        if (part === '..') {
            parts.pop();
        } else {
            parts.push(part);
        }
    }

    return `/${parts.join('/')}`;
}
