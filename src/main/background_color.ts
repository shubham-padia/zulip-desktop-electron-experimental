import {nativeTheme} from "electron/main";

import type {Settings} from "../shared/settings.ts";

// What the user sees until a page has something to show.  The window has the
// color of the rail, and an organization that of the Zulip web app.
const COLORS = {
    window: {light: "#2a264a", dark: "#383267"},
    organization: {light: "#f0f0f0", dark: "#1c1c1c"},
};

// Pages expect this from a browser.  One that sets no background of its own has
// black text, which would be unreadable on the dark color above.
export const LOADED_PAGE_COLOR = "#ffffff";

export function get_background_color(part: keyof typeof COLORS, {theme}: Settings): string {
    // Setting nativeTheme.themeSource instead would also change the theme that
    // the pages of the organizations see.
    const is_dark = theme === "automatic" ? nativeTheme.shouldUseDarkColors : theme === "dark";
    return COLORS[part][is_dark ? "dark" : "light"];
}
