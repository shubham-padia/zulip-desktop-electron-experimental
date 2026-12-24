import {type Session, app, webContents} from "electron/main";

import * as language_name from "../shared/language_name.ts";
import type {SpellingLanguages} from "../shared/shell_ipc.ts";

import type {SettingsStore} from "./settings_store.ts";
import {choose_spelling_languages, get_default_spelling_languages} from "./spelling_languages.ts";

// Underlines misspelled words in every session.
export function check_spelling(settings: SettingsStore): void {
    const sessions = new Set<Session>();

    function update(session: Session): void {
        const {check_spelling: is_enabled} = settings.current;
        // macOS has its own spelling checker, which detects the language.
        if (process.platform !== "darwin") {
            // Each language can start the download of a dictionary.
            session.setSpellCheckerLanguages(
                is_enabled ? get_wanted_languages(settings, session) : [],
            );
        }
        // This comes last, because choosing languages turns the checker on.
        session.setSpellCheckerEnabled(is_enabled);
    }

    app.on("session-created", (session) => {
        const [first_session] = sessions;
        sessions.add(session);
        update(session);
        // The first session is that of the shell, so it has every word.
        if (process.platform === "linux" && first_session !== undefined) {
            void copy_dictionary(first_session, session);
        }
    });
    settings.on("change", () => {
        for (const session of sessions) {
            update(session);
        }
    });
}

function get_wanted_languages(settings: SettingsStore, session: Session): string[] {
    const {spelling_languages} = settings.current;
    const available = session.availableSpellCheckerLanguages;
    return spelling_languages === null
        ? get_default_spelling_languages(app.getPreferredSystemLanguages(), available)
        : choose_spelling_languages(spelling_languages, available);
}

// The user also sees the languages while the checker is off.
export function list_spelling_languages(
    settings: SettingsStore,
    session: Session,
): SpellingLanguages {
    if (process.platform === "darwin") {
        return {available: [], chosen: []};
    }
    return {
        available: session.availableSpellCheckerLanguages
            .map((locale) => ({locale, name: language_name.get_language_display_name(locale)}))
            .toSorted((a, b) => a.name.localeCompare(b.name)),
        chosen: get_wanted_languages(settings, session),
    };
}

// macOS and Windows keep one dictionary for the user.  On Linux, each session
// has its own, but a word is not only right in one organization.
export function add_to_dictionaries(word: string): void {
    const sessions = new Set(webContents.getAllWebContents().map((contents) => contents.session));
    for (const session of sessions) {
        session.addWordToSpellCheckerDictionary(word);
    }
}

async function copy_dictionary(source: Session, target: Session): Promise<void> {
    const words = await source.listWordsInSpellCheckerDictionary();
    for (const word of words) {
        target.addWordToSpellCheckerDictionary(word);
    }
}
