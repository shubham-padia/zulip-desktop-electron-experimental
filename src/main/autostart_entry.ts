import fs from "node:fs";
import path from "node:path";

import {find_app_image} from "./app_image.ts";
import * as json_file from "./json_file.ts";

// An AppImage runs from a folder with the second name.  zulip-desktop saved that.
const APP_IMAGE_LINE = /^Exec=.*(?:\.AppImage|\/\.mount_)/im;

type Program = {environment: NodeJS.ProcessEnv; executable_path: string};

export async function write_autostart_entry(file_path: string, program: Program): Promise<void> {
    await fs.promises.mkdir(path.dirname(file_path), {recursive: true});
    await fs.promises.writeFile(file_path, build_autostart_entry(get_program_path(program)));
}

// An update gives the file of an AppImage a new name if the name contains the
// version.  This keeps the rest of the entry, because desktops also note there
// that the user has turned it off.  Users can delete the entry too, so this does
// not create one.  It does not return before the file is written, because the
// app may be about to exit.
//
// The entry of an AppImage also changes when the user has installed a package
// instead.  The user may have written any other entry of a package.
export function update_autostart_entry(file_path: string, program: Program): void {
    let content;
    try {
        content = fs.readFileSync(file_path, "utf8");
    } catch (error) {
        if (json_file.is_file_missing(error)) {
            return;
        }
        throw error;
    }
    if (find_app_image(program) === undefined && !APP_IMAGE_LINE.test(content)) {
        return;
    }
    const new_content = content.replace(/^Exec=.*$/m, () =>
        build_exec_line(get_program_path(program)),
    );
    if (new_content !== content) {
        fs.writeFileSync(file_path, new_content);
    }
}

// An AppImage runs from a temporary folder with another name each time.
function get_program_path(program: Program): string {
    return find_app_image(program) ?? program.executable_path;
}

// Returns the content of a file that makes a Linux desktop start the program at
// login.  See https://specifications.freedesktop.org/desktop-entry/latest/.
export function build_autostart_entry(program_path: string): string {
    return `[Desktop Entry]
Type=Application
Name=Zulip
${build_exec_line(program_path)}
X-GNOME-Autostart-enabled=true
`;
}

function build_exec_line(program_path: string): string {
    const quoted_path = program_path
        .replaceAll(/["$\\`]/g, String.raw`\$&`)
        // The file format has a second layer of escaping.
        .replaceAll("\\", "\\\\")
        .replaceAll("%", "%%");
    return `Exec="${quoted_path}"`;
}
