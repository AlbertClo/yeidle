import { cloudFor } from '@yeidle/core/app/cloud/index';
import type { AppContext } from '@yeidle/core/app/context';

export type NativeSessionBackup = {
    cloudAccount: string | null;
    activeWorkspaceId: string | null;
};

/**
 * Returns the raw account JSON to mirror into native Preferences when signed
 * in, or null when signed out (so eviction never resurrects a signed-out
 * session).
 */
export function accountBackupValue(raw: string): string | null {
    try {
        const parsed = JSON.parse(raw) as { account?: unknown } | null;

        return parsed?.account && typeof parsed.account === 'object'
            ? raw
            : null;
    } catch {
        return null;
    }
}

/**
 * Restores a signed-in cloud session when WebView OPFS storage was evicted
 * while native Preferences survived: writes `cloud-account.json` back,
 * refreshes the cloud workspace catalog (falling back to the cached list if
 * offline), activates the previous cloud workspace, and bootstraps it.
 *
 * Returns true when recovery ran.
 */
export async function recoverFromEviction(
    context: AppContext,
    backup: NativeSessionBackup,
): Promise<boolean> {
    const files = context.host.files;
    const accountPath = files.join(
        context.host.dataDirectory,
        'cloud-account.json',
    );
    const indexPath = files.join(context.host.dataDirectory, 'workspaces.json');

    if (
        backup.cloudAccount === null ||
        files.exists(accountPath) ||
        files.exists(indexPath)
    ) {
        return false;
    }

    const validBackup = accountBackupValue(backup.cloudAccount);

    if (validBackup === null) {
        return false;
    }

    files.mkdir(context.host.dataDirectory);
    files.writeFile(accountPath, validBackup);

    const cloud = cloudFor(context);

    try {
        await cloud.account.refresh();
    } catch {
        // Offline or unreachable: if the token expired, refresh() already
        // cleared cloud-account.json; otherwise seed the catalog from the
        // cached workspace list so the user stays signed in until online.
        const cached = cloud.account.account();

        if (cached === null) {
            return true;
        }

        context.workspaces.syncCloudCatalog(cached.user.id, cached.workspaces);
    }

    const cloudWorkspaces = context.workspaces
        .all()
        .filter((workspace) => workspace.cloud_status !== 'local');
    const target =
        cloudWorkspaces.find(
            (workspace) => workspace.id === backup.activeWorkspaceId,
        ) ?? cloudWorkspaces[0];

    if (target) {
        context.workspaces.activate(target.id);
        context.workspaces.active();
        await cloud.account.syncActiveWorkspace().catch(() => undefined);
    }

    return true;
}
