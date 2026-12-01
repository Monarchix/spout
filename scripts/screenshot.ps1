# Launches the built app on one screen and saves a picture of its window.
#   pwsh scripts/screenshot.ps1 -Exe <spout.exe> -Screen downloads -Out shot.png [-Wait 4] [-AppArgs "--add=<link>"]
# Uses PrintWindow, so the window does not have to be in front.
param(
    [Parameter(Mandatory)] [string]$Exe,
    [Parameter(Mandatory)] [string]$Screen,
    [Parameter(Mandatory)] [string]$Out,
    [int]$Wait = 4,
    [string[]]$AppArgs = @()
)

Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Shot {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[void][Shot]::SetProcessDPIAware()

$p = Start-Process -FilePath $Exe -ArgumentList (@("--screen=$Screen") + $AppArgs) -PassThru
try {
    $deadline = (Get-Date).AddSeconds(20)
    do {
        Start-Sleep -Milliseconds 300
        $p.Refresh()
    } while ($p.MainWindowHandle -eq [IntPtr]::Zero -and (Get-Date) -lt $deadline)
    if ($p.MainWindowHandle -eq [IntPtr]::Zero) { throw "The window never appeared." }

    Start-Sleep -Seconds $Wait
    $r = New-Object Shot+RECT
    [void][Shot]::GetWindowRect($p.MainWindowHandle, [ref]$r)
    $bmp = New-Object System.Drawing.Bitmap(($r.R - $r.L), ($r.B - $r.T))
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $dc = $g.GetHdc()
    # 2 = PW_RENDERFULLCONTENT, needed for the WebView's GPU-composited surface.
    [void][Shot]::PrintWindow($p.MainWindowHandle, $dc, 2)
    $g.ReleaseHdc($dc)
    $g.Dispose()
    $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Output "saved $Out"
}
finally {
    # Close it the way a person would, so the app's own shutdown runs (it stops
    # any spotDL it started); force only if that does not work.
    if (-not $p.HasExited) {
        [void]$p.CloseMainWindow()
        if (-not $p.WaitForExit(5000)) { Stop-Process -Id $p.Id -Force }
    }
}
