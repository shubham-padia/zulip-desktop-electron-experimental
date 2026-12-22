/**
@type {import("stylelint").Config}
*/
export default {
    extends: ["stylelint-config-standard"],
    rules: {
        // Nested rules make the order that this asks for hard to read.
        "no-descending-specificity": null,

        // Colors are written in one way, as in the Zulip web app.
        "color-named": "never",
        "color-no-hex": true,
        "function-disallowed-list": ["rgb"],

        "declaration-property-value-disallowed-list": {
            // How wide these are depends on the browser.
            "/^(border(-top|-right|-bottom|-left)?|outline)(-width)?$/": [
                /\b(thin|medium|thick)\b/,
            ],
        },

        // The app must not load anything from the internet for its own pages.
        "function-url-no-scheme-relative": true,
        "function-url-scheme-allowed-list": ["data"],
    },
};
