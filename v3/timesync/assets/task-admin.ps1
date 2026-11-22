$ErrorActionPreference = 'Stop'
$taskName = 'ResyncTimeOnNetwork'
$folderPath = '\Fuyu\'
$ownerSuffix = '(installed by the Fuyu plugin io.github.shenglin1001.timesync).'
function Get-ResyncTask([string]$Path) {
    Get-ScheduledTask -TaskName $taskName -TaskPath $Path -ErrorAction SilentlyContinue
}
function Test-OwnTask($Task) {
    $null -ne $Task -and ([string]$Task.Description).EndsWith($ownerSuffix, [StringComparison]::Ordinal)
}
function Set-ResyncTask([string]$Action, [string]$Xml) {
    Import-Module (Join-Path $PSHOME 'Modules\ScheduledTasks\ScheduledTasks.psd1') -ErrorAction Stop
    $current = Get-ResyncTask $folderPath
    $old = Get-ResyncTask '\'
    if ($Action -eq 'install') {
        if ($current -and -not (Test-OwnTask $current)) { throw 'Task name is already in use' }
        $service = New-Object -ComObject Schedule.Service
        $service.Connect()
        $root = $service.GetFolder('\')
        $folder = try { $service.GetFolder('\Fuyu') } catch {
            $reason = $_.Exception.GetBaseException()
            if ($reason.HResult -ne -2147024894 -and $reason.HResult -ne -2147024893) { throw }
            $root.CreateFolder('Fuyu', 'D:P(A;;FA;;;BA)(A;;FA;;;SY)(A;;GRGX;;;AU)')
        }
        $flag = if ($current) { 4 } else { 2 }
        $null = $folder.RegisterTask($taskName, $Xml, $flag, 'SYSTEM', $null, 5, $null)
        if (Test-OwnTask $old) { $old | Unregister-ScheduledTask -Confirm:$false }
    } elseif ($Action -eq 'remove') {
        foreach ($task in @($current, $old)) {
            if (Test-OwnTask $task) { $task | Unregister-ScheduledTask -Confirm:$false }
        }
    } else { throw 'Unknown task operation' }
}
