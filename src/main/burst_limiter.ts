// Limits how often a page can do something in a short time.  Nobody clicks this
// often, but a script can.
export class BurstLimiter {
    readonly #maximum: number;
    readonly #interval_milliseconds: number;
    // Like performance.now(), because someone can change the clock.
    #allowed_at: number[] = [];

    constructor(maximum: number, interval_milliseconds: number) {
        this.#maximum = maximum;
        this.#interval_milliseconds = interval_milliseconds;
    }

    // Returns false if the page has to wait.
    try_next(): boolean {
        const now = performance.now();
        this.#allowed_at = this.#allowed_at.filter(
            (allowed_at) => now - allowed_at < this.#interval_milliseconds,
        );
        if (this.#allowed_at.length >= this.#maximum) {
            return false;
        }
        this.#allowed_at.push(now);
        return true;
    }
}
