import assert from "node:assert/strict";
import {test} from "node:test";

import {
    convert_legacy_settings,
    convert_legacy_user_settings,
} from "../../src/main/legacy_settings.ts";

test("finds the settings that Do Not Disturb had turned off", () => {
    const legacy_settings = {
        showNotification: false,
        silent: true,
        dndPreviousSettings: {showNotification: true, silent: false},
    };
    assert.deepEqual(convert_legacy_settings({...legacy_settings, dnd: true}), {
        do_not_disturb: true,
        show_notifications: true,
        play_notification_sounds: true,
    });
    assert.deepEqual(convert_legacy_settings({...legacy_settings, dnd: false}), {
        do_not_disturb: false,
        show_notifications: false,
        play_notification_sounds: false,
    });
});

test("finds the way to connect to the internet", () => {
    const cases = [
        {legacy: {useSystemProxy: true, useManualProxy: false}, expected: "system"},
        {legacy: {useSystemProxy: false, useManualProxy: true}, expected: "manual"},
        {legacy: {useSystemProxy: false, useManualProxy: false}, expected: "direct"},
        {legacy: {useProxy: true}, expected: "manual"},
    ];
    for (const {legacy, expected} of cases) {
        assert.deepEqual(convert_legacy_settings(legacy), {proxy_mode: expected});
    }
    assert.deepEqual(convert_legacy_settings({}), {});
});

test("connects without a proxy where zulip-desktop did", () => {
    const pac_url = "http://proxy.example.com/proxy.pac";
    const rules = "proxy.example.com:8080";
    const cases = [
        {proxyPAC: "", proxyRules: "", proxy_mode: "direct"},
        {proxyPAC: "", proxyRules: " ", proxy_mode: "direct"},
        // Nothing goes around this proxy in zulip-desktop.
        {proxyPAC: "", proxyRules: "proxy example.com", proxy_mode: "manual"},
        {proxyPAC: "", proxyRules: ` ${rules} `, proxy_mode: "manual"},
        {proxyPAC: "", proxyRules: "http=proxy.example.com", proxy_mode: "manual"},
        {proxyPAC: ` ${pac_url} `, proxyRules: "", proxy_mode: "manual"},
        {proxyPAC: "example.com/pacfile.js", proxyRules: rules, proxy_mode: "direct"},
        {proxyPAC: " ", proxyRules: rules, proxy_mode: "direct"},
        // Chromium cannot load these scripts, and then blocks everything.
        {proxyPAC: "proxy.example.com:8080/a.pac", proxyRules: "", proxy_mode: "manual"},
        {proxyPAC: "ftp://example.com/proxy.pac", proxyRules: "", proxy_mode: "manual"},
    ];
    for (const {proxyPAC, proxyRules, proxy_mode} of cases) {
        assert.deepEqual(
            convert_legacy_user_settings({
                useSystemProxy: false,
                useManualProxy: true,
                proxyPAC,
                proxyRules,
            }),
            {proxy_mode, proxy_pac_url: proxyPAC.trim(), proxy_rules: proxyRules.trim()},
            `${proxyPAC}, ${proxyRules}`,
        );
    }
    for (const no_address of [{}, {proxyPAC: null, proxyRules: null}]) {
        assert.deepEqual(convert_legacy_user_settings({useManualProxy: true, ...no_address}), {
            proxy_mode: "direct",
        });
    }
    // A field without a value must not turn off the proxy.
    assert.deepEqual(
        convert_legacy_user_settings({
            useManualProxy: true,
            proxyPAC: null,
            proxyRules: "proxy.example:8080",
            proxyBypass: null,
        }),
        {proxy_mode: "manual", proxy_rules: "proxy.example:8080"},
    );
    // Someone has damaged the file, so SettingsStore has to report it.
    assert.deepEqual(convert_legacy_user_settings({useManualProxy: true, proxyRules: 8080}), {
        proxy_mode: "manual",
        proxy_rules: 8080,
    });
    // The user may have an address for the proxy that an administrator wants.
    assert.deepEqual(convert_legacy_settings({useManualProxy: true}), {proxy_mode: "manual"});
});

test("ignores the default language for spelling", () => {
    const legacy_settings = {spellcheckerLanguages: ["en-US"]};
    assert.deepEqual(convert_legacy_user_settings(legacy_settings), {});
    // An administrator wrote this on purpose.
    assert.deepEqual(convert_legacy_settings(legacy_settings), {spelling_languages: ["en-US"]});
    assert.deepEqual(convert_legacy_user_settings({spellcheckerLanguages: ["de"]}), {
        spelling_languages: ["de"],
    });
});

test("finds the language of the app", () => {
    const cases = {de: "de", no: "nb", pt_PT: "pt-PT", "zh-Hans": "zh-Hans"};
    for (const [old_code, language] of Object.entries(cases)) {
        assert.deepEqual(convert_legacy_settings({appLanguage: old_code}), {language});
    }
    assert.deepEqual(convert_legacy_user_settings({appLanguage: "en"}), {});
    assert.deepEqual(convert_legacy_user_settings({appLanguage: "de"}), {language: "de"});
});

test("knows when there is no custom CSS", () => {
    for (const customCSS of [false, "", null]) {
        assert.deepEqual(convert_legacy_settings({customCSS}), {custom_css_path: null});
    }
});
