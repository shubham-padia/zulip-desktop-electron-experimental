// Whether the app can show an organization's web app.
export type Connection = PageFailure | {status: "loading"} | {status: "ready"};

export type PageFailure =
    | ServerFailure
    // The organization logs people in on another site, and that one has the
    // problem.  The Zulip server cannot tell when it is over, so the app tries
    // the other site again, or leaves that to the user.
    | {status: "login_site_failure"; failure: LoadFailure; is_retried: boolean}
    | {status: "crashed"}
    // The page may still recover by itself.
    | {status: "unresponsive"};

export type ServerFailure = LoadFailure | {status: "server_error"; http_status: number};

// The server has sent nothing that the app could show.
export type LoadFailure =
    // Nothing answered, for example because there is no network.
    | {status: "unreachable"; error: string}
    // Someone may be reading the connection, so there is no way to continue.
    | {status: "untrusted_certificate"; error: string; is_not_yet_valid?: boolean};

// Takes a message from Chromium, such as "ERR_CERT_DATE_INVALID".
export function get_failure_from_error(error: string): LoadFailure {
    return {status: error.includes("ERR_CERT_") ? "untrusted_certificate" : "unreachable", error};
}

export function is_failure(connection: Connection): connection is PageFailure {
    return connection.status !== "loading" && connection.status !== "ready";
}
