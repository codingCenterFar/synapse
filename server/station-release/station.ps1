# Windows PowerShell 5.1. This file is passive until an administrator explicitly
# runs Install. A system startup trigger uses LOCAL SERVICE, never SYSTEM.
[CmdletBinding()]
param(
    [Parameter(Position=0)]
    [ValidateSet('Install','Check','Start','Stop','Restart','Status','Uninstall')]
    [string] $Action = 'Status',
    [string] $Config
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$TaskName = 'SynapseStudio-Station'
$TaskPath = '\'
$ServiceSid = 'S-1-5-19'
$Root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$Node = Join-Path $Root 'bin\node.exe'
$Launcher = Join-Path $Root 'server\station-release\station-start.mjs'
$Signature = 'Synapse Studio offline station, local service, version 1'

function Assert-SynapsePrivateItem {
    param([string] $ItemPath, [bool] $Directory, [bool] $Writable)
    if ($ItemPath -notmatch '^[A-Za-z]:[\\/]') { throw 'Local absolute path required.' }
    $Item = Get-Item -LiteralPath $ItemPath -Force
    if (($Item -is [System.IO.DirectoryInfo]) -ne $Directory) { throw 'Wrong storage type.' }
    $Current = $Item
    while ($null -ne $Current) {
        if ($Current.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { throw 'Links are not permitted.' }
        if ($Current -is [System.IO.DirectoryInfo]) { $Current = $Current.Parent } else { $Current = $Current.Directory }
    }
    $Acl = Get-Acl -LiteralPath $Item.FullName
    $Rules = $Acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
    $Rights = [System.Security.AccessControl.FileSystemRights]
    $Readable = $false
    $CanWrite = $false
    foreach ($Rule in $Rules) {
        if ($Rule.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) { continue }
        $Sid = $Rule.IdentityReference.Value
        if ($Sid -notin @('S-1-5-18','S-1-5-32-544',$ServiceSid)) { throw 'Unexpected access grant.' }
        if ($Sid -ne $ServiceSid) { continue }
        if ($Rule.PropagationFlags -band [System.Security.AccessControl.PropagationFlags]::InheritOnly) { continue }
        if ($Rule.FileSystemRights -band $Rights::ReadData) { $Readable = $true }
        if ($Rule.FileSystemRights -band $Rights::WriteData) { $CanWrite = $true }
        $Forbidden = $Rights::ChangePermissions -bor $Rights::TakeOwnership
        if (-not $Writable) {
            $Forbidden = $Forbidden -bor $Rights::Write -bor $Rights::Delete -bor $Rights::DeleteSubdirectoriesAndFiles
        }
        if ($Rule.FileSystemRights -band $Forbidden) { throw 'Excessive service access.' }
    }
    if (-not $Readable -or ($Writable -and -not $CanWrite)) { throw 'Missing service access.' }
}

function Test-SynapseMaterial {
    param([string] $ConfigPath)
    if (-not $ConfigPath) { throw 'Configuration is required.' }
    foreach ($Required in @($Node,$Launcher,(Join-Path $Root 'server\station-kernel.mjs'),
        (Join-Path $Root 'server\station-notify.mjs'),(Join-Path $Root 'server\intranet.mjs'),
        (Join-Path $Root 'server\verify-pack.mjs'),(Join-Path $Root 'SHA256SUMS'))) {
        if (-not (Test-Path -LiteralPath $Required -PathType Leaf)) { throw 'Incomplete package.' }
    }
    Assert-SynapsePrivateItem -ItemPath $ConfigPath -Directory $false -Writable $false
    $Item = Get-Item -LiteralPath $ConfigPath -Force
    if ($Item.Length -gt 131072) { throw 'Configuration too large.' }
    Assert-SynapsePrivateItem -ItemPath $Item.DirectoryName -Directory $true -Writable $false
    $Values = ConvertFrom-Json -InputObject ([System.IO.File]::ReadAllText($Item.FullName))
    if ($Values.SYNAPSE_STATION_TOKEN -isnot [string] -or
        $Values.SYNAPSE_STATION_TOKEN -cnotmatch '\A[!-~]{32,256}\z') { throw 'Invalid token.' }
    $Data = $Values.SYNAPSE_STATION_DIR
    if ($Data -isnot [string]) { throw 'Missing state directory.' }
    Assert-SynapsePrivateItem -ItemPath $Data -Directory $true -Writable $true
    $DataPath = (Get-Item -LiteralPath $Data -Force).FullName.TrimEnd('\') + '\'
    $AppPath = $Root.TrimEnd('\') + '\'
    $IgnoreCase = [System.StringComparison]::OrdinalIgnoreCase
    if ($DataPath.StartsWith($AppPath,$IgnoreCase) -or $AppPath.StartsWith($DataPath,$IgnoreCase) -or
        $Item.FullName.StartsWith($AppPath,$IgnoreCase) -or $Item.FullName.StartsWith($DataPath,$IgnoreCase)) {
        throw 'Directories must be separate.'
    }
    if ($Values.PSObject.Properties['SYNAPSE_STATION_MODELS_FILE']) {
        $Models = $Values.SYNAPSE_STATION_MODELS_FILE
        Assert-SynapsePrivateItem -ItemPath $Models -Directory $false -Writable $false
        $Info = Get-Item -LiteralPath $Models -Force
        Assert-SynapsePrivateItem -ItemPath $Info.DirectoryName -Directory $true -Writable $false
    }
}

function Get-SynapseScheduledTask {
    $Existing = Get-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath -ErrorAction SilentlyContinue
    if ($null -eq $Existing) { return $null }
    $Actions = @($Existing.Actions)
    if ($Existing.Description -ne $Signature -or $Actions.Count -ne 1 -or
        $Actions[0].Execute -ne $Node -or $Actions[0].WorkingDirectory -ne $Root -or
        -not $Actions[0].Arguments.StartsWith(('"' + $Launcher + '" "'),[System.StringComparison]::OrdinalIgnoreCase)) {
        throw 'Task belongs to a different installation.'
    }
    return $Existing
}

try {
    if ($Action -eq 'Check') {
        Test-SynapseMaterial -ConfigPath $Config
        Write-Output 'Package layout and private file permissions checked.'
        exit 0
    }
    $Account = [System.Security.Principal.WindowsPrincipal]::new([System.Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $Account.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Open Windows PowerShell as Administrator.'
    }
    $CurrentTask = Get-SynapseScheduledTask
    if ($Action -eq 'Install') {
        if ($null -ne $CurrentTask) { throw 'Existing installation. No overwrite.' }
        Test-SynapseMaterial -ConfigPath $Config
        $ConfigPath = (Get-Item -LiteralPath $Config -Force).FullName
        $ArgsForNode = '"' + $Launcher + '" "' + $ConfigPath + '"'
        $Launch = New-ScheduledTaskAction -Execute $Node -Argument $ArgsForNode -WorkingDirectory $Root
        $Boot = New-ScheduledTaskTrigger -AtStartup
        $Sid = [System.Security.Principal.SecurityIdentifier]::new($ServiceSid)
        $LocalService = $Sid.Translate([System.Security.Principal.NTAccount]).Value
        $User = New-ScheduledTaskPrincipal -UserId $LocalService -LogonType ServiceAccount -RunLevel Limited
        $Settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 30 -RestartInterval (New-TimeSpan -Minutes 1)
        Register-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -Description $Signature -Action $Launch -Trigger $Boot -Settings $Settings -Principal $User | Out-Null
        Write-Output 'Task registered. Use Start to run now. It will also run at system startup.'
        exit 0
    }
    if ($null -eq $CurrentTask) {
        if ($Action -eq 'Status') { Write-Output 'Not installed.'; exit 0 }
        throw 'No task for this installation.'
    }
    if ($Action -eq 'Uninstall') {
        if ($CurrentTask.State -in @('Running','Queued')) { throw 'Stop the task first.' }
        Unregister-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath -Confirm:$false
        Write-Output 'Scheduled task removed. Files and data have been retained.'
        exit 0
    }
    if ($Action -in @('Stop','Restart')) {
        Disable-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath | Out-Null
        if ($CurrentTask.State -in @('Running','Queued')) {
            Stop-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath
        }
        $Deadline = [DateTime]::UtcNow.AddSeconds(30)
        do {
            Start-Sleep -Milliseconds 500
            $CurrentTask = Get-SynapseScheduledTask
            if ([DateTime]::UtcNow -gt $Deadline) { throw 'Stop timed out.' }
        } while ($CurrentTask.State -in @('Running','Queued'))
    }
    if ($Action -in @('Start','Restart')) {
        Enable-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath | Out-Null
        Start-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath
        Write-Output 'Start requested. Verify the workbench after package checks finish.'
    }
    $Info = Get-ScheduledTaskInfo -TaskPath $TaskPath -TaskName $TaskName
    $Summary = Get-SynapseScheduledTask
    Write-Output ('Task state: ' + $Summary.State + ' / Last task result: ' + $Info.LastTaskResult)
} catch {
    # Do not echo JSON parser errors, command lines or environment variables.
    [Console]::Error.WriteLine('Station operation failed. Check privileges, package path, task ownership, external JSON and restricted ACLs. Stop before uninstalling.')
    exit 1
}
