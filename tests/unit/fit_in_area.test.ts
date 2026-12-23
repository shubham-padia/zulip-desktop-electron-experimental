import assert from "node:assert/strict";
import {test} from "node:test";

import {fit_in_area} from "../../src/main/fit_in_area.ts";

const area = {x: 0, y: 25, width: 1440, height: 875};

void test("leaves a window that fits where it is", () => {
    const bounds = {x: 200, y: 100, width: 1100, height: 720};
    assert.deepEqual(fit_in_area(bounds, area), bounds);
});

void test("leaves a window that is partly outside, if the user can still move it", () => {
    const bounds = {x: -400, y: 500, width: 1100, height: 720};
    assert.deepEqual(fit_in_area(bounds, area), bounds);
    assert.equal(fit_in_area({...bounds, x: -600}, area).x, 0);
});

void test("moves a window that the user could not reach at one side", () => {
    const size = {width: 1100, height: 720};
    const cases = [
        {name: "left", x: -600, y: 100, expected: {x: 0, y: 100}},
        {name: "right", x: 1000, y: 100, expected: {x: 340, y: 100}},
        {name: "top", x: 200, y: 0, expected: {x: 200, y: 25}},
        {name: "bottom", x: 200, y: 895, expected: {x: 200, y: 180}},
    ];
    for (const {name, x, y, expected} of cases) {
        assert.deepEqual(fit_in_area({x, y, ...size}, area), {...expected, ...size}, name);
    }
});

void test("moves a window back from a display that is gone", () => {
    assert.deepEqual(fit_in_area({x: 2000, y: -900, width: 1100, height: 720}, area), {
        x: 340,
        y: 25,
        width: 1100,
        height: 720,
    });
});

void test("makes a window smaller for a smaller display", () => {
    assert.deepEqual(fit_in_area({x: -50, y: 0, width: 2560, height: 1400}, area), area);
    // Only one side is too long.
    const bounds = {x: -400, y: 100, width: 2560, height: 600};
    assert.deepEqual(fit_in_area(bounds, area), {x: 0, y: 100, width: 1440, height: 600});
});
