// How an organization looks in every part of the shell.

import {type TemplateResult, html} from "lit-html";

import default_icon_url from "./images/zulip-icon-square.svg";
import {redraw} from "./redraw.ts";

const failed_icon_urls = new Set<string>();

// For when the network is back.
export function retry_failed_icons(): void {
    failed_icon_urls.clear();
}

// Nearly every address starts with https://, so only the others show it.
export function get_display_url(url: string): string {
    return url.replace(/^https:\/\//, "");
}

export function render_organization_icon({icon_url}: {icon_url: string | null}): TemplateResult {
    const has_icon = icon_url !== null && !failed_icon_urls.has(icon_url);
    return html`<img
        class="org-icon"
        src=${has_icon ? icon_url : default_icon_url}
        alt=""
        draggable="false"
        @error=${() => {
            if (has_icon) {
                failed_icon_urls.add(icon_url);
                redraw();
            }
        }}
    />`;
}
