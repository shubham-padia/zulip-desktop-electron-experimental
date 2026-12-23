import fs from "node:fs";
import path from "node:path";
import type {TestEvent} from "node:test/reporters";

const SOURCE_DIRECTORY = path.join(import.meta.dirname, "../../../src");

// These run in a page, so only the end-to-end tests can use most of them.
const PAGE_DIRECTORIES = ["preload/", "shell/"];

// The unit tests run every line of the other files, as they do for most files
// of zulip/zulip.  Test a new file instead of adding it here, unless it needs
// Electron.
const NOT_FULLY_COVERED = new Set([
    "main/add_organization.ts",
    "main/background_color.ts",
    "main/badge.ts",
    "main/choose_path.ts",
    "main/chosen_files.ts",
    "main/connect_shell.ts",
    "main/context_menu.ts",
    "main/custom_css.ts",
    "main/download_question_limiter.ts",
    "main/downloads.ts",
    "main/external_browser.ts",
    "main/flash_taskbar.ts",
    "main/folder_test.ts",
    "main/idle_monitor.ts",
    "main/index.ts",
    "main/language.ts",
    "main/log_file.ts",
    "main/login_token.ts",
    "main/mark_as_downloaded.ts",
    "main/menu.ts",
    "main/menu_groups.ts",
    "main/menu_label.ts",
    "main/organization_ipc.ts",
    "main/organization_menu.ts",
    "main/organization_page.ts",
    "main/organization_pages.ts",
    "main/page_links.ts",
    "main/page_zoom.ts",
    "main/permissions.ts",
    "main/press_events.ts",
    "main/proxy.ts",
    "main/reset_app.ts",
    "main/save_logs.ts",
    "main/shell_ipc.ts",
    "main/shell_protocol.ts",
    "main/shell_state.ts",
    "main/shell_window.ts",
    "main/show_when_loaded.ts",
    "main/spelling.ts",
    "main/start_at_login.ts",
    "main/start_problems.ts",
    "main/system_notifications.ts",
    "main/tray.ts",
    "main/unread_total.ts",
    "main/update_messages.ts",
    "main/updates.ts",
    "main/window_visibility.ts",
    "shared/i18n.ts",
    "shared/managed_configuration_problem.ts",
    "shared/organization_ipc.ts",
    "shared/save_failure.ts",
    "shared/shell_ipc.ts",
]);

function find_problems(uncovered_lines: ReadonlyMap<string, readonly number[]>): string[] {
    const files = fs
        .readdirSync(SOURCE_DIRECTORY, {recursive: true, encoding: "utf8"})
        .map((file) => file.replaceAll(path.sep, "/"))
        .filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts"))
        .filter((file) => PAGE_DIRECTORIES.every((directory) => !file.startsWith(directory)));
    const problems = [...NOT_FULLY_COVERED.difference(new Set(files))].map(
        (file) => `${file} is gone.  Remove it from NOT_FULLY_COVERED.`,
    );
    for (const file of files) {
        const lines = uncovered_lines.get(file);
        const is_covered = lines?.length === 0;
        if (is_covered && NOT_FULLY_COVERED.has(file)) {
            problems.push(`${file} is fully covered now.  Remove it from NOT_FULLY_COVERED.`);
        } else if (!is_covered && !NOT_FULLY_COVERED.has(file)) {
            const what = lines === undefined ? "" : ` for line ${lines.join(", ")}`;
            problems.push(`${file} has no unit test${what}.`);
        }
    }
    return problems;
}

// Fails if the unit tests miss a line that they should cover.
export default async function* report_coverage(
    source: AsyncIterable<TestEvent>,
): AsyncGenerator<string> {
    for await (const event of source) {
        if (event.type === "test:coverage") {
            const problems = find_problems(
                new Map(
                    event.data.summary.files.map((file) => [
                        path.relative(SOURCE_DIRECTORY, file.path).replaceAll(path.sep, "/"),
                        file.lines.filter(({count}) => count === 0).map(({line}) => line),
                    ]),
                ),
            );
            if (problems.length > 0) {
                process.exitCode = 1;
                yield `\nCoverage (see ${import.meta.filename}):\n${problems.join("\n")}\n`;
            }
        }
    }
}
