// The interface between the web app and the desktop app, as the web app calls
// it.  This is part of the contract with every supported server, so it has to
// match web/src/electron_bridge.ts in zulip/zulip.
export type ElectronBridge = {
    send_event: (event_name: string | symbol, ...args: unknown[]) => boolean;
    on_event: (event_name: string, listener: (...args: unknown[]) => void) => void;
};
