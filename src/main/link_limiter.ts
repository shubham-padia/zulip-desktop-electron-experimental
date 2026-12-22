const MAXIMUM_LINKS = 5;
const INTERVAL_MILLISECONDS = 10_000;

// Limits how many links a page can open in a short time.  Nobody clicks this
// many, but a script can.
export class LinkLimiter {
    // Like Date.now().
    #opened_at: number[] = [];

    try_to_open(): boolean {
        const now = Date.now();
        this.#opened_at = this.#opened_at.filter(
            (opened_at) => now - opened_at < INTERVAL_MILLISECONDS,
        );
        if (this.#opened_at.length >= MAXIMUM_LINKS) {
            return false;
        }
        this.#opened_at.push(now);
        return true;
    }
}
