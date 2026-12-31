import { execFile } from "node:child_process";
import { getPriority } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

// PROCESS_INFORMATION_CLASS.ProcessPowerThrottling exposes the explicit
// execution-speed and timer-resolution overrides. Zero control is OS-managed.
const query = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class PowerThrottling {
  [StructLayout(LayoutKind.Sequential)]
  public struct State { public uint Version, ControlMask, StateMask; }
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool GetProcessInformation(IntPtr process, int infoClass, ref State info, int bytes);
  public static string Read(IntPtr process) {
    var info = new State { Version = 1 };
    if (!GetProcessInformation(process, 4, ref info, Marshal.SizeOf(info)))
      throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    return info.ControlMask + "/" + info.StateMask;
  }
}
"@
[PowerThrottling]::Read((Get-Process -Id ${process.pid}).Handle)
`;

/** Observe this Node process outside the measured operation, never the PowerShell helper. */
export async function observeProcessQos(platform = process.platform) {
  if (platform === "linux") return "nice=" + getPriority();
  if (platform !== "win32") throw Error("Unsupported measurement host");
  const powershell = join(
    process.env.SystemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const { stdout } = await promisify(execFile)(
    powershell,
    ["-NoProfile", "-NonInteractive", "-Command", query],
    { windowsHide: true },
  );
  const masks = stdout.trim();
  if (!/^\d+\/\d+$/u.test(masks))
    throw Error("Missing process power throttling state");
  return "power-throttling-control/state=" + masks;
}
