import {once} from "node:events";
import net from "node:net";

import {expect} from "@playwright/test";

// The name of the server in the first message of HTTPS, after its length.
const HTTPS_HOSTNAME = /\0\0\0.\0.\0\0.([\w.-]+\.[\w-]+)/s;
const HTTP_HOSTNAME = /^Host: (.*)$/im;

// What Chromium asks at every start.  The tests work without the answers.
const IGNORED_HOSTNAMES = [
    // The dictionaries of the spelling checker.
    "redirector.gvt1.com",
    // On Windows, the settings of the system tell it to look for a proxy there.
    "wpad",
];

// Stands in for the whole internet, so that no test depends on it.  The app
// comes here for each name except localhost.
class InternetTrap {
    #hostnames: string[] = [];
    readonly #server = net.createServer((socket) => {
        // The app may be gone already.
        socket.on("error", () => undefined);
        socket.once("data", (data) => {
            this.#hostnames.push(find_hostname(data.toString("latin1")));
            socket.destroy();
        });
    });

    async switches(): Promise<string[]> {
        if (!this.#server.listening) {
            this.#server.listen(0, "127.0.0.1");
            await once(this.#server, "listening");
            // Nobody closes it at the end of the tests.
            this.#server.unref();
        }
        const address = this.#server.address();
        if (address === null || typeof address === "string") {
            throw new Error("The internet trap has no port.");
        }
        const rules = [
            `MAP * 127.0.0.1:${address.port}`,
            "EXCLUDE 127.0.0.1",
            "EXCLUDE localhost",
            "EXCLUDE *.localhost",
            // The app uses such a name to connect to nothing.
            "EXCLUDE *.invalid",
        ];
        return [`--host-resolver-rules=${rules.join(",")}`];
    }

    check(): void {
        const hostnames = this.#hostnames.filter((hostname) =>
            IGNORED_HOSTNAMES.every((ignored) => !hostname.startsWith(ignored)),
        );
        this.#hostnames = [];
        expect(hostnames, "servers on the internet that the app asked").toEqual([]);
    }
}

export const internet_trap = new InternetTrap();

function find_hostname(request: string): string {
    const match = HTTPS_HOSTNAME.exec(request) ?? HTTP_HOSTNAME.exec(request);
    return match?.[1] ?? `an unknown server, with ${JSON.stringify(request.slice(0, 100))}`;
}
