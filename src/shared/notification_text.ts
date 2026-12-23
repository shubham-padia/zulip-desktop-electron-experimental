// Returns how to pass on the text of a notification, so that people see it as
// it is.
//
// Most desktops on Linux read this text as HTML, which can contain links.  Other
// people choose the text, and Electron passes it on without a change.  In a snap
// or a Flatpak, it goes to a service that expects plain text.
export function notification_text(
    text: string,
    {platform, env}: {platform: string; env: Record<string, string | undefined>},
): string {
    const is_html =
        platform === "linux" && env["SNAP"] === undefined && env["FLATPAK_ID"] === undefined;
    return is_html
        ? text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
        : text;
}
