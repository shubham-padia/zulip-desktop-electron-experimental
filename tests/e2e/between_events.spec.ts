import {expect, test} from "./lib/fixtures.ts";

test("the code of a test never interrupts the app", async ({app}) => {
    const state = await app.evaluateHandle(() => {
        const record = {is_busy: false, turn_count: 0};
        const interval = setInterval(() => {
            record.is_busy = true;
            const end = performance.now() + 50;
            while (performance.now() < end) {
                // The app does something that takes a while.
            }
            record.is_busy = false;
            record.turn_count += 1;
            if (record.turn_count === 20) {
                clearInterval(interval);
            }
        }, 1);
        return record;
    });

    const seen = new Set<boolean>();
    let turn_count = 0;
    while (turn_count < 20) {
        const record = await state.evaluate(({...record}) => record);
        seen.add(record.is_busy);
        const copy = await state.evaluateHandle(({is_busy}) => ({was_busy: is_busy}));
        seen.add(await copy.evaluate(({was_busy}) => was_busy));
        seen.add(await app.evaluate((_electron, {is_busy}) => is_busy, state));
        ({turn_count} = record);
    }
    expect([...seen]).toEqual([false]);
});
