// Starts the app without showing its window.
export const HIDDEN_SWITCH = "hidden";

// Shows the window even if the settings say otherwise.
const SHOWN_SWITCH = "shown";

// Takes the arguments of a program and returns them for a start that shows the
// window.
export function with_shown_window(arguments_: string[]): string[] {
    const switches = new Set([`--${HIDDEN_SWITCH}`, `--${SHOWN_SWITCH}`]);
    return [...arguments_.filter((item) => !switches.has(item)), `--${SHOWN_SWITCH}`];
}

export function starts_with_window(
    has_switch: (name: string) => boolean,
    {start_hidden}: {start_hidden: boolean},
): boolean {
    return !has_switch(HIDDEN_SWITCH) && (!start_hidden || has_switch(SHOWN_SWITCH));
}
