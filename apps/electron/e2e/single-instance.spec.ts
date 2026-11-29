import path from 'node:path';

import { _electron } from '@playwright/test';

import { createPage, expect, openPage, outline, test } from './fixtures';

test('launching the app again opens a window in the running app', async ({
    electronApp,
    page,
    dataDirectory,
}) => {
    const windowCount = () =>
        electronApp.evaluate(
            ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
        );
    await expect(page.getByText('All Pages').first()).toBeVisible();
    expect(await windowCount()).toBe(1);

    // The second process hands over to the running app and quits, so
    // Playwright may report it as failing to launch
    await _electron
        .launch({
            args: [path.resolve(import.meta.dirname, '..')],
            env: {
                ...process.env,
                YEIDLE_DATA_DIR: dataDirectory,
                YEIDLE_CLOUD_URL: 'http://127.0.0.1:9',
                ELECTRON_RENDERER_URL: '',
            },
            timeout: 10_000,
        })
        .then((second) => second.close())
        .catch(() => undefined);

    await expect.poll(windowCount).toBe(2);
});

test('the new-window shortcut and command open another window', async ({
    electronApp,
    page,
}) => {
    const windowCount = () =>
        electronApp.evaluate(
            ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
        );
    await expect(page.getByText('All Pages').first()).toBeVisible();

    await page.keyboard.press('Control+Shift+N');
    await expect.poll(windowCount).toBe(2);

    await page.getByText('Command Palette').first().click();
    await page.getByPlaceholder('Type a command…').fill('new window');
    await page.keyboard.press('Enter');
    await expect.poll(windowCount).toBe(3);
});

test('switching workspaces flushes edits, isolates pages, and updates other windows', async ({
    electronApp,
    page,
}) => {
    await createPage(page, 'Alpha');
    await page.keyboard.type('First line');

    // Open a second window on the same workspace
    const secondWindowPromise = electronApp.waitForEvent('window');
    await page.keyboard.press('Control+Shift+N');
    const secondWindow = await secondWindowPromise;
    await expect(secondWindow.getByText('All Pages').first()).toBeVisible({
        timeout: 15_000,
    });
    await expect(
        secondWindow.getByRole('button', { name: 'Personal' }),
    ).toBeVisible();

    // Type right before creating/switching to a new workspace (tests flush before switch
    // and ensures unmount does not leak Alpha into Research)
    await page.keyboard.press('Enter');
    await page.keyboard.type('Flushed before switch');

    await page.getByRole('button', { name: 'Personal' }).click();
    await page.getByRole('menuitem', { name: 'New Workspace' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill('Research');
    await dialog.getByRole('button', { name: 'Create' }).click();

    // Window 1 is now in Research and has no leaked pages from Personal
    await expect(page.getByRole('button', { name: 'Research' })).toBeVisible({
        timeout: 10_000,
    });
    const researchPages = await page.evaluate(async () => {
        const res = await fetch('/api/pages', {
            headers: { Accept: 'application/json' },
        });

        return (await res.json()) as { title: string }[];
    });
    expect(researchPages.map((p) => p.title)).not.toContain('Alpha');

    // Window 2 followed the workspace switch automatically
    await expect(
        secondWindow.getByRole('button', { name: 'Research' }),
    ).toBeVisible({ timeout: 10_000 });

    // Switching back to Personal preserves the edit typed right before switching
    await page.getByRole('button', { name: 'Research' }).click();
    await page.getByRole('menuitem', { name: 'Personal', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Personal' })).toBeVisible({
        timeout: 10_000,
    });
    await openPage(page, 'Alpha');
    await expect
        .poll(() => outline(page))
        .toEqual(['First line', 'Flushed before switch']);
});
