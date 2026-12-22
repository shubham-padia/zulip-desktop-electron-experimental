import type {App} from "electron/main";

import {find_app_image} from "./app_image.ts";
import type {Updater} from "./updater.ts";

export async function restart_app({
    app,
    updater,
    program,
    arguments_,
}: {
    app: Pick<App, "relaunch" | "quit">;
    updater: Pick<Updater, "install"> | undefined;
    program: {environment: NodeJS.ProcessEnv; executable_path: string};
    arguments_: string[];
}): Promise<void> {
    // Quitting installs an update that is ready.  The app must not start again
    // before that has finished, so leave the restart to the installer.
    if ((await updater?.install()) === true) {
        return;
    }
    app.relaunch({
        // An AppImage runs from a temporary folder that is gone after it quits.
        execPath: find_app_image(program) ?? program.executable_path,
        args: arguments_,
    });
    app.quit();
}
