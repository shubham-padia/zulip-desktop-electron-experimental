import type {ElectronApplication} from "@playwright/test";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["Example", "Other"]});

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
    const menus = await stand_ins.record_menus(app);
    const copied_texts = await record_copied_text(app);
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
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
    const menus = await stand_ins.record_menus(app);
    await Promise.all(servers.map(async ({url}) => page_helpers.wait_for_page(app, url)));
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
    const web_contents = await page_helpers.get_web_contents(app, servers[0]!.url);
    await web_contents.evaluate((contents) => {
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
    });
    await expect.poll(menus.labels).toContain("R&&D");
    await menus.click("Add to dictionary");
    // The shell has its own session.
    expect(await record.jsonValue()).toEqual(["Zulipp", "Zulipp", "Zulipp"]);
});
