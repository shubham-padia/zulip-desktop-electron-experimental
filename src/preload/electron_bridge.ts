// The interface between the web app and the desktop app, as the web app calls
// it.  This is part of the contract with every supported server, so it has to
// match web/src/electron_bridge.ts in zulip/zulip.
export type ElectronBridge = {
    send_event: (event_name: string | symbol, ...args: unknown[]) => boolean;
    on_event: (event_name: string, listener: (...args: unknown[]) => void) => void;
    new_notification: (
        title: string,
        options: NotificationOptions,
        dispatch: (type: string, event_init: EventInit) => boolean,
    ) => NotificationData;
    get_idle_on_system: () => boolean;
    get_last_active_on_system: () => number;
    decrypt_clipboard: (version: number) => ClipboardDecrypter;
};

export type ClipboardDecrypter = {
    version: number;
    key: Uint8Array;
    pasted: Promise<string>;
};

type NotificationData = Pick<
    Notification,
    "body" | "close" | "data" | "dir" | "icon" | "lang" | "tag" | "title"
>;
