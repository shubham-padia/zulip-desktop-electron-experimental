import fs from "node:fs";
import path from "node:path";

import {app} from "electron/main";
import * as z from "zod/mini";

import {set_language} from "../shared/i18n.ts";
import type {Language, Translation} from "../shared/shell_ipc.ts";

import {closest_language} from "./closest_language.ts";
import type {SettingsStore} from "./settings_store.ts";

const TRANSLATIONS_DIRECTORY = path.join(import.meta.dirname, "../../translations");

const messages_schema = z.record(z.string(), z.string());

// Shows the text of the app in the language that the user chose, or in that of
// the computer.  Create this before anything that has text, so that its
// listener for new settings runs first.
export class AppLanguage {
    translation: Translation;
    readonly languages: readonly Language[];

    constructor(settings: SettingsStore) {
        this.languages = fs
            .readdirSync(TRANSLATIONS_DIRECTORY)
            .filter((file_name) => file_name.endsWith(".json"))
            .map((file_name) => path.basename(file_name, ".json"))
            .toSorted((a, b) => a.localeCompare(b, "en"))
            .map((locale) => ({locale, name: name_of_language(locale)}));
        this.translation = this.#load(settings.current.language);
        settings.on("change", (current, previous) => {
            if (current.language !== previous.language) {
                this.translation = this.#load(current.language);
            }
        });
    }

    #load(chosen_language: string | null): Translation {
        const wanted = [
            ...(chosen_language === null ? [] : [chosen_language]),
            ...app.getPreferredSystemLanguages(),
        ];
        const locale =
            closest_language(
                wanted,
                this.languages.map((language) => language.locale),
            ) ?? "en";
        const translation = {locale, messages: read_messages(locale)};
        set_language(translation.locale, translation.messages);
        return translation;
    }
}

// People look for the name of a language in that language.
function name_of_language(locale: string): string {
    const name = new Intl.DisplayNames([locale], {type: "language"}).of(locale) ?? locale;
    // Many languages write their name in lowercase in a sentence, but this goes
    // into a list.
    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
}

function read_messages(locale: string): Record<string, string> {
    try {
        const content = fs.readFileSync(
            path.join(TRANSLATIONS_DIRECTORY, `${locale}.json`),
            "utf8",
        );
        return messages_schema.parse(JSON.parse(content));
    } catch (error) {
        console.error(`Could not load the translation for ${locale}.`, error);
        return {};
    }
}
