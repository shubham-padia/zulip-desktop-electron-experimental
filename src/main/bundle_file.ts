import path from "node:path";

const CONTENT_TYPES = new Map([
    [".css", "text/css; charset=utf-8"],
    [".gif", "image/gif"],
    [".html", "text/html; charset=utf-8"],
    [".jpg", "image/jpeg"],
    [".js", "text/javascript; charset=utf-8"],
    [".ogg", "audio/ogg"],
    [".png", "image/png"],
    [".svg", "image/svg+xml"],
    [".webp", "image/webp"],
    [".woff2", "font/woff2"],
]);

type BundleFile = {
    content_type: string;
    relative_path: string;
};

// Finds the file in `bundle_directory` that `url` refers to.  Returns
// undefined for a file outside that directory or of an unexpected type.
export function find_bundle_file(bundle_directory: string, url: URL): BundleFile | undefined {
    if (url.host !== "shell") {
        return undefined;
    }
    let pathname;
    try {
        pathname = decodeURIComponent(url.pathname);
    } catch {
        return undefined;
    }

    const root = path.resolve(bundle_directory);
    const relative_path = path.relative(root, path.resolve(root, `.${pathname}`));
    if (relative_path.startsWith("..") || path.isAbsolute(relative_path)) {
        return undefined;
    }

    const content_type = CONTENT_TYPES.get(path.extname(relative_path));
    if (content_type === undefined) {
        return undefined;
    }
    return {content_type, relative_path};
}
