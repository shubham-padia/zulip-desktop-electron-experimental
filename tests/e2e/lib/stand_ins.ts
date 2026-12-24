import type {ElectronApplication, Page} from "@playwright/test";

import type {ShellState} from "../../../src/shared/shell_ipc.ts";

import * as page_helpers from "./page_helpers.ts";

// Notices when the app shows its window, and keeps the window hidden.  A test
// must never take over the screen of the person who runs it.
export async function record_window_shown(
    app: ElectronApplication,
): Promise<() => Promise<boolean>> {
    const record = await app.evaluateHandle(({BrowserWindow}) => {
        const new_record = {is_shown: false};
        BrowserWindow.getAllWindows()[0]!.show = () => {
            new_record.is_shown = true;
        };
        return new_record;
    });
    return async () => record.evaluate(({is_shown}) => is_shown);
}

// Makes the app believe that the user is in its window, which stays hidden.
export async function pretend_window_is_focused(app: ElectronApplication): Promise<void> {
    // Waits until there is a window.
    await app.firstWindow();
    await app.evaluate(({app: electron_app, BrowserWindow, webContents}) => {
        // The app would also give the focus to a page, which could bring the
        // window to the front of the developer's screen.
        for (const contents of webContents.getAllWebContents()) {
            contents.focus = () => undefined;
        }
        electron_app.on("web-contents-created", (_event, contents) => {
            contents.focus = () => undefined;
        });
        BrowserWindow.getAllWindows()[0]!.isFocused = () => true;
    });
}

// Counts how often the app gives the keyboard to the shell or to a page, instead
// of doing it.
export async function record_focus_calls(
    app: ElectronApplication,
    origin: string,
): Promise<() => Promise<number>> {
    const web_contents = await page_helpers.get_web_contents(app, origin);
    const record = await web_contents.evaluateHandle((contents) => {
        const new_record = {count: 0};
        contents.focus = () => {
            new_record.count += 1;
        };
        return new_record;
    });
    return async () => record.evaluate(({count}) => count);
}

// Like record_focus_calls, but for the shell and all pages.  Returns "shell" or
// "page" for each call.
export async function record_focus_order(
    app: ElectronApplication,
): Promise<() => Promise<string[]>> {
    const names = await app.evaluateHandle(({BrowserWindow, webContents}) => {
        const new_names: string[] = [];
        const shell_contents = BrowserWindow.getAllWindows()[0]!.webContents;
        for (const contents of webContents.getAllWebContents()) {
            contents.focus = () => {
                new_names.push(contents === shell_contents ? "shell" : "page");
            };
        }
        return new_names;
    });
    return async () => names.jsonValue();
}

// Makes the shell believe that it has the keyboard, or that a page has it.
export async function pretend_shell_is_focused(shell: Page, is_focused: boolean): Promise<void> {
    await shell.evaluate((has_focus) => {
        document.hasFocus = () => has_focus;
    }, is_focused);
}

type RecordedMenus = {
    count: () => Promise<number>;
    // These are about the menu that opened last.
    items: () => Promise<{label: string; enabled: boolean}[]>;
    labels: () => Promise<string[]>;
    click: (label: string) => Promise<void>;
};

// Collects the context menus that the app opens, instead of showing them.
export async function record_menus(app: ElectronApplication): Promise<RecordedMenus> {
    const record = await app.evaluateHandle(({Menu}) => {
        const menus: (Electron.PopupOptions & {menu: Electron.Menu})[] = [];
        Menu.prototype.popup = function popup(this: Electron.Menu, options) {
            // The options have the callback for when the menu closes.  If nothing
            // kept it, the request that waits for it would fail at a random time.
            menus.push({...options, menu: this});
        };
        return menus;
    });
    const items: RecordedMenus["items"] = async () =>
        record.evaluate((menus) =>
            (menus.at(-1)?.menu.items ?? []).map(({label, enabled}) => ({label, enabled})),
        );
    return {
        count: async () => record.evaluate((menus) => menus.length),
        items,
        labels: async () => (await items()).map(({label}) => label),
        async click(label) {
            await record.evaluate((menus, chosen_label) => {
                const item = menus.at(-1)!.menu.items.find(({label}) => label === chosen_label)!;
                Reflect.apply(item.click, item, []);
            }, label);
        },
    };
}

// Collects the links that the app opens in the browser, instead of opening
// them.  Pretends that the user is in the window, because the app ignores links
// otherwise.
export async function record_opened_links(
    app: ElectronApplication,
): Promise<() => Promise<string[]>> {
    // Waits until there is a window.
    await app.firstWindow();
    const links = await app.evaluateHandle(({BrowserWindow, shell}) => {
        BrowserWindow.getAllWindows()[0]!.isFocused = () => true;
        const opened_links: string[] = [];
        shell.openExternal = async (url) => {
            opened_links.push(url);
        };
        return opened_links;
    });
    return async () => links.jsonValue();
}

// Answers the next file dialogs with this path, instead of showing them.  Null
// closes them.
export async function answer_file_dialogs(
    app: ElectronApplication,
    chosen_path: string | null,
): Promise<void> {
    await app.evaluate(({dialog}, file_path) => {
        dialog.showOpenDialog = async () => ({
            canceled: file_path === null,
            filePaths: file_path === null ? [] : [file_path],
        });
    }, chosen_path);
}

type ShownNotification = {title: string; body: string};

// Collects the notifications of the app itself, instead of showing them.
export async function record_system_notifications(app: ElectronApplication): Promise<{
    shown: () => Promise<ShownNotification[]>;
    click_all: () => Promise<void>;
}> {
    const record = await app.evaluateHandle(({Notification}) => {
        const notifications: Electron.Notification[] = [];
        Notification.prototype.show = function show(this: Electron.Notification) {
            notifications.push(this);
        };
        return notifications;
    });
    return {
        shown: async () =>
            record.evaluate((notifications) =>
                notifications.map(({title, body}) => ({title, body})),
            ),
        async click_all() {
            await record.evaluate((notifications) => {
                for (const notification of notifications) {
                    notification.emit("click");
                }
            });
        },
    };
}

// Shows the shell a state that is hard to cause in a test, also when the rest of
// the state changes.
export async function show_state(
    app: ElectronApplication,
    shell: Page,
    changes: Partial<ShellState>,
): Promise<void> {
    const state = await shell.evaluate(async () => desktop_app.get_state());
    await app.evaluate(
        ({BrowserWindow}, {current_state, kept_changes}) => {
            const contents = BrowserWindow.getAllWindows()[0]!.webContents;
            // Ends an earlier call.
            Reflect.deleteProperty(contents, "send");
            const send = contents.send.bind(contents);
            contents.send = (channel, message) => {
                send(channel, channel === "shell-state" ? {...message, ...kept_changes} : message);
            };
            contents.send("shell-state", current_state);
        },
        {current_state: state, kept_changes: changes},
    );
}

// Answers each question of the app with the button of this name, instead of
// showing a dialog.  Returns the questions.
export async function answer_questions(
    app: ElectronApplication,
    button: string,
): Promise<() => Promise<string[]>> {
    const questions = await app.evaluateHandle(({dialog}, chosen_button) => {
        const asked: string[] = [];
        // The app always passes the window first.
        const answer = async (
            _window: unknown,
            {message, buttons = []}: Electron.MessageBoxOptions,
        ): Promise<Electron.MessageBoxReturnValue> => {
            asked.push(message);
            return {response: buttons.indexOf(chosen_button), checkboxChecked: false};
        };
        Object.assign(dialog, {showMessageBox: answer});
        return asked;
    }, button);
    return async () => questions.jsonValue();
}

// Does as if the window opened, without taking over the screen.  Returns the
// messages that the app then shows, without showing them.
export async function read_start_messages(
    app: ElectronApplication,
): Promise<Electron.MessageBoxOptions[]> {
    // The window is ready for this once it loads its page.
    await page_helpers.wait_for_page(app, "app://shell");
    return app.evaluate(async ({BrowserWindow, dialog}) => {
        const messages: Electron.MessageBoxOptions[] = [];
        const show_message = async (
            _window: unknown,
            options: Electron.MessageBoxOptions,
        ): Promise<Electron.MessageBoxReturnValue> => {
            messages.push(options);
            return {response: 0, checkboxChecked: false};
        };
        Object.assign(dialog, {showMessageBox: show_message});
        BrowserWindow.getAllWindows()[0]!.emit("show");
        // The messages come one after the other.
        await new Promise(setImmediate);
        return messages;
    });
}
