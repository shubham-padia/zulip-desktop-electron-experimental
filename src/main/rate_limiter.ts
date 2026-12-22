// Limits how often something happens that a page can ask for as often as it
// likes.
export class RateLimiter {
    readonly #minimum_milliseconds: number;
    #timer: NodeJS.Timeout | undefined;
    #waiting_action: (() => void) | undefined;

    constructor(minimum_milliseconds: number) {
        this.#minimum_milliseconds = minimum_milliseconds;
    }

    // Does this now, or a little later if the last action was a short time ago.
    // Only the newest of the waiting actions happens.
    run(action: () => void): void {
        if (this.#timer !== undefined) {
            this.#waiting_action = action;
            return;
        }
        this.#timer = setTimeout(() => {
            const waiting_action = this.#waiting_action;
            this.#timer = undefined;
            this.#waiting_action = undefined;
            if (waiting_action !== undefined) {
                this.run(waiting_action);
            }
        }, this.#minimum_milliseconds);
        action();
    }
}
