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

function make_intl(locale: string, messages: Record<string, string>): IntlShape {
    return createIntl({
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
