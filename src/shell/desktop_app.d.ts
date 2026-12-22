import type {DesktopApp} from "../shared/shell_ipc.ts";

declare global {
    // Exposed by src/preload/shell.ts.
    const desktop_app: DesktopApp;
}
