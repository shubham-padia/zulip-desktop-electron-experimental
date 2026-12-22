// Calls the listeners of a store after it has saved a change.  An error in one
// of them must not look as if the change was not saved, or stop the others.
export function report_change<Arguments extends unknown[]>(
    listeners: ((...arguments_: Arguments) => void)[],
    ...arguments_: Arguments
): void {
    for (const listener of listeners) {
        try {
            listener(...arguments_);
        } catch (error) {
            console.error("Could not follow a change.", error);
        }
    }
}
