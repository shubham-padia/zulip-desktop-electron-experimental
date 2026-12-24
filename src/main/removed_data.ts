import type {ClearStorageDataOptions, Session} from "electron/main";

import type {OrganizationStore, RemovedOrganization} from "./organization_store.ts";

const STORAGES_EXCEPT_COOKIES: NonNullable<ClearStorageDataOptions["storages"]> = [
    "cachestorage",
    "filesystem",
    "indexdb",
    "localstorage",
    "serviceworkers",
];

type RemovedSession = Pick<Session, "clearAuthCache" | "clearCache" | "clearStorageData">;

// Deletes the login and everything else that the web app of a removed
// organization has stored on this computer.  Also finishes what an earlier run
// of the app could not delete.
export function delete_removed_data({
    organizations,
    app_session,
    get_session,
    report_failure,
}: {
    organizations: OrganizationStore;
    // The session of what the app itself asks servers for.
    app_session: Pick<Session, "clearCache" | "clearStorageData">;
    get_session: (partition: string) => RemovedSession;
    report_failure: () => void;
}): void {
    // Something that fails waits for the next start.
    const started = new Set<RemovedOrganization>();

    async function delete_data(removed: RemovedOrganization): Promise<void> {
        const other_urls_in_session = organizations.organizations
            .filter(({session_partition}) => session_partition === removed.session_partition)
            .map(({url}) => url);
        try {
            await Promise.all([
                clear_session(
                    get_session(removed.session_partition),
                    removed.url,
                    other_urls_in_session,
                ),
                // This has the organization's icon and address.  The app doesn't
                // need what it has of the others there.
                app_session.clearCache(),
                app_session.clearStorageData({storages: ["cookies"]}),
            ]);
        } catch (error) {
            console.error("Could not delete the data of a removed organization.", error);
            report_failure();
            return;
        }
        try {
            organizations.forget_removed(removed);
        } catch (error) {
            // The next start deletes nothing, and then tries this again.
            console.error("Could not save that the data of an organization is gone.", error);
        }
    }

    function delete_all(): void {
        for (const removed of organizations.removed_organizations) {
            if (!started.has(removed)) {
                started.add(removed);
                void delete_data(removed);
            }
        }
    }

    delete_all();
    organizations.on("change", delete_all);
}

async function clear_session(
    session: RemovedSession,
    removed_url: string,
    other_urls_in_session: string[],
): Promise<void> {
    if (other_urls_in_session.length === 0) {
        await Promise.all([
            session.clearStorageData(),
            session.clearCache(),
            session.clearAuthCache(),
        ]);
        return;
    }
    // The other organizations keep their logins and drafts.  They only have to
    // fill the cache again.
    const {origin, hostname} = new URL(removed_url);
    // A server can move away from an address, and another one can move there.
    if (other_urls_in_session.some((url) => new URL(url).origin === origin)) {
        return;
    }
    // Cookies ignore the port, so nothing tells whose they are.
    const are_cookies_shared = other_urls_in_session.some(
        (url) => new URL(url).hostname === hostname,
    );
    await Promise.all([
        session.clearStorageData({
            origin,
            ...(are_cookies_shared && {storages: STORAGES_EXCEPT_COOKIES}),
        }),
        session.clearCache(),
    ]);
}
