import {
    DEFAULT_INTL_CONFIG,
    IntlErrorCode,
    type IntlShape,
    type MessageDescriptor,
    createIntl,
} from "@formatjs/intl";

const DEFAULT_LOCALE = "en";

let intl = make_intl(DEFAULT_LOCALE, {});

// The translations use the English strings as keys.
export function set_language(locale: string, messages: Record<string, string>): void {
    intl = make_intl(locale, messages);
}

// Tag every string that a user can see with this.  A tool collects the tagged
// strings for the translators, so defaultMessage has to be a literal.
export function $t(
    descriptor: MessageDescriptor & {defaultMessage: string},
    values?: Record<string, string | number>,
): string {
    // eslint-disable-next-line formatjs/enforce-default-message, formatjs/no-id -- The caller has the literal.
    return intl.formatMessage({...descriptor, id: descriptor.defaultMessage}, values);
}

const START_OF_NAME = "\u{2068}";
const END_OF_NAME = "\u{2069}";

// Use this for a name in a sentence on the screen.  Otherwise, a name in Arabic
// or Hebrew can move the punctuation and the words beside it.
export function isolate(name: string): string {
    return `${START_OF_NAME}${name}${END_OF_NAME}`;
}

// Use this before comparing a text with what the user types.
export function without_isolation(text: string): string {
    return text.replaceAll(START_OF_NAME, "").replaceAll(END_OF_NAME, "");
}

// Like $t, for a message with tags such as <link>text</link>.  Each function
// gets the text inside its tag.  Returns the parts of the message in order.
export function $t_with_tags(
    descriptor: MessageDescriptor & {defaultMessage: string},
    tags: Record<string, (text: string) => object>,
): unknown {
    const values = Object.fromEntries(
        Object.entries(tags).map(([name, make_tag]) => [
            name,
            (parts: unknown[]) => make_tag(parts.join("")),
        ]),
    );
    // eslint-disable-next-line formatjs/enforce-default-message, formatjs/no-id -- The caller has the literal.
    return intl.formatMessage({...descriptor, id: descriptor.defaultMessage}, values);
}

function make_intl(locale: string, messages: Record<string, string>): IntlShape<object> {
    return createIntl<object>({
        locale,
        defaultLocale: DEFAULT_LOCALE,
        messages,
        onError(error) {
            // New strings stay in English until somebody translates them.
            if (error.code !== IntlErrorCode.MISSING_TRANSLATION) {
                DEFAULT_INTL_CONFIG.onError(error);
            }
        },
    });
}
