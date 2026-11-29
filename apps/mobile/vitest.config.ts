import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.resolve(root, '../electron/src/renderer/src');

export default defineConfig({
    resolve: {
        alias: {
            '@': renderer,
        },
    },
    test: {
        include: ['src/**/*.test.ts'],
    },
});
