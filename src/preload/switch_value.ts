// What the main process has put in the command line of this page.
export function switch_value(name: string): string | undefined {
    return process.argv.find((arg) => arg.startsWith(name))?.slice(name.length);
}
