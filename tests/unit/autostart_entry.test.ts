import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";

import * as autostart_entry from "../../src/main/autostart_entry.ts";

import {make_temporary_directory} from "./lib/temporary_directory.ts";

const APP_IMAGE = {
    environment: {APPIMAGE: "/home/me/Zulip-6.0.1.AppImage", APPDIR: "/tmp/.mount_ZulipAbc"},
    executable_path: "/tmp/.mount_ZulipAbc/zulip",
};

test("quotes the path of the program", () => {
    const cases = {
        "/opt/Zulip/zulip": '"/opt/Zulip/zulip"',
        "/home/me/My Apps/Zulip.AppImage": '"/home/me/My Apps/Zulip.AppImage"',
        "/home/me/100%/zulip": '"/home/me/100%%/zulip"',
        '/home/me/"$HOME`/zulip': '"/home/me/\\\\"\\\\$HOME\\\\`/zulip"',
        "/home/me/back\\slash": String.raw`"/home/me/back\\\\slash"`,
    };
    for (const [program_path, expected] of Object.entries(cases)) {
        const exec_line = autostart_entry
            .build_autostart_entry(program_path)
            .split("\n")
            .find((line) => line.startsWith("Exec="));
        assert.equal(exec_line, `Exec=${expected}`);
    }
});

test("starts the app, and not the AppImage of another program", async (t) => {
    const file_path = path.join(make_temporary_directory(t), "autostart", "zulip.desktop");
    await autostart_entry.write_autostart_entry(file_path, APP_IMAGE);
    assert.match(fs.readFileSync(file_path, "utf8"), /^Exec="\/home\/me\/Zulip-6.0.1.AppImage"$/m);

    await autostart_entry.write_autostart_entry(file_path, {
        ...APP_IMAGE,
        executable_path: "/opt/Zulip/zulip",
    });
    assert.match(fs.readFileSync(file_path, "utf8"), /^Exec="\/opt\/Zulip\/zulip"$/m);
});

test("follows an AppImage that an update has renamed", (t) => {
    const file_path = path.join(make_temporary_directory(t), "zulip.desktop");
    autostart_entry.update_autostart_entry(file_path, APP_IMAGE);
    assert.equal(fs.existsSync(file_path), false);

    // Some desktops turn an entry off in this way.
    const old_entry = `${autostart_entry.build_autostart_entry("/home/me/Zulip-6.0.0.AppImage")}Hidden=true\n`;
    fs.writeFileSync(file_path, old_entry);
    autostart_entry.update_autostart_entry(file_path, APP_IMAGE);
    assert.equal(fs.readFileSync(file_path, "utf8"), old_entry.replace("6.0.0", "6.0.1"));
});

test("repairs the entry of zulip-desktop for an AppImage", (t) => {
    const file_path = path.join(make_temporary_directory(t), "zulip.desktop");
    // This folder is gone when the AppImage quits.
    const old_entry = `[Desktop Entry]
Type=Application
Version=1.0
Name=zulip
Comment=zulipstartup script
Exec=/tmp/.mount_ZulipXyz/zulip
StartupNotify=false
Terminal=false`;
    fs.writeFileSync(file_path, old_entry);
    autostart_entry.update_autostart_entry(file_path, APP_IMAGE);
    assert.equal(
        fs.readFileSync(file_path, "utf8"),
        old_entry.replace("/tmp/.mount_ZulipXyz/zulip", '"/home/me/Zulip-6.0.1.AppImage"'),
    );
});

test("starts the package that has replaced an AppImage", (t) => {
    const file_path = path.join(make_temporary_directory(t), "zulip.desktop");
    const program = {...APP_IMAGE, executable_path: "/opt/Zulip/zulip"};
    const new_entry = `[Desktop Entry]\nExec="/opt/Zulip/zulip"\nHidden=true\n`;
    for (const command of ['"/home/me/Zulip-6.0.0.AppImage"', "/tmp/.mount_ZulipXyz/zulip"]) {
        fs.writeFileSync(file_path, `[Desktop Entry]\nExec=${command}\nHidden=true\n`);
        autostart_entry.update_autostart_entry(file_path, program);
        assert.equal(fs.readFileSync(file_path, "utf8"), new_entry);
    }

    // The user may have changed the entry of a package by hand.
    const own_entry = "[Desktop Entry]\nExec=/opt/Zulip/zulip --hidden\n";
    fs.writeFileSync(file_path, own_entry);
    autostart_entry.update_autostart_entry(file_path, program);
    assert.equal(fs.readFileSync(file_path, "utf8"), own_entry);
});

test("reports an entry that it cannot read", (t) => {
    // Nobody can read a folder like a file.
    const file_path = make_temporary_directory(t);
    assert.throws(() => {
        autostart_entry.update_autostart_entry(file_path, APP_IMAGE);
    }, /EISDIR/);
});
