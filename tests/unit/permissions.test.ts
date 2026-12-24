import assert from "node:assert/strict";
import {test} from "node:test";

import * as permissions from "../../src/main/permissions.ts";
import {default_settings} from "../../src/shared/settings.ts";

test("allows only the permissions that an organization needs", () => {
    const own_page = {is_known_origin: true, settings: default_settings};
    const embedded_page = {is_known_origin: false, settings: default_settings};
    // The end-to-end tests cannot check this, because the window would cover
    // the screen of the person who runs them.
    assert.equal(permissions.can_organization_page_use("fullscreen", own_page), true);
    assert.equal(permissions.can_organization_page_use("fullscreen", embedded_page), true);

    assert.equal(permissions.can_organization_page_use("notifications", own_page), true);
    assert.equal(permissions.can_organization_page_use("notifications", embedded_page), false);
    for (const permission of ["media", "geolocation", "clipboard-read", "openExternal"]) {
        assert.equal(permissions.can_organization_page_use(permission, own_page), false);
    }
});
