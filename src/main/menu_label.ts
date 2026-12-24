// Windows and Linux underline the letter after an "&", and no system shows a
// single one.
export function escape_menu_label(text: string): string {
    return text.replaceAll("&", "&&");
}
