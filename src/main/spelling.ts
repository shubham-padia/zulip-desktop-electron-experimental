import {type Session, app} from "electron/main";

import type {SettingsStore} from "./settings_store.ts";
import {choose_spelling_languages, default_spelling_languages} from "./spelling_languages.ts";

// Underlines misspelled words in every session.
export function check_spelling(settings: SettingsStore): void {
    const sessions = new Set<Session>();

    function update(session: Session): void {
        const {check_spelling: is_enabled} = settings.current;
        // macOS has its own spelling checker, which detects the language.
        if (process.platform !== "darwin") {
            // Each language can start the download of a dictionary.
            session.setSpellCheckerLanguages(is_enabled ? wanted_languages(settings, session) : []);
        }
        // This comes last, because choosing languages turns the checker on.
        session.setSpellCheckerEnabled(is_enabled);
    }

    app.on("session-created", (session) => {
        sessions.add(session);
        update(session);
    });
    settings.on("change", () => {
        for (const session of sessions) {
            update(session);
        }
    });
}

function wanted_languages(settings: SettingsStore, session: Session): string[] {
    const {spelling_languages} = settings.current;
    const available = session.availableSpellCheckerLanguages;
    return spelling_languages === null
        ? default_spelling_languages(app.getPreferredSystemLanguages(), available)
        : choose_spelling_languages(spelling_languages, available);
}
