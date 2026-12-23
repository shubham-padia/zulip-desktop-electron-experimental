import type {JsonFile} from "./json_file.ts";

// Remembers that the user has heard that the app runs without a sandbox, because
// that is the same at every start.
export class SandboxReport {
    readonly #file: JsonFile;

    constructor(file: JsonFile) {
        this.#file = file;
    }

    was_shown(): boolean {
        try {
            return this.#file.read()?.["was_shown"] === true;
        } catch (error) {
            console.error("Could not read whether the user knows about the sandbox.", error);
            return false;
        }
    }

    record(): void {
        try {
            this.#file.write({was_shown: true});
        } catch (error) {
            console.error("Could not save that the user knows about the sandbox.", error);
        }
    }
}
