// Stops everything in this process for a moment.  Use this only where nothing
// can happen later, and keep it short.
export function pause(milliseconds: number): void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}
