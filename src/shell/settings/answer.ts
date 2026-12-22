import {redraw} from "../redraw.ts";

// Remembers what the main process answered to a request, for a page that shows
// it.  Draws the page again once there is an answer.
export class Answer<Result> {
    #key: string | undefined;
    #result: Result | undefined;
    readonly #ask: () => Promise<Result>;

    constructor(ask: () => Promise<Result>) {
        this.#ask = ask;
    }

    // Asks again when the key changes, and returns the last answer until then.
    get(key: string): Result | undefined {
        if (key !== this.#key) {
            this.#key = key;
            void this.#update(key);
        }
        return this.#result;
    }

    // Asks again the next time, also with the same key.
    forget(): void {
        this.#key = undefined;
    }

    async #update(key: string): Promise<void> {
        try {
            const result = await this.#ask();
            if (key === this.#key) {
                this.#result = result;
                redraw();
            }
        } catch (error) {
            console.error(error);
            if (key === this.#key) {
                this.forget();
            }
        }
    }
}
