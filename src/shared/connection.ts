// Whether the app can show an organization's web app.
export type Connection = PageFailure | {status: "loading"} | {status: "ready"};

export type PageFailure =
    | ServerFailure
    | {status: "crashed"}
    // The page may still recover by itself.
    | {status: "unresponsive"};

export type ServerFailure =
    // Nothing answered, for example because there is no network.
    | {status: "unreachable"; error: string}
    // Someone may be reading the connection, so there is no way to continue.
    | {status: "untrusted_certificate"; error: string; is_not_yet_valid?: boolean}
    | {status: "server_error"; http_status: number};

// Takes a message from Chromium, such as "ERR_CERT_DATE_INVALID".
export function failure_from_error(error: string): ServerFailure {
    return {status: error.includes("ERR_CERT_") ? "untrusted_certificate" : "unreachable", error};
}

export function is_failure(connection: Connection): connection is PageFailure {
    return connection.status !== "loading" && connection.status !== "ready";
}
