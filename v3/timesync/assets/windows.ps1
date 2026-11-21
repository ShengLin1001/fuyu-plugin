param([Parameter(Mandatory = $true)][ValidateSet('status','sync','zone','install','remove')][string]$Action)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
. "$PSScriptRoot\task-admin.ps1"
function Get-Status {
    $current = Get-ResyncTask $folderPath
    $old = Get-ResyncTask '\'
    $selected = if (Test-OwnTask $current) { 'installed' } elseif (Test-OwnTask $old) { 'legacy' } elseif ($current) { 'conflict' } else { 'missing' }
    $param = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\W32Time\Parameters' -ErrorAction SilentlyContinue
    $server = (([string]$param.NtpServer).Trim() -split '\s+')[0] -replace ',.*$', ''
    $service = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\tzautoupdate' -Name Start -ErrorAction SilentlyContinue
    [TimeZoneInfo]::ClearCachedData()
    @{ task = $selected; zone = [TimeZoneInfo]::Local.Id; automatic = ($null -ne $service -and $service.Start -ne 4); server = $(if ($server) { $server } else { 'time.windows.com' }) }
}
function Invoke-TaskAdmin([string]$Operation) {
    $powershell = Join-Path $PSHOME 'powershell.exe'
    $code = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'task-admin.ps1'))
    $xml = if ($Operation -eq 'install') { [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'resync-task.xml')).Replace("'", "''") } else { '' }
    $bytes = [Text.Encoding]::Unicode.GetBytes("$code`nSet-ResyncTask '$Operation' '$xml'")
    $encoded = [Convert]::ToBase64String($bytes)
    $process = Start-Process -FilePath $powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand',$encoded)
    if ($process.ExitCode -ne 0) { throw 'Task operation failed' }
}
$result = switch ($Action) {
    'status' { Get-Status }
    'sync' {
        $task = Get-ResyncTask $folderPath
        if (-not (Test-OwnTask $task)) { $task = Get-ResyncTask '\' }
        if (-not (Test-OwnTask $task)) { throw 'No owned task' }
        Start-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath
        @{ ok = $true }
    }
    'zone' {
        $want = [Console]::ReadLine()
        $status = Get-Status
        if (-not $status.automatic -and $want -and $want -ne $status.zone) { Set-TimeZone -Id $want }
        Get-Status
    }
    'install' { Invoke-TaskAdmin 'install'; Get-Status }
    'remove' { Invoke-TaskAdmin 'remove'; Get-Status }
}
$result | ConvertTo-Json -Compress
