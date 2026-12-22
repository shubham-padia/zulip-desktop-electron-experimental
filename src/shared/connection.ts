// Whether the app can show an organization's web app.
export type Connection = PageFailure | {status: "loading"} | {status: "ready"};

export type PageFailure =
    | ServerFailure
    | {status: "crashed"}
    // The page may still recover by itself.
    | {status: "unresponsive"};

export type ServerFailure =
    // Nothing answered, for example because there is no network.
    {status: "unreachable"; error: string} | {status: "server_error"; http_status: number};

export function is_failure(connection: Connection): connection is PageFailure {
    return connection.status !== "loading" && connection.status !== "ready";
}
