// Zulip allows names of 40 characters.  Another server could send megabytes.
const MAXIMUM_TEXT_LENGTH = 100;

// These start a new line, or change the direction of all text after them, also
// outside the name.  Names in Arabic or Hebrew do not need them.
const CHARACTERS_THAT_CHANGE_OTHER_TEXT =
    /[\p{Cc}\u{2028}\u{2029}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;

// These show nothing by themselves.  Some have a use between others, such as in
// Persian words and in emoji, so names keep them.
const ONLY_INVISIBLE_CHARACTERS = /^[\s\p{Default_Ignorable_Code_Point}\u{2800}]*$/u;

// Makes a text from a server safe to show on one line.  Returns undefined if
// there is nothing to see in it.
export function clean_text(text: string): string | undefined {
    const short_text = text
        .replaceAll(CHARACTERS_THAT_CHANGE_OTHER_TEXT, "")
        .trim()
        .slice(0, MAXIMUM_TEXT_LENGTH)
        // This is half of an emoji.
        .replace(/\p{Surrogate}$/u, "");
    return ONLY_INVISIBLE_CHARACTERS.test(short_text) ? undefined : short_text;
}
