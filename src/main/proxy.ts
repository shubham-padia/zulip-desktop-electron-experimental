import {EventEmitter} from "node:events";
import {isDeepStrictEqual} from "node:util";

import {type ProxyConfig, type Session, type WebContents, app, webContents} from "electron/main";

import {type UnusableProxyField, get_schemes_without_proxy} from "../shared/proxy_rules.ts";
import type {Settings} from "../shared/settings.ts";

import type {SettingsStore} from "./settings_store.ts";

// Chromium goes around the proxy if it does not understand the address of the
// script or the rules.  Nobody can have a server with this name.
const BLOCK_ALL_TRAFFIC: ProxyConfig = {
    mode: "fixed_servers",
    proxyRules: "proxy.invalid",
    proxyBypassRules: "<-loopback>",
};

// Sends all network traffic through the proxy that the user chose.  Create this
// before the first session, so that no request goes around the proxy.  Emits
// "change" when another proxy is in use.
export class ProxySwitch extends EventEmitter<{change: []}> {
    readonly #sessions = new Set<Session>();

    constructor(settings: SettingsStore) {
        super();
        app.on("session-created", (session) => {
            this.#sessions.add(session);
            void set_proxy(session, get_proxy_config(settings.current));
        });
        app.on("web-contents-created", (_event, contents) => {
            restrict_webrtc(contents, settings.current);
        });
        settings.on("change", (current, previous) => {
            for (const contents of webContents.getAllWebContents()) {
                restrict_webrtc(contents, current);
            }
            const config = get_proxy_config(current);
            if (!isDeepStrictEqual(config, get_proxy_config(previous))) {
                void this.#switch_to(config);
            }
        });
    }

    async #switch_to(config: ProxyConfig): Promise<void> {
        await Promise.all(
            Array.from(this.#sessions, async (session) => {
                await set_proxy(session, config);
                // Open connections would go on using the previous proxy.
                await session.closeAllConnections();
            }),
        );
        this.emit("change");
    }
}

// WebRTC, which calls use, does not go through a proxy by itself.  It would
// show the address of the user to the other side.
function restrict_webrtc(contents: WebContents, {proxy_mode}: Settings): void {
    contents.setWebRTCIPHandlingPolicy(
        proxy_mode === "direct" ? "default" : "disable_non_proxied_udp",
    );
}

async function set_proxy(session: Session, config: ProxyConfig): Promise<void> {
    try {
        await session.setProxy(config);
    } catch (error) {
        console.error("Could not set the proxy.", error);
        // Nothing may go around the proxy that the user wants.
        try {
            await session.setProxy(BLOCK_ALL_TRAFFIC);
        } catch (blocking_error) {
            // The caller still has to close the open connections.
            console.error("Could not block a session.", blocking_error);
        }
    }
}

function get_proxy_config(settings: Settings): ProxyConfig {
    const {proxy_mode, proxy_pac_url, proxy_rules, proxy_bypass_rules} = settings;
    if (proxy_mode !== "manual") {
        return {mode: proxy_mode};
    }
    if (find_unusable_field(settings) !== null) {
        return BLOCK_ALL_TRAFFIC;
    }
    // A script decides everything by itself.
    return proxy_pac_url === ""
        ? {
              mode: "fixed_servers",
              proxyRules: proxy_rules,
              proxyBypassRules: proxy_bypass_rules,
          }
        : {mode: "pac_script", pacScript: proxy_pac_url};
}

// Finds what the user has to correct before the app can use a manual proxy.
export function find_unusable_field({
    proxy_pac_url,
    proxy_rules,
}: Pick<Settings, "proxy_pac_url" | "proxy_rules">): UnusableProxyField | null {
    if (proxy_pac_url !== "") {
        return is_script_address(proxy_pac_url) ? null : "proxy_pac_url";
    }
    // Rules for only some addresses are allowed, and the settings say so.
    return get_schemes_without_proxy(proxy_rules).length === 2 ? "proxy_rules" : null;
}

// "data:" is for an address that has the whole script in it.
function is_script_address(text: string): boolean {
    return (
        /^(?:https?:\/\/|data:)/i.test(text) &&
        ["http:", "https:", "data:"].includes(URL.parse(text)?.protocol ?? "")
    );
}
