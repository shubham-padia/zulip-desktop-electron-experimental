// Reads proxy rules in the way that Chromium does, such as
// "proxy.example.com:8080" or "http=first.example.com;https=second.example.com".
// Chromium itself says nothing about rules that it does not understand, and
// connects without a proxy.

export type UnusableProxyField = "proxy_pac_url" | "proxy_rules";

type ProxiedScheme = "http" | "https";

const SCHEMES: readonly ProxiedScheme[] = ["https", "http"];

const PROXY_SERVER =
    /^(?:(?:https?|socks[45]?):\/\/)?(?:\[[\da-f:.]+\]|[^\s:/\\;,=?#@%[\]]+)(?::(?<port>\d{1,5}))?$/i;

// Returns the kinds of addresses that these rules have no proxy for.
export function get_schemes_without_proxy(rules: string): ProxiedScheme[] {
    const entries = rules
        .split(";")
        .map((entry) => entry.trim())
        .filter((entry) => entry !== "");
    const [first_entry] = entries;
    if (first_entry !== undefined && !first_entry.includes("=")) {
        // This is for all addresses, and Chromium ignores the rest.
        return is_proxy_list(first_entry) ? [] : [...SCHEMES];
    }
    const covered = new Set<string>();
    for (const entry of entries) {
        const [scheme = "", servers = "", ...rest] = entry.split("=").map((part) => part.trim());
        if (rest.length === 0 && is_proxy_list(servers)) {
            // Chromium does not know these names in capitals.
            covered.add(scheme);
        }
    }
    // "socks" is for everything that has no proxy of its own.
    return covered.has("socks") ? [] : SCHEMES.filter((scheme) => !covered.has(scheme));
}

// The first server has to be a proxy.  "direct://" after it is a choice of the
// user, for when the proxy does not answer.
function is_proxy_list(text: string): boolean {
    const [first_server = "", ...other_servers] = text.split(",").map((server) => server.trim());
    return (
        is_proxy_server(first_server) &&
        other_servers.every((server) => server === "direct://" || is_proxy_server(server))
    );
}

function is_proxy_server(text: string): boolean {
    const match = PROXY_SERVER.exec(text);
    const port = Number(match?.groups?.["port"] ?? 1);
    return match !== null && port >= 1 && port <= 65_535;
}
