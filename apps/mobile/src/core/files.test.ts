import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { openNodeDatabase } from '@yeidle/core/db/nodeSqlite';
import { openWorkspaceDatabase, SCHEMA_VERSION } from '@yeidle/core/db/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { sqliteFiles } from './files';
import type { StoragePool } from './sqlite';

let directory: string;

function memoryPool(root: string): StoragePool {
    const dbFiles = new Set<string>();
    const diskPath = (virtualPath: string) =>
        path.join(root, virtualPath.replace(/^\/+/, ''));

    return {
        open(virtualPath: string) {
            const target = diskPath(virtualPath);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            dbFiles.add(virtualPath);

            return openNodeDatabase(target);
        },
        exists: (virtualPath: string) => dbFiles.has(virtualPath),
        exportFile(virtualPath: string) {
            if (!dbFiles.has(virtualPath)) {
                throw new Error(`Not in pool: ${virtualPath}`);
            }

            return new Uint8Array(fs.readFileSync(diskPath(virtualPath)));
        },
        unlink(virtualPath: string) {
            dbFiles.delete(virtualPath);
            fs.rmSync(diskPath(virtualPath), { force: true });
        },
        fileNames: () => [...dbFiles],
    };
}

beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yeidle-mobile-files-'));
});

afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
});

describe('sqliteFiles', () => {
    it('stores chunked appends without rewriting earlier chunks and supports O(1) rename and size', () => {
        const db = openNodeDatabase(':memory:');
        const files = sqliteFiles(db, memoryPool(directory));

        files.writeFile('/yeidle/uploads/assembled', new Uint8Array());
        files.appendFile(
            '/yeidle/uploads/assembled',
            new Uint8Array([1, 2, 3]),
        );
        files.appendFile('/yeidle/uploads/assembled', new Uint8Array([4, 5]));
        files.appendFile('/yeidle/uploads/assembled', new Uint8Array([6]));

        expect(files.size('/yeidle/uploads/assembled')).toBe(6);
        expect([...files.readFile('/yeidle/uploads/assembled')]).toEqual([
            1, 2, 3, 4, 5, 6,
        ]);

        files.rename('/yeidle/uploads/assembled', '/yeidle/media/abc');
        expect(files.exists('/yeidle/uploads/assembled')).toBe(false);
        expect(files.size('/yeidle/media/abc')).toBe(6);
        expect([...files.readFile('/yeidle/media/abc')]).toEqual([
            1, 2, 3, 4, 5, 6,
        ]);

        files.copy('/yeidle/media/abc', '/yeidle/media/def');
        expect(files.list('/yeidle/media').sort()).toEqual(['abc', 'def']);

        files.removeDirectory('/yeidle/media');
        expect(files.exists('/yeidle/media/abc')).toBe(false);
        expect(files.exists('/yeidle/media/def')).toBe(false);
        db.close();
    });

    it('migrates rows from a legacy WITHOUT ROWID files table', () => {
        const db = openNodeDatabase(':memory:');
        db.exec(`
            CREATE TABLE files (
                path TEXT PRIMARY KEY,
                data BLOB NOT NULL
            ) WITHOUT ROWID;
        `);
        db.run('INSERT INTO files (path, data) VALUES (?, ?)', [
            '/yeidle/workspaces.json',
            new TextEncoder().encode('{"ok":true}'),
        ]);

        const files = sqliteFiles(db, memoryPool(directory));

        expect(files.readText('/yeidle/workspaces.json')).toBe('{"ok":true}');
        expect(
            db.get(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'files'",
            ),
        ).toBeUndefined();
        db.close();
    });

    it('sets aside a workspace database from an older schema version', () => {
        const db = openNodeDatabase(':memory:');
        const pool = memoryPool(directory);
        const files = sqliteFiles(db, pool);
        const workspacePath = '/yeidle/workspaces/w1.sqlite';

        const oldDb = pool.open(workspacePath);
        oldDb.exec('CREATE TABLE nodes (id TEXT); PRAGMA user_version = 3');
        oldDb.exec("INSERT INTO nodes VALUES ('legacy')");
        oldDb.close();

        const { db: fresh, setAside } = openWorkspaceDatabase(
            (p) => pool.open(p),
            files,
            workspacePath,
        );

        expect(setAside).toBe(`${workspacePath}.old`);
        expect(files.isFile(setAside!)).toBe(true);
        expect(files.size(setAside!)).toBeGreaterThan(0);
        expect(
            fresh.get<{ user_version: number }>('PRAGMA user_version')!
                .user_version,
        ).toBe(SCHEMA_VERSION);
        expect(
            fresh.get("SELECT 1 FROM sqlite_master WHERE name = 'nodes'"),
        ).toBeUndefined();

        // A second schema bump picks .2.old without colliding with the first backup
        fresh.exec('PRAGMA user_version = 2');
        fresh.close();

        const second = openWorkspaceDatabase(
            (p) => pool.open(p),
            files,
            workspacePath,
        );
        expect(second.setAside).toBe(`${workspacePath}.2.old`);
        expect(files.isFile(`${workspacePath}.old`)).toBe(true);
        expect(files.isFile(`${workspacePath}.2.old`)).toBe(true);

        second.db.close();
        db.close();
    });
});
