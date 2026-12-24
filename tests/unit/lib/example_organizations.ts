import path from "node:path";
import type {TestContext} from "node:test";

import {JsonFile} from "../../../src/main/json_file.ts";
import {OrganizationStore} from "../../../src/main/organization_store.ts";
import type {ServerSettings} from "../../../src/main/server_settings.ts";

import {make_temporary_directory} from "./temporary_directory.ts";

// Pass what the test is about, so that the reader sees it there.
export function make_server_settings(changes: Partial<ServerSettings> = {}): ServerSettings {
    return {
        url: "https://chat.example.com",
        name: "Example",
        icon_url: "https://chat.example.com/icon.png",
        server_version: "12.0",
        feature_level: 400,
        ...changes,
    };
}

// A write that goes on after the end of a test would disturb the next one.
class FileWithoutLaterWrites extends JsonFile {
    // Only save_unsaved() saves which organization is active.
    override async write_later(): Promise<boolean> {
        return false;
    }
}

export function make_organizations_file(t: TestContext): JsonFile {
    return new FileWithoutLaterWrites(path.join(make_temporary_directory(t), "organizations.json"));
}

export function make_organization_store(t: TestContext): OrganizationStore {
    return new OrganizationStore(make_organizations_file(t));
}
