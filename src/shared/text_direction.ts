const RIGHT_TO_LEFT_LANGUAGES: ReadonlySet<string> = new Set([
    "ar",
    "bqi",
    "ckb",
    "dv",
    "fa",
    "he",
    "ps",
    "sd",
    "ug",
    "ur",
    "yi",
]);

export function get_text_direction(locale: string): "ltr" | "rtl" {
    return RIGHT_TO_LEFT_LANGUAGES.has(new Intl.Locale(locale).language) ? "rtl" : "ltr";
}
