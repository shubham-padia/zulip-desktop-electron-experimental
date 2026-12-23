import assert from "node:assert/strict";
import {test} from "node:test";

import {
    default_settings,
    may_notify,
    may_play_notification_sounds,
} from "../../src/shared/settings.ts";

test("nothing gets through Do Not Disturb", () => {
    for (const is_wanted of [true, false]) {
        const settings = {
            ...default_settings,
            show_notifications: is_wanted,
            play_notification_sounds: is_wanted,
        };
        assert.equal(may_notify(settings), is_wanted);
        assert.equal(may_play_notification_sounds(settings), is_wanted);
        const quiet_settings = {...settings, do_not_disturb: true};
        assert.equal(may_notify(quiet_settings), false);
        assert.equal(may_play_notification_sounds(quiet_settings), false);
    }
});
