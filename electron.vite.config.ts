import {defineConfig} from "electron-vite";

export default defineConfig({
    main: {
        build: {
            rolldownOptions: {input: "src/main/index.ts"},
        },
    },
    preload: {
        build: {
            // A sandboxed preload script cannot load other files, or be an
            // ES module.
            isolatedEntries: true,
            rolldownOptions: {
                input: ["src/preload/organization.ts", "src/preload/shell.ts"],
                output: {format: "cjs", entryFileNames: "[name].cjs"},
            },
        },
    },
    renderer: {
        root: "src/shell",
        build: {
            outDir: "out/shell",
            rolldownOptions: {input: "src/shell/index.html"},
        },
    },
});
