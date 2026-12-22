import {defineConfig} from "electron-vite";

export default defineConfig({
    main: {
        build: {
            rolldownOptions: {input: "src/main/index.ts"},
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
