# Tells one program that the session of Windows ends, with the messages that
# Windows itself sends when the user logs out or shuts the computer down.
param([Parameter(Mandatory)] [int] $ProcessId)

$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class Session {
    const uint WM_QUERYENDSESSION = 0x11;
    const uint WM_ENDSESSION = 0x16;
    const uint SMTO_NORMAL = 0;
    const uint TIMEOUT_MILLISECONDS = 5000;

    delegate bool WindowCallback(IntPtr window, IntPtr parameter);

    [DllImport("user32.dll")]
    static extern bool EnumWindows(WindowCallback callback, IntPtr parameter);

    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr SendMessageTimeout(
        IntPtr window, uint message, IntPtr wParam, IntPtr lParam, uint flags, uint timeout,
        out IntPtr result);

    // Returns how many windows got the messages.  PowerShell cannot call a method
    // with the name "End".
    public static int SendMessages(uint processId) {
        var windows = new List<IntPtr>();
        EnumWindows((window, parameter) => {
            uint owner;
            GetWindowThreadProcessId(window, out owner);
            if (owner == processId) {
                windows.Add(window);
            }
            return true;
        }, IntPtr.Zero);
        foreach (var message in new[] { WM_QUERYENDSESSION, WM_ENDSESSION }) {
            // The first message has no such parameter, and ignores it.
            foreach (var window in windows) {
                IntPtr result;
                SendMessageTimeout(
                    window, message, new IntPtr(1), IntPtr.Zero, SMTO_NORMAL,
                    TIMEOUT_MILLISECONDS, out result);
            }
        }
        return windows.Count;
    }
}
"@

$process = Get-Process -Id $ProcessId
if ([Session]::SendMessages($ProcessId) -eq 0) {
    throw "The program has no window."
}
if (-not $process.WaitForExit(10000)) {
    throw "The program goes on after the end of the session."
}
