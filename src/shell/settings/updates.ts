import {type TemplateResult, html, nothing} from "lit-html";
import {ifDefined} from "lit-html/directives/if-defined.js";

import {$t} from "../../shared/i18n.ts";
import type {ShellState} from "../../shared/shell_ipc.ts";
import {DOWNLOAD_URL} from "../../shared/update.ts";
import * as requests from "../requests.ts";

import * as setting_rows from "./setting_rows.ts";
import type {Row, Section} from "./setting_rows.ts";

export function build_updates_section(state: ShellState): Section {
    // A copy of the app that somebody built from the source has no updates.
    const has_updates = state.update.status !== "unavailable";
    return {
        section_id: "updates",
        name: $t({defaultMessage: "Updates"}),
        icon_name: "refresh-cw",
        groups: [
            {
                title: $t({defaultMessage: "Updates"}),
                is_title_hidden: true,
                rows: [build_version_row(state), ...(has_updates ? build_choice_rows(state) : [])],
            },
        ],
    };
}

function build_choice_rows(state: ShellState): Row[] {
    const {settings, locked_settings, updated_by_package_manager} = state;
    return [
        setting_rows.build_checkbox_row(state, "auto_update", {
            label: updated_by_package_manager
                ? $t({defaultMessage: "Tell me about new versions"})
                : $t({defaultMessage: "Install updates automatically"}),
            // The app would refuse to change a locked setting.
            other_changes: (is_on) =>
                is_on || locked_settings.includes("beta_updates") ? {} : {beta_updates: false},
        }),
        setting_rows.build_checkbox_row(state, "beta_updates", {
            label: $t({defaultMessage: "Get beta versions"}),
            hint: $t({defaultMessage: "New features sooner, with more bugs."}),
            is_available: settings.auto_update,
        }),
    ];
}

function build_version_row(state: ShellState): Row {
    const {app_version, update} = state;
    const is_failed =
        update.status === "failed" ||
        update.status === "download_failed" ||
        update.status === "install_failed";
    return setting_rows.build_setting_row({
        id: "app-version",
        label: $t({defaultMessage: "Zulip {version}"}, {version: app_version}),
        control:
            update.status === "unavailable"
                ? nothing
                : html`${render_update_button(state)}${setting_rows.render_result_text(describe_update(state), {is_failed})}`,
        below: is_failed
            ? html`<p class="below">
                  <a href=${DOWNLOAD_URL} target="_blank" rel="noreferrer"
                      >${$t({defaultMessage: "Download Zulip from zulip.com"})}</a
                  >
              </p>`
            : undefined,
    });
}

function render_update_button({update, updated_by_package_manager}: ShellState): TemplateResult {
    if (update.status === "ready") {
        return render_button({
            label: $t({defaultMessage: "Install and relaunch"}),
            is_primary: true,
            on_click: async () => desktop_app.install_update(),
        });
    }
    if (update.status === "available" && !updated_by_package_manager) {
        return render_button({
            label: $t({defaultMessage: "Download"}),
            on_click: async () => desktop_app.download_update(),
        });
    }
    if (update.status === "download_failed" || update.status === "install_failed") {
        return render_button({
            label: $t({defaultMessage: "Try again"}),
            on_click: async () => desktop_app.download_update(),
        });
    }
    return render_button({
        label: $t({defaultMessage: "Check for updates"}),
        is_busy: update.status === "checking" || update.status === "downloading",
        on_click: async () => desktop_app.check_for_updates(),
    });
}

function render_button({
    label,
    is_primary = false,
    is_busy = false,
    on_click,
}: {
    label: string;
    is_primary?: boolean;
    is_busy?: boolean;
    on_click: () => Promise<void>;
}): TemplateResult {
    // A disabled button would lose the keyboard focus.
    return html`<button
        type="button"
        class="button ${is_primary ? "is-primary" : ""}"
        aria-disabled=${ifDefined(is_busy ? "true" : undefined)}
        @click=${() => {
            if (!is_busy) {
                requests.run_in_background(on_click());
            }
        }}
    >
        ${label}
    </button>`;
}

function describe_update({update, updated_by_package_manager}: ShellState): string {
    switch (update.status) {
        case "unavailable":
            return "";
        case "idle":
            return updated_by_package_manager
                ? $t({defaultMessage: "Your package manager updates Zulip."})
                : "";
        case "checking":
            return $t({defaultMessage: "Checking for updates…"});
        case "up_to_date":
            return $t({defaultMessage: "Zulip is up to date."});
        case "failed":
            // Other failures have a cause that the user cannot change.
            return update.is_offline
                ? $t({
                      defaultMessage:
                          "Couldn't check for updates. Check your internet connection, then try again.",
                  })
                : $t({defaultMessage: "Couldn't check for updates."});
        case "available":
            return updated_by_package_manager
                ? $t(
                      {
                          defaultMessage:
                              "Zulip {version} is available. Update it with your package manager.",
                      },
                      {version: update.version},
                  )
                : $t({defaultMessage: "Zulip {version} is available."}, {version: update.version});
        case "downloading":
            return $t({defaultMessage: "Downloading Zulip {version}…"}, {version: update.version});
        case "download_failed":
            return update.is_offline
                ? $t(
                      {
                          defaultMessage:
                              "Couldn't download Zulip {version}. Check your internet connection, then try again.",
                      },
                      {version: update.version},
                  )
                : $t(
                      {defaultMessage: "Couldn't download Zulip {version}."},
                      {version: update.version},
                  );
        case "install_failed":
            return $t(
                {defaultMessage: "Couldn't install Zulip {version}."},
                {version: update.version},
            );
        case "ready":
            if (update.is_disk_full) {
                return $t(
                    {
                        defaultMessage:
                            "Couldn't install Zulip {version}. There isn't enough space on your disk. Make room, then try again.",
                    },
                    {version: update.version},
                );
            }
            return $t(
                {defaultMessage: "Zulip {version} is ready to install."},
                {version: update.version},
            );
    }
}
