import assert from "node:assert/strict";
import {test} from "node:test";

import {find_app_image} from "../../src/main/app_image.ts";

const ENVIRONMENT = {
    APPIMAGE: "/home/user/Zulip-6.0.0-x86_64.AppImage",
    APPDIR: "/tmp/.mount_ZulipAbc",
};

test("recognizes an AppImage", () => {
    const executable_path = "/tmp/.mount_ZulipAbc/zulip";
    assert.equal(find_app_image({environment: ENVIRONMENT, executable_path}), ENVIRONMENT.APPIMAGE);
    assert.equal(find_app_image({environment: {}, executable_path}), undefined);
});

test("is not confused by the AppImage of another program", () => {
    for (const executable_path of ["/opt/Zulip/zulip", "/tmp/.mount_ZulipAbcdef/zulip"]) {
        assert.equal(find_app_image({environment: ENVIRONMENT, executable_path}), undefined);
    }
});
