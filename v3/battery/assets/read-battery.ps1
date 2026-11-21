$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
. "$PSScriptRoot\power.ps1"

$clock = [Diagnostics.Stopwatch]::StartNew()
$listenEveryMs = 60000
$listenedAt = -$listenEveryMs
$listenerReady = $null
$heard = @{}

while ($null -ne [Console]::ReadLine()) {
    $pc = [FocusdPower]::Battery()
    $ldevice = @([FocusdPower]::Devices() | Where-Object { $null -ne $_ })
    $lneeded = @($ldevice | Where-Object { $_.Connected -and $_.Percent -lt 0 -and $_.AppleModel -ge 0 })
    if ($lneeded.Count -gt 0 -and $null -eq $listenerReady) {
        try {
            Import-AppleAdverts
            $listenerReady = $true
        } catch {
            $listenerReady = $false
            [Console]::Error.WriteLine('AirPods broadcast reader unavailable: ' + $_.Exception.Message)
        }
    }

    $dict_heard = @{}
    if ($lneeded.Count -gt 0 -and $listenerReady) {
        foreach ($device in $lneeded) {
            $parts = [FocusdAppleAdverts]::Read($device.AppleModel)
            if ($null -eq $parts) { $parts = $heard[$device.Address] }
            if ($null -eq $parts) { continue }
            $dict_heard[$device.Address] = $parts
            $lpod = @($parts[0], $parts[1] | Where-Object { $_ -ge 0 } | Sort-Object)
            if ($lpod.Count -gt 0) { $device.Percent = $lpod[0] }
        }
        if ($clock.ElapsedMilliseconds - $listenedAt -ge $listenEveryMs) {
            [FocusdAppleAdverts]::Listen(5000)
            $listenedAt = $clock.ElapsedMilliseconds
        }
    }
    $heard = $dict_heard

    $lreading = @($ldevice | ForEach-Object {
        @{
            id = $_.Address
            name = if ($_.Name) { $_.Name } else { $_.Address }
            percent = if ($_.Percent -ge 0) { $_.Percent } else { $null }
            connected = $_.Connected
            parts = $heard[$_.Address]
        }
    })
    $snapshot = @{
        pc = if ($null -ne $pc) { @{ percent = $pc[0]; plugged = $pc[1] -eq 1; secondsLeft = $pc[2] } } else { $null }
        devices = $lreading
    }
    [Console]::WriteLine((ConvertTo-Json -InputObject $snapshot -Compress -Depth 5))
}
