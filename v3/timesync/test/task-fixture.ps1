$ErrorActionPreference = 'Stop'
$assets = Join-Path (Split-Path $PSScriptRoot) 'assets'
. (Join-Path $assets 'task-admin.ps1')
$taskXml = [IO.File]::ReadAllText((Join-Path $assets 'resync-task.xml'))
function Assert-Equal($Expected, $Actual) {
    if ($Expected -cne $Actual) { throw "Expected <$Expected>, got <$Actual>" }
}
function Assert-Error([string]$Message, [scriptblock]$Body) {
    try { & $Body } catch {
        if ($_.Exception.Message -notlike "*$Message*") { throw }
        return
    }
    throw "Expected error containing <$Message>"
}
function Import-Module { }
function Get-ScheduledTask([string]$TaskName, [string]$TaskPath, $ErrorAction) {
    Assert-Equal 'ResyncTimeOnNetwork' $TaskName
    if ($TaskPath -eq '\Fuyu\') { return $script:Current }
    Assert-Equal '\' $TaskPath
    return $script:Legacy
}
function Unregister-ScheduledTask {
    [CmdletBinding(SupportsShouldProcess)]param([Parameter(ValueFromPipeline)]$Task)
    process { $script:Trace.Add("remove:$($Task.TaskPath)") }
}
function New-Object([string]$ComObject) {
    Assert-Equal 'Schedule.Service' $ComObject
    return $script:Service
}
$Trace = [System.Collections.Generic.List[string]]::new()
$Legacy = [pscustomobject]@{ TaskPath = '\'; Description = "Clock $ownerSuffix" }
$Owned = [pscustomobject]@{ TaskPath = '\Fuyu\'; Description = "Clock $ownerSuffix" }
$Unowned = [pscustomobject]@{ TaskPath = '\Fuyu\'; Description = 'Other task' }
$Current = $null
$RegisterFails = $false
$MissingFolder = $true
$Folder = [pscustomobject]@{}
$Folder | Add-Member ScriptMethod RegisterTask {
    param($Name, $Xml, $Flag, $User, $Password, $Logon)
    Assert-Equal 'ResyncTimeOnNetwork' $Name
    Assert-Equal 'SYSTEM' $User
    Assert-Equal 5 $Logon
    [xml]$definition = $Xml
    Assert-Equal '\Fuyu\ResyncTimeOnNetwork' $definition.Task.RegistrationInfo.URI
    Assert-Equal 'S-1-5-18' $definition.Task.Principals.Principal.UserId
    Assert-Equal '%SystemRoot%\System32\net.exe' $definition.Task.Actions.Exec[0].Command
    Assert-Equal '%SystemRoot%\System32\w32tm.exe' $definition.Task.Actions.Exec[1].Command
    $script:Trace.Add("register:$Flag")
    if ($script:RegisterFails) { throw 'Fixture registration failed' }
}
$Root = [pscustomobject]@{}
$Root | Add-Member ScriptMethod CreateFolder {
    param($Name)
    Assert-Equal 'Fuyu' $Name
    $script:Trace.Add('mkdir')
    return $script:Folder
}
$Service = [pscustomobject]@{}
$Service | Add-Member ScriptMethod Connect { }
$Service | Add-Member ScriptMethod GetFolder {
    param($Path)
    if ($Path -eq '\') { return $script:Root }
    Assert-Equal '\Fuyu' $Path
    if ($script:MissingFolder) { throw [System.IO.FileNotFoundException]::new('Fixture folder does not exist') }
    return $script:Folder
}
Set-ResyncTask install $taskXml
Assert-Equal 'mkdir,register:2,remove:\' ($Trace -join ',')
$Trace.Clear()
$MissingFolder = $false
$RegisterFails = $true
Assert-Error 'Fixture registration failed' { Set-ResyncTask install $taskXml }
Assert-Equal 'register:2' ($Trace -join ',')
$Trace.Clear()
$Current = $Unowned
$RegisterFails = $false
Assert-Error 'already in use' { Set-ResyncTask install $taskXml }
Assert-Equal 0 $Trace.Count
$Current = $Owned
Set-ResyncTask install $taskXml
Assert-Equal 'register:4,remove:\' ($Trace -join ',')
$Trace.Clear()
$Current = $Unowned
Set-ResyncTask remove ''
Assert-Equal 'remove:\' ($Trace -join ',')
