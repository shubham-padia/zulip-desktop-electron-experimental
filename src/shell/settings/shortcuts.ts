import {type TemplateResult, html} from "lit-html";

import {$t} from "../../shared/i18n.ts";
import {platform} from "../platform.ts";

import type {Row, Section} from "./rows.ts";

type Shortcut = {name: string; keys: readonly string[]};

// Nearly all of these belong to the menu, which the main process makes.
export function shortcuts_section(): Section {
    const is_macos = platform() === "macos";
    const primary = is_macos ? "⌘" : "Ctrl";
    const control = is_macos ? "⌃" : "Ctrl";
    const with_shift = (key: string): string[] =>
        is_macos ? ["⇧", "⌘", key] : ["Ctrl", "Shift", key];
    const history_key = is_macos ? "⌘" : "Alt";
    return {
        section_id: "shortcuts",
        name: $t({defaultMessage: "Shortcuts"}),
        icon_name: "keyboard",
        groups: [
            {
                title: $t({defaultMessage: "Organizations"}),
                rows: [
                    shortcuts_row($t({defaultMessage: "Organization shortcuts"}), [
                        {
                            name: $t({defaultMessage: "Switch to organization 1 to 9"}),
                            keys: [primary, "1–9"],
                        },
                        {
                            name: $t({defaultMessage: "Next organization"}),
                            keys: [control, "Tab"],
                        },
                        {
                            name: $t({defaultMessage: "Previous organization"}),
                            keys: [control, is_macos ? "⇧" : "Shift", "Tab"],
                        },
                        {
                            name: $t({defaultMessage: "Add organization"}),
                            keys: with_shift("N"),
                        },
                        {name: $t({defaultMessage: "Copy Zulip URL"}), keys: with_shift("C")},
                        {
                            name: $t({defaultMessage: "Move an organization up or down"}),
                            keys: [is_macos ? "⌥" : "Alt", "↑ ↓"],
                        },
                        {
                            name: $t({
                                defaultMessage: "Move between the organizations and the page",
                            }),
                            keys: ["F6"],
                        },
                    ]),
                ],
            },
            {
                title: $t({defaultMessage: "App"}),
                rows: [
                    shortcuts_row($t({defaultMessage: "App shortcuts"}), [
                        {name: $t({defaultMessage: "App settings"}), keys: [primary, ","]},
                        {name: $t({defaultMessage: "Do not disturb"}), keys: with_shift("M")},
                        {
                            name: $t({defaultMessage: "Show or hide the organization list"}),
                            keys: with_shift("S"),
                        },
                        {name: $t({defaultMessage: "Go back"}), keys: [history_key, "←"]},
                        {name: $t({defaultMessage: "Go forward"}), keys: [history_key, "→"]},
                        {name: $t({defaultMessage: "Reload"}), keys: [primary, "R"]},
                        {name: $t({defaultMessage: "Hard reload"}), keys: with_shift("R")},
                        {name: $t({defaultMessage: "Zoom in"}), keys: [primary, "+"]},
                        {name: $t({defaultMessage: "Zoom out"}), keys: [primary, "−"]},
                        {name: $t({defaultMessage: "Reset zoom"}), keys: [primary, "0"]},
                        {
                            name: $t({defaultMessage: "Full screen"}),
                            keys: is_macos ? ["⌃", "⌘", "F"] : ["F11"],
                        },
                        {name: $t({defaultMessage: "Quit Zulip"}), keys: [primary, "Q"]},
                    ]),
                ],
                note: $t({
                    defaultMessage:
                        "Zulip's other shortcuts are in each organization. Press ? there to see them.",
                }),
            },
        ],
    };
}

function shortcuts_row(label: string, shortcuts: readonly Shortcut[]): Row {
    return {
        label,
        search_text: shortcuts.map(({name}) => name).join(" "),
        content: html`<table class="shortcut-keys" aria-label=${label}>
            <tbody>
                ${shortcuts.map((shortcut) => shortcut_line(shortcut))}
            </tbody>
        </table>`,
    };
}

function shortcut_line({name, keys}: Shortcut): TemplateResult {
    return html`<tr>
        <th scope="row">${name}</th>
        <td>${keys.map((key) => html`<kbd>${key}</kbd>`)}</td>
    </tr>`;
}
