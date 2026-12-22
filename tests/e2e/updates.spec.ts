import {expect, test} from "./lib/fixtures.ts";

test("the window does not stay open when an update is installed", async ({app, shell}) => {
    await expect(shell.getByRole("main")).toBeAttached();
    await app.evaluate(
        async ({app: electron_app, BrowserWindow, autoUpdater}) =>
            new Promise<void>((resolve) => {
                electron_app.on("will-quit", (event) => {
                    // Stay, so that the test can get this answer.
                    event.preventDefault();
                    resolve();
                });
                autoUpdater.emit("before-quit-for-update");
                BrowserWindow.getAllWindows()[0]!.close();
            }),
    );
});
