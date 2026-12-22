import {once} from "node:events";

// On macOS, electron-updater hands the download to Squirrel, which can still
// refuse it, for example because of its signature.
export async function wait_for_squirrel(
    squirrel: NodeJS.EventEmitter,
    download: Promise<unknown>,
): Promise<void> {
    const controller = new AbortController();
    try {
        await Promise.all([
            download,
            once(squirrel, "update-downloaded", {signal: controller.signal}),
        ]);
    } finally {
        controller.abort();
    }
}
