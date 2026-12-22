import {redraw} from "./redraw.ts";

// Sends a request whose answer does not matter here.  The main process logs why
// a request failed.
export function run(request: Promise<unknown>): void {
    void ignore_failure(request);
}

async function ignore_failure(request: Promise<unknown>): Promise<void> {
    try {
        await request;
    } catch (error) {
        console.error(error);
        // A control that the user changed has to show the old value again.
        redraw();
    }
}
