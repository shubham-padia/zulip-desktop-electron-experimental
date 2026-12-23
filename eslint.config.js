// @ts-check

import js from "@eslint/js";
import confusingBrowserGlobals from "confusing-browser-globals";
import {defineConfig} from "eslint/config";
import prettier from "eslint-config-prettier";
import {createTypeScriptImportResolver} from "eslint-import-resolver-typescript";
import formatjs from "eslint-plugin-formatjs";
import * as importX from "eslint-plugin-import-x";
// @ts-expect-error This package has no types.
import promise from "eslint-plugin-promise";
import unicorn from "eslint-plugin-unicorn";
import globals from "globals";
import {configs as tseslint_configs} from "typescript-eslint";

// These rules follow eslint.config.js in zulip/zulip, so that code looks the
// same in both repositories.
export default defineConfig(
    {
        ignores: ["dist", "out", "test-results"],
    },
    js.configs.recommended,
    importX.flatConfigs.recommended,
    importX.flatConfigs.typescript,
    unicorn.configs.recommended,
    promise.configs["flat/recommended"],
    prettier,
    tseslint_configs.strictTypeChecked,
    tseslint_configs.stylisticTypeChecked,
    {
        plugins: {formatjs},
        linterOptions: {
            reportUnusedDisableDirectives: true,
        },
        languageOptions: {
            ecmaVersion: "latest",
            globals: globals.node,
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
            },
        },
        settings: {
            formatjs: {additionalFunctionNames: ["$t", "$t_with_tags"]},
            "import-x/resolver-next": [createTypeScriptImportResolver()],
        },
        rules: {
            // TypeScript checks this, and understands exhaustive switches.
            "@typescript-eslint/consistent-return": "off",
            "@typescript-eslint/consistent-type-assertions": ["error", {assertionStyle: "never"}],
            "@typescript-eslint/consistent-type-definitions": ["error", "type"],
            "@typescript-eslint/consistent-type-imports": "error",
            "@typescript-eslint/explicit-function-return-type": ["error", {allowExpressions: true}],
            "@typescript-eslint/member-ordering": "error",
            "@typescript-eslint/method-signature-style": "error",
            "@typescript-eslint/no-floating-promises": [
                "error",
                {
                    allowForKnownSafeCalls: [
                        {from: "package", name: ["suite", "test"], package: "node:test"},
                    ],
                },
            ],
            "@typescript-eslint/no-loop-func": "error",
            "@typescript-eslint/no-non-null-assertion": "off",
            "@typescript-eslint/no-restricted-imports": [
                "error",
                {paths: [{name: "zod", message: "Use zod/mini."}]},
            ],
            "@typescript-eslint/no-unnecessary-condition": "off",
            "@typescript-eslint/no-unnecessary-qualifier": "error",
            "@typescript-eslint/no-unused-vars": [
                "error",
                {args: "all", argsIgnorePattern: "^_", ignoreRestSiblings: true},
            ],
            "@typescript-eslint/no-use-before-define": [
                "error",
                {functions: false, variables: false},
            ],
            "@typescript-eslint/parameter-properties": "error",
            "@typescript-eslint/promise-function-async": "error",
            "@typescript-eslint/require-array-sort-compare": "error",
            // This conflicts with promise-function-async.
            "@typescript-eslint/require-await": "off",
            "@typescript-eslint/restrict-plus-operands": ["error", {}],
            "@typescript-eslint/restrict-template-expressions": ["error", {}],
            "@typescript-eslint/switch-exhaustiveness-check": "error",
            "array-callback-return": "error",
            "arrow-body-style": "error",
            curly: "error",
            eqeqeq: "error",
            "formatjs/enforce-default-message": ["error", "literal"],
            "formatjs/enforce-placeholders": "error",
            "formatjs/no-id": "error",
            "guard-for-in": "error",
            "import-x/extensions": ["error", "ignorePackages"],
            "import-x/first": "error",
            "import-x/newline-after-import": "error",
            "import-x/no-cycle": ["error", {ignoreExternal: true}],
            "import-x/no-duplicates": "error",
            "import-x/no-self-import": "error",
            // TypeScript reports these.
            "import-x/no-unresolved": "off",
            "import-x/no-useless-path-segments": "error",
            "import-x/order": [
                "error",
                {alphabetize: {order: "asc"}, "newlines-between": "always"},
            ],
            "import-x/unambiguous": "error",
            "lines-around-directive": "error",
            "new-cap": "error",
            "no-alert": "error",
            "no-bitwise": "error",
            "no-caller": "error",
            "no-constant-condition": ["error", {checkLoops: false}],
            "no-else-return": "error",
            "no-eval": "error",
            "no-implicit-coercion": "error",
            "no-label-var": "error",
            "no-labels": "error",
            "no-multi-str": "error",
            "no-new-func": "error",
            "no-new-wrappers": "error",
            "no-object-constructor": "error",
            "no-octal-escape": "error",
            "no-plusplus": "error",
            "no-proto": "error",
            "no-restricted-globals": ["error", ...confusingBrowserGlobals],
            "no-return-assign": "error",
            "no-script-url": "error",
            "no-self-compare": "error",
            "no-undef-init": "error",
            "no-unneeded-ternary": ["error", {defaultAssignment: false}],
            "no-useless-concat": "error",
            "no-var": "error",
            "object-shorthand": ["error", "always", {avoidExplicitReturnArrows: true}],
            "one-var": ["error", "never"],
            "prefer-arrow-callback": "error",
            "prefer-const": ["error", {ignoreReadBeforeAssign: true}],
            "promise/no-promise-in-callback": "off",
            "promise/prefer-await-to-then": ["error", {strict: true}],
            // This takes z.catch() for Promise.catch().  TypeScript checks both.
            "promise/valid-params": "off",
            radix: "error",
            "sort-imports": ["error", {ignoreDeclarationSort: true}],
            "spaced-comment": ["error", "always", {markers: ["/"]}],
            strict: "error",
            "unicorn/consistent-boolean-name": "off",
            "unicorn/consistent-class-member-order": "off",
            "unicorn/consistent-function-scoping": "off",
            "unicorn/dom-node-dataset": "off",
            "unicorn/filename-case": "off",
            "unicorn/max-nested-calls": "off",
            "unicorn/name-replacements": "off",
            "unicorn/no-asterisk-prefix-in-documentation-comments": "off",
            "unicorn/no-await-expression-member": "off",
            "unicorn/no-break-in-nested-loop": "off",
            "unicorn/no-declarations-before-early-exit": "off",
            "unicorn/no-duplicate-if-branches": "off",
            "unicorn/no-negated-condition": "off",
            "unicorn/no-null": "off",
            "unicorn/no-process-exit": "off",
            "unicorn/no-this-outside-of-class": "off",
            "unicorn/no-top-level-assignment-in-function": "off",
            "unicorn/no-top-level-side-effects": "off",
            "unicorn/no-unnecessary-parameters": "off",
            "unicorn/no-useless-undefined": "off",
            "unicorn/numeric-separators-style": "off",
            "unicorn/prefer-boolean-return": "off",
            "unicorn/prefer-combined-guards": "off",
            "unicorn/prefer-continue": "off",
            "unicorn/prefer-dom-node-html-methods": "off",
            "unicorn/prefer-early-return": "off",
            "unicorn/prefer-event-target": "off",
            "unicorn/prefer-global-this": "off",
            "unicorn/prefer-https": "off",
            "unicorn/prefer-includes-over-repeated-comparisons": "off",
            // Its fix would put a condition inside a message for translators.
            "unicorn/prefer-minimal-ternary": "off",
            "unicorn/prefer-number-coercion": "off",
            "unicorn/prefer-private-class-fields": "off",
            "unicorn/prefer-simple-condition-first": "off",
            "unicorn/prefer-smaller-scope": "off",
            "unicorn/prefer-string-raw": "off",
            "unicorn/prefer-ternary": "off",
            "unicorn/prefer-top-level-await": "off",
            "unicorn/prefer-type-literal-last": "off",
            "unicorn/prevent-abbreviations": "off",
            "unicorn/single-line-block-comment-style": "off",
            "unicorn/switch-case-braces": "off",
            "valid-typeof": ["error", {requireStringLiterals: true}],
            yoda: "error",
        },
    },
    {
        // Tests pass functions to the pages under test.  TypeScript checks what
        // those can use.
        files: ["tests/e2e/**"],
        languageOptions: {globals: globals.browser},
        rules: {"unicorn/isolated-functions": "off"},
    },
    {
        files: ["**/*.js"],
        extends: [tseslint_configs.disableTypeChecked],
        rules: {
            "@typescript-eslint/explicit-function-return-type": "off",
        },
    },
);
