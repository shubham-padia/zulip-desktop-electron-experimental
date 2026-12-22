// The types of "input-event" with which the user can start to do something.
export const PRESS_EVENT_TYPES: ReadonlySet<string> = new Set([
    "mouseDown",
    "rawKeyDown",
    "keyDown",
    "touchStart",
]);
