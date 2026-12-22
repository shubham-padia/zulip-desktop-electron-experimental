import assert from "node:assert/strict";
import {test} from "node:test";

import {convert_legacy_settings} from "../../src/main/legacy_settings.ts";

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
