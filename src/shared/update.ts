// Where people can download the app themselves. zulip.com only has
// zulip-desktop.
export const RELEASES_URL =
    "https://github.com/shubham-padia/zulip-desktop-electron-experimental/releases";

// Whether there is a newer version of the app.
export type UpdateStatus =
    // This copy of the app cannot look for updates, such as a build from source.
    | {status: "unavailable"}
    // The app has not found an update. It may not have looked yet.
    | {status: "idle"}
    | {status: "checking"}
    | {status: "up_to_date"}
    // The check failed, perhaps only because the computer is offline.
    | {status: "failed"; is_offline: boolean}
    // Waits for the user, or for the package manager.
    | {status: "available"; version: string}
    | {status: "downloading"; version: string}
    | {status: "download_failed"; version: string; is_offline: boolean}
    | {status: "install_failed"; version: string}
    // The app installs it when it quits.
    | {status: "ready"; version: string};
