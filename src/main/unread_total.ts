import {EventEmitter} from "node:events";

// Where the count comes from.
type UnreadSource = {
    readonly total_unread_count: number;
    on: (event: "change", listener: () => void) => unknown;
};

// The number of unread messages in all organizations.  Emits "change" only when
// the number changes.
export class UnreadTotal extends EventEmitter<{change: []}> {
    count = 0;

    constructor(source: UnreadSource) {
        super();
        source.on("change", () => {
            if (source.total_unread_count !== this.count) {
                this.count = source.total_unread_count;
                this.emit("change");
            }
        });
    }
}
