import type {ElectronApplication, JSHandle} from "@playwright/test";

type Code = {source: string; value: unknown};
type Target = Pick<JSHandle, "evaluate" | "evaluateHandle"> | ElectronApplication;

// Playwright runs the code of a test through the debugger, which can interrupt
// the app in the middle of a function.  A click there could start to save a file
// that the app is saving.  Nothing that a user does can come at such a time, so
// this makes the code wait until the app has finished what it does.
export function run_between_events(target: Target): void {
    const evaluate: (run: typeof run_later, code: Code) => Promise<unknown> =
        target.evaluate.bind(target);
    const evaluate_handle: (run: typeof run_later, code: Code) => Promise<JSHandle> =
        target.evaluateHandle.bind(target);
    Reflect.set(target, "evaluate", async (code: unknown, value: unknown) =>
        evaluate(run_later, {source: String(code), value}),
    );
    Reflect.set(target, "evaluateHandle", async (code: unknown, value: unknown) => {
        const handle = await evaluate_handle(run_later, {source: String(code), value});
        run_between_events(handle);
        return handle;
    });
}

// This runs in the app, so it can't use anything else from here.
async function run_later(target: unknown, {source, value}: Code): Promise<unknown> {
    await new Promise((resolve) => {
        setImmediate(resolve);
    });
    const vm: {runInThisContext: (code: string) => (target: unknown, value: unknown) => unknown} =
        process.getBuiltinModule("node:vm");
    return vm.runInThisContext(`(${source})`)(target, value);
}
