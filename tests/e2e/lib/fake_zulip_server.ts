import http from "node:http";
import type {AddressInfo} from "node:net";

// One transparent pixel.
const ICON = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
);

// Stands in for a Zulip server.  Tests change its fields to choose how it
// answers.
export class FakeZulipServer {
    realm_name: string;
    zulip_version = "12.0";
    feature_level = 400;
    status = 200;
    // Paths that fail while the rest of the server works.
    readonly broken_paths = new Set<string>();
    // Requests for the server settings wait for this.
    settings_gate: Promise<void> = Promise.resolve();
    // Requests for everything else wait for this.
    page_gate: Promise<void> = Promise.resolve();
    page_html = "<h1>Zulip web app</h1>";
    // The content of files to download, by path.
    readonly files = new Map<string, string>();
    // Their names, unless "../report.txt" will do.
    readonly file_names = new Map<string, string>();
    // Breaks the connection in the middle of a file.
    is_cutting_off_files = false;
    // The last byte of a file waits for this.
    files_gate: Promise<void> = Promise.resolve();
    // The address that the server calls its own, if it has moved.
    new_url: string | undefined;
    // Who is logged in, by the value of the cookie "login".
    readonly users = new Map<string, {full_name: string; delivery_email: string}>();
    readonly redirects = new Map<string, string>();
    // The User-Agent header of each request, by path.
    readonly user_agents = new Map<string, string | undefined>();
    readonly #hostname: string;
    // Zero lets the system choose one at the first start.
    #port = 0;
    readonly #server = http.createServer((request, response) => {
        void this.#respond(request, response);
    });

    // Cookies ignore the port, so servers whose cookies must stay apart need
    // different names.  Chromium sends every name in .localhost here.
    constructor(realm_name: string, hostname = "localhost") {
        this.realm_name = realm_name;
        this.#hostname = hostname;
    }

    // Servers on different ports are different organizations.  The URL stays
    // the same after stop(), also if the server starts again.
    get url(): string {
        return `http://${this.#hostname}:${this.#port}`;
    }

    async start(): Promise<void> {
        return new Promise((resolve) => {
            this.#server.listen(this.#port, "127.0.0.1", () => {
                this.#port = this.#read_port();
                resolve();
            });
        });
    }

    async stop(): Promise<void> {
        return new Promise((resolve) => {
            this.#server.close(() => {
                resolve();
            });
            this.#server.closeAllConnections();
        });
    }

    #read_port(): number {
        const address = this.#server.address();
        if (address === null || typeof address === "string") {
            throw new Error("The server is not running.");
        }
        const {port}: AddressInfo = address;
        return port;
    }

    async #respond(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
        this.user_agents.set(request.url ?? "", request.headers["user-agent"]);
        if (request.url === "/api/v1/server_settings") {
            await this.settings_gate;
        } else {
            await this.page_gate;
        }
        response.statusCode = this.broken_paths.has(request.url ?? "") ? 500 : this.status;
        const redirect = this.redirects.get(request.url ?? "");
        if (redirect !== undefined) {
            response.writeHead(302, {Location: redirect}).end();
        } else if (this.files.has(request.url ?? "")) {
            const file_name = this.file_names.get(request.url ?? "") ?? "../report.txt";
            response.setHeader("Content-Disposition", `attachment; filename="${file_name}"`);
            await this.#send_file(response, this.files.get(request.url ?? "")!);
        } else {
            this.#answer(request, response);
        }
    }

    #answer({url, headers}: http.IncomingMessage, response: http.ServerResponse): void {
        switch (url) {
            case "/api/v1/server_settings":
                response.setHeader("Content-Type", "application/json");
                response.end(
                    JSON.stringify({
                        realm_url: this.new_url ?? this.url,
                        realm_uri: this.new_url ?? this.url,
                        realm_name: this.realm_name,
                        realm_icon: "/icon.png",
                        zulip_version: this.zulip_version,
                        zulip_feature_level: this.feature_level,
                    }),
                );
                break;
            case "/json/users/me": {
                const login = /login=(\w+)/.exec(headers.cookie ?? "")?.[1] ?? "";
                const user = this.users.get(login);
                if (user === undefined) {
                    response.statusCode = 401;
                }
                response.setHeader("Content-Type", "application/json");
                response.end(JSON.stringify({...user, email: "user1@example.com"}));
                break;
            }
            case "/icon.png":
                response.setHeader("Content-Type", "image/png");
                response.end(ICON);
                break;
            case undefined:
            default:
                response.setHeader("Content-Type", "text/html");
                response.end(`<!doctype html><title>${this.realm_name}</title>${this.page_html}`);
        }
    }

    async #send_file(response: http.ServerResponse, content: string): Promise<void> {
        response.setHeader("Content-Length", content.length);
        if (this.is_cutting_off_files) {
            response.write(content.slice(0, -1), () => {
                response.destroy();
            });
        } else {
            response.write(content.slice(0, -1));
            await this.files_gate;
            response.end(content.slice(-1));
        }
    }
}
