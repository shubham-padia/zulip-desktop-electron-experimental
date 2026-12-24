// Finds the first language that the user reads and that is available.  Accepts
// one from another country, but not in another script: people who read
// "zh-HK" can read "zh-TW", but maybe not "zh-Hans".
export function find_closest_language(
    wanted: readonly string[],
    available: readonly string[],
): string | undefined {
    for (const code of wanted) {
        const wanted_script = get_language_and_script(code);
        const match = available.includes(code)
            ? code
            : available.find(
                  (candidate) =>
                      wanted_script !== undefined &&
                      get_language_and_script(candidate) === wanted_script,
              );
        if (match !== undefined) {
            return match;
        }
    }
    return undefined;
}

function get_language_and_script(code: string): string | undefined {
    try {
        const {language, script} = new Intl.Locale(code).maximize();
        return `${language}-${script}`;
    } catch {
        // The code comes from a file or from the computer, so it can be wrong.
        return undefined;
    }
}
