type Load = () => Promise<unknown>;

// Lets the page that the user is waiting for load before the others.  If all of
// them loaded at once, the others would take the processor from it.
export class LoadQueue {
    readonly #maximum_wait_milliseconds: number;
    // In the order in which they load.
    readonly #waiting = new Map<string, Load>();
    #first_count = 0;

    // A server can accept a connection and then never answer, so the other pages
    // do not wait longer than maximum_wait_milliseconds.
    constructor({maximum_wait_milliseconds}: {maximum_wait_milliseconds: number}) {
        this.#maximum_wait_milliseconds = maximum_wait_milliseconds;
    }

    // The page waits for load_others().
    add(page_id: string, load: Load): void {
        this.#waiting.set(page_id, load);
    }

    // For a page that the user is waiting for.
    async load_first(load: Load): Promise<void> {
        this.#first_count += 1;
        const {promise, resolve} = Promise.withResolvers<undefined>();
        const timer = setTimeout(() => {
            resolve(undefined);
        }, this.#maximum_wait_milliseconds);
        await Promise.race([load(), promise]);
        clearTimeout(timer);
        this.#first_count -= 1;
        this.load_others();
    }

    // Returns what the page was waiting for, if it was.
    remove(page_id: string): Load | undefined {
        const load = this.#waiting.get(page_id);
        this.#waiting.delete(page_id);
        return load;
    }

    // Does nothing while the user is waiting for a page.  They load afterwards.
    load_others(): void {
        if (this.#first_count > 0) {
            return;
        }
        const loads = this.#waiting.values().toArray();
        this.#waiting.clear();
        for (const load of loads) {
            void load();
        }
    }
}
