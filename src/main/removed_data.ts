import type {Session} from "electron/main";

import type {OrganizationStore, RemovedOrganization} from "./organization_store.ts";

type RemovedSession = Pick<Session, "clearAuthCache" | "clearCache" | "clearStorageData">;

// Deletes the login and everything else that the web app of a removed
// organization has stored on this computer.  Also finishes what an earlier run
// of the app could not delete.
export function delete_removed_data({
    organizations,
    get_session,
    report_failure,
}: {
    organizations: OrganizationStore;
    get_session: (partition: string) => RemovedSession;
    report_failure: () => void;
}): void {
    // Something that fails waits for the next start.
    const started = new Set<RemovedOrganization>();

    async function delete_data(removed: RemovedOrganization): Promise<void> {
        try {
            await clear_session(get_session(removed.session_partition));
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

async function clear_session(session: RemovedSession): Promise<void> {
    await Promise.all([session.clearStorageData(), session.clearCache(), session.clearAuthCache()]);
}
