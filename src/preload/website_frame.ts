import {webFrame} from "electron/renderer";

// The login pages have the header and the footer of the Zulip website, whose
// links lead away from the app.  These match templates/zerver/portico.html in
// zulip/zulip.  Before Zulip 7.0, the footer had a class instead of an ID.
export function hide_website_frame(): void {
    webFrame.insertCSS(`
        .portico-wrap > .header,
        .portico-container > #footer,
        .portico-container > .footer {
            display: none;
        }
    `);
}
