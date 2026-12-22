import {EventEmitter} from "node:events";

import {type NativeImage, nativeImage} from "electron/common";

import type {UnreadImage} from "../shared/shell_ipc.ts";

// Where the count comes from.
type UnreadSource = {
    readonly total_unread_count: number;
    on: (event: "change", listener: () => void) => unknown;
};

// The number of unread messages in all organizations.  Emits "change" when the
// number changes, and again when the picture of it is ready.
export class UnreadTotal extends EventEmitter<{change: []}> {
    count = 0;
    // The number as a picture, for places that can only show a picture.  Null
    // until the shell has drawn it.
    image: NativeImage | null = null;

    constructor(source: UnreadSource) {
        super();
        source.on("change", () => {
            if (source.total_unread_count !== this.count) {
                this.count = source.total_unread_count;
                this.image = null;
                this.emit("change");
            }
        });
    }

    // The number to draw, on the one system that needs a picture.
    get wanted_image(): number | null {
        return process.platform === "win32" && this.count > 0 && this.image === null
            ? this.count
            : null;
    }

    set_image({unread_count, png_url}: UnreadImage): void {
        // The number may have changed while the shell was drawing.
        if (unread_count === this.count) {
            this.image = nativeImage.createFromDataURL(png_url);
            this.emit("change");
        }
    }
}
