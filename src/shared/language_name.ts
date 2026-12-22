// People look for the name of a language in that language.
export function name_of_language(locale: string): string {
    try {
        const name = new Intl.DisplayNames([locale], {type: "language"}).of(locale) ?? locale;
        // Many languages write their name in lowercase in a sentence, but this
        // goes into a list.
        return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
    } catch {
        // An administrator can write anything into the file with the settings.
        return locale;
    }
}
