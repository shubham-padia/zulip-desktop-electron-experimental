// People look for the name of a language in that language.
export function name_of_language(locale: string): string {
    switch (locale) {
        // Chromium only has English names for these.
        case "be":
            return "Беларуская";
        case "bqi":
            return "Bakhtiari";
        case "cy":
            return "Cymraeg";
        case "eu":
            return "Euskara";
        case "fo":
            return "Føroyskt";
        case "gl":
            return "Galego";
        case "hy":
            return "Հայերեն";
        case "mn":
            return "Монгол";
        case "nn":
            return "Norsk nynorsk";
        case "si":
            return "සිංහල";
        case "sq":
            return "Shqip";
        case "tg":
            return "Тоҷикӣ";
    }

    let name: string | undefined;
    try {
        name = new Intl.DisplayNames([locale], {
            type: "language",
            languageDisplay: "standard",
        }).of(locale);
    } catch {
        // A code from the system or a file can be anything.
        return locale;
    }
    // Many languages write their name in lowercase in a sentence, but this goes
    // into a list.
    return (name ?? locale).replace(/^./u, (letter) => letter.toLocaleUpperCase(locale));
}

// Each of these also has a translation for another country.
export function name_of_translation(locale: string): string {
    switch (locale) {
        case "en":
            return name_of_language("en-US");
        case "pt":
            return name_of_language("pt-BR");
        default:
            return name_of_language(locale);
    }
}
