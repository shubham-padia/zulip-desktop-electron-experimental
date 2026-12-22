// Lets a part of the shell draw again after a change that is not in the state
// from the main process.

let draw = (): void => undefined;

export function set_draw(new_draw: () => void): void {
    draw = new_draw;
}

export function redraw(): void {
    draw();
}
