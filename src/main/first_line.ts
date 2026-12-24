// People send the log to others.  After the first line, an error from a server
// for updates has all headers of the answer, with cookies.
export function get_first_line(value: unknown): string {
    return String(value).split("\n", 1)[0]!.trimEnd();
}
