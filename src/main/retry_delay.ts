const DELAYS_SECONDS = [5, 5, 10, 15, 25, 40, 65, 105, 170, 275, 300];

// How many milliseconds to wait before trying again.
export function get_retry_delay(failed_attempts: number): number {
    return 1000 * (DELAYS_SECONDS[failed_attempts - 1] ?? DELAYS_SECONDS.at(-1)!);
}
