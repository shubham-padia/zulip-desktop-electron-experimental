import type {ElectronApplication} from "@playwright/test";

import {expect, test, wait_for_page} from "./lib/fixtures.ts";

test.use({organization_names: ["Example", "Other"]});

// Collects the menus that the app opens, instead of showing them.
async function record_menus(app: ElectronApplication): Promise<{
    count: () => Promise<number>;
    labels: () => Promise<string[]>;
    click: (label: string) => Promise<void>;
}> {
    const record = await app.evaluateHandle(({Menu}) => {
        const menus: Electron.Menu[] = [];
        Menu.prototype.popup = function popup(this: Electron.Menu) {
            menus.push(this);
        };
        return menus;
    });
    return {
        count: async () => record.evaluate((menus) => menus.length),
        labels: async () =>
            record.evaluate((menus) => (menus.at(-1)?.items ?? []).map(({label}) => label)),
        async click(wanted_label) {
            await record.evaluate((menus, wanted_label) => {
                const found = menus.at(-1)!.items.find(({label}) => label === wanted_label)!;
                Reflect.apply(found.click, found, []);
            }, wanted_label);
        },
    };
}

async function record_copied_text(app: ElectronApplication): Promise<() => Promise<string[]>> {
    const record = await app.evaluateHandle(({clipboard}) => {
        const copied_texts: string[] = [];
        clipboard.writeText = async (text) => {
            copied_texts.push(text);
        };
        return copied_texts;
    });
    return async () => record.jsonValue();
}

test("offers what fits the clicked element", async ({app, servers}) => {
    const menus = await record_menus(app);
    const copied_texts = await record_copied_text(app);
    const page = await wait_for_page(app, servers[0]!.url);
    await page.setContent(`
        <a href="https://example.com/?a=1">Link</a>
        <h1>Heading</h1>
        <p oncontextmenu="event.preventDefault()">Message</p>
        <a href="mailto:me%2Bzulip@example.com?subject=Hello">Email</a>
        <textarea></textarea>
        <img alt="Picture" width="20" height="20" src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>">
    `);

    await page.getByText("Link").click({button: "right"});
    await expect.poll(menus.labels).toContain("Copy link");
    await menus.click("Copy link");

    await page.getByText("Email").click({button: "right"});
    await expect.poll(menus.labels).toContain("Copy email address");
    await menus.click("Copy email address");
    await expect.poll(copied_texts).toEqual(["https://example.com/?a=1", "me+zulip@example.com"]);

    await page.getByRole("textbox").click({button: "right"});
    await expect.poll(menus.labels).toEqual(["Cut", "Copy", "Paste"]);

    // There is nothing to offer here.
    await page.getByText("Heading").click({button: "right"});

    // The web app shows its own menu here.
    await page.getByText("Message").click({button: "right"});

    await page.getByRole("img").click({button: "right"});
    await expect.poll(menus.labels).toEqual(["Copy image", "Copy image link"]);
    expect(await menus.count()).toBe(4);
});

test("adds a word to the dictionary of every organization", async ({app, servers}) => {
    const menus = await record_menus(app);
    await Promise.all(servers.map(async ({url}) => wait_for_page(app, url)));
    // The real method would change the dictionary of the person who runs this.
    const record = await app.evaluateHandle(({webContents}) => {
        const added_words: string[] = [];
        for (const {session} of webContents.getAllWebContents()) {
            session.addWordToSpellCheckerDictionary = (word) => {
                added_words.push(word);
                return true;
            };
        }
        return added_words;
    });
    await app.evaluate(({webContents}, url) => {
        const contents = webContents.getAllWebContents().find((c) => c.getURL().startsWith(url))!;
        contents.emit(
            "context-menu",
            {},
            {
                isEditable: true,
                misspelledWord: "Zulipp",
                dictionarySuggestions: ["R&D"],
                selectionText: "",
                editFlags: {},
                linkURL: "",
                mediaType: "none",
                menuSourceType: "mouse",
                frame: null,
            },
        );
    }, servers[0]!.url);
    await expect.poll(menus.labels).toContain("R&&D");
    await menus.click("Add to dictionary");
    // The shell has its own session.
    expect(await record.jsonValue()).toEqual(["Zulipp", "Zulipp", "Zulipp"]);
});
