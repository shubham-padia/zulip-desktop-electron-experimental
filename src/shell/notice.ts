// One line above whatever the window shows.

import {type TemplateResult, html, nothing} from "lit-html";

import {$t} from "../shared/i18n.ts";
import type {SaveFailure} from "../shared/save_failure.ts";
import type {ShellState} from "../shared/shell_ipc.ts";

import {icon} from "./icons.ts";
import {run} from "./requests.ts";
import {describe_save_failure} from "./save_failure.ts";

export function notice({save_failure}: ShellState): TemplateResult | typeof nothing {
    return save_failure === null ? nothing : save_failure_notice(save_failure);
}

function save_failure_notice(failure: SaveFailure): TemplateResult {
    return html`<div class="notice is-error" role="alert">
        ${icon("exclamation-circle")}
        <p>${describe_save_failure(failure)}</p>
        <button
            type="button"
            class="button"
            @click=${() => {
                run(desktop_app.retry_save());
            }}
        >
            ${$t({defaultMessage: "Try again"})}
        </button>
        ${close_button(() => {
            run(desktop_app.dismiss_save_failure());
        })}
    </div>`;
}

function close_button(on_click: () => void): TemplateResult {
    const label = $t({defaultMessage: "Close"});
    return html`<button
        type="button"
        class="notice-close"
        title=${label}
        aria-label=${label}
        @click=${on_click}
    >
        ${icon("close")}
    </button>`;
}
