import type {ElectronBridge} from "../../../src/preload/electron_bridge.ts";

declare global {
    // Exposed by src/preload/organization.ts.
    const electron_bridge: ElectronBridge;
}
