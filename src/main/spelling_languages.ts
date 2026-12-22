// Each language needs a dictionary that Chromium downloads and searches.
const MAX_LANGUAGES = 3;

// Finds the dictionaries for the languages that the user reads, which are codes
// such as "en-SG".  Where there is none for the country, uses one for another
// country with the same language.
export function choose_spelling_languages(
    wanted: readonly string[],
    available: readonly string[],
): string[] {
    const chosen = new Set<string>();
    for (const code of wanted) {
        const [language] = code.split("-", 1);
        const match = [
            code,
            language,
            available.find((candidate) => candidate.startsWith(`${language}-`)),
        ].find((candidate) => candidate !== undefined && available.includes(candidate));
        // Linux lists "en" after "en-GB".  That dictionary is for another
        // country, and would accept its spelling too.
        const is_covered = [...chosen].some((choice) => choice.startsWith(`${match}-`));
        if (match !== undefined && !is_covered) {
            chosen.add(match);
        }
    }
    return [...chosen].slice(0, MAX_LANGUAGES);
}

// For a user who has not chosen any.  Linux can run without a language, for
// example with LANG=C.UTF-8, and then reports nothing or "c".  A language without
// a dictionary is another case: checking its text as English would underline
// nearly every word.
export function default_spelling_languages(
    system_languages: readonly string[],
    available: readonly string[],
): string[] {
    const has_language = system_languages.some((code) => code !== "c");
    return choose_spelling_languages(has_language ? system_languages : ["en-US"], available);
}
