import assert from "node:assert/strict";
import {test} from "node:test";

import {zoom_in, zoom_out} from "../../src/main/page_zoom.ts";

test("one step back is enough after zooming too far", () => {
    let level = 0;
    const contents = {
        getZoomLevel: () => level,
        setZoomLevel(new_level: number) {
            level = new_level;
        },
    };
    for (let count = 0; count < 40; count += 1) {
        zoom_in(contents);
    }
    assert.equal(level, 9);
    zoom_out(contents);
    assert.equal(level, 8.5);

    for (let count = 0; count < 40; count += 1) {
        zoom_out(contents);
    }
    assert.equal(level, -8);
    zoom_in(contents);
    assert.equal(level, -7.5);
});
