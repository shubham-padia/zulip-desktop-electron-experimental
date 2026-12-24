import {$t} from "./i18n.ts";

// What to say in the place of anything that needs the file of the administrator
// while the app cannot use it.
export function get_managed_configuration_problem_title(): string {
    return $t({defaultMessage: "Can't use your administrator's settings"});
}

export function get_managed_configuration_problem_text(): string {
    return $t({
        defaultMessage:
            "The file global_config.json is damaged, so Zulip didn't connect. Ask your administrator to repair it, and then restart Zulip.",
    });
}
