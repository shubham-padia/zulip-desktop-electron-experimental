import path from "node:path";

// Returns the file of the AppImage that this copy of the app runs from, if any.
// Programs that an AppImage starts inherit its environment, so the variables
// can also describe another program, such as an editor with a terminal.
export function find_app_image({
    environment,
    executable_path,
}: {
    environment: NodeJS.ProcessEnv;
    executable_path: string;
}): string | undefined {
    const {APPIMAGE: image_path, APPDIR: mount_directory} = environment;
    const is_app_image =
        mount_directory !== undefined &&
        executable_path.startsWith(path.posix.join(mount_directory, "/"));
    return is_app_image ? image_path : undefined;
}
