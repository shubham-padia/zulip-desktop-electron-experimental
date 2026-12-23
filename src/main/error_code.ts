// Returns the code that Node.js gives to the errors of the operating system, such
// as "ENOENT".
export function get_error_code(error: unknown): string | undefined {
    return error instanceof Error && "code" in error && typeof error.code === "string"
        ? error.code
        : undefined;
}
