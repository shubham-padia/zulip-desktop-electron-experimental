// What the user has changed in the proxy settings and not saved yet. A proxy
// that is only half typed would cut the connection to every organization.

import type {UnusableProxyField} from "../../shared/proxy_rules.ts";
import type {Settings} from "../../shared/settings.ts";

export type ProxySettings = Pick<
    Settings,
    "proxy_mode" | "proxy_pac_url" | "proxy_rules" | "proxy_bypass_rules"
>;
export type FieldName = Exclude<keyof ProxySettings, "proxy_mode">;

export const FIELD_NAMES: readonly FieldName[] = [
    "proxy_pac_url",
    "proxy_rules",
    "proxy_bypass_rules",
];

let draft: Partial<ProxySettings> = {};
// Why the main process has not accepted the draft.
let unusable_field: UnusableProxyField | null = null;
let is_saving = false;
// The main process has accepted the draft, but it may not be on the disk yet.
let is_save_expected = false;
let is_saved = false;

export function get_proxy_settings({
    proxy_mode,
    proxy_pac_url,
    proxy_rules,
    proxy_bypass_rules,
}: Settings): ProxySettings {
    return {proxy_mode, proxy_pac_url, proxy_rules, proxy_bypass_rules};
}

export function apply_draft(saved: ProxySettings): ProxySettings {
    return {...saved, ...draft};
}

export function get_unusable_field(): UnusableProxyField | null {
    return unusable_field;
}

export function is_draft_saved(): boolean {
    return is_saved;
}

export function has_changes(shown: ProxySettings, saved: ProxySettings): boolean {
    return (
        shown.proxy_mode !== saved.proxy_mode ||
        FIELD_NAMES.some((name) => shown[name].trim() !== saved[name].trim())
    );
}

export function can_save(shown: ProxySettings, saved: ProxySettings): boolean {
    // Right after the user has chosen to set up a proxy, there is nothing to
    // save yet, unless the fields are still filled in from an earlier time.
    const is_empty = FIELD_NAMES.every(
        (name) => shown[name].trim() === "" && saved[name].trim() === "",
    );
    return !is_empty && has_changes(shown, saved);
}

export function update_draft(changes: Partial<ProxySettings>): void {
    draft = {...draft, ...changes};
    is_saved = false;
    unusable_field = null;
    is_save_expected = false;
}

export function discard_changes(): void {
    draft = {};
    unusable_field = null;
    is_save_expected = false;
    is_saved = false;
}

// For when the saved settings may have changed.
export function finish_save(saved: ProxySettings): void {
    if (is_save_expected && !has_changes(apply_draft(saved), saved)) {
        discard_changes();
        is_saved = true;
    }
}

// Returns false if the user already waits for an earlier click.
export async function save_draft({
    proxy_pac_url,
    proxy_rules,
    proxy_bypass_rules,
}: ProxySettings): Promise<boolean> {
    if (is_saving) {
        return false;
    }
    const wanted = {
        proxy_pac_url: proxy_pac_url.trim(),
        proxy_rules: proxy_rules.trim(),
        proxy_bypass_rules: proxy_bypass_rules.trim(),
    };
    const saved_draft = draft;
    is_saving = true;
    try {
        const new_unusable_field = await desktop_app.set_up_proxy(wanted);
        // The user may have changed or discarded the text in the meantime.
        if (draft === saved_draft) {
            unusable_field = new_unusable_field;
            if (unusable_field === null) {
                draft = {proxy_mode: "manual", ...wanted};
                is_save_expected = true;
            }
        }
    } catch (error) {
        console.error(error);
    } finally {
        is_saving = false;
    }
    return true;
}
