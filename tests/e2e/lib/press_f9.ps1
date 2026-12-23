# Presses F9 again and again, like a person at the keyboard, until something
# ends this script.
$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class Keyboard {
    const byte VK_F9 = 0x78;
    const uint KEYEVENTF_KEYUP = 2;

    [DllImport("user32.dll")]
    static extern void keybd_event(byte key, byte scanCode, uint flags, UIntPtr extraInfo);

    public static void Press() {
        keybd_event(VK_F9, 0, 0, UIntPtr.Zero);
        keybd_event(VK_F9, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }
}
"@

while ($true) {
    [Keyboard]::Press()
    Start-Sleep -Milliseconds 500
}
