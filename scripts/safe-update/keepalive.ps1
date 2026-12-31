<#
.SYNOPSIS
  Keeps the T3 Code desktop app running: starts it at logon and relaunches it after a crash.
  Idempotent. Re-running -Install replaces the task; -Uninstall removes it.

.EXAMPLE
  ./keepalive.ps1 -Install
  ./keepalive.ps1 -Uninstall
  ./keepalive.ps1 -Status

  To leave T3 closed on purpose, create <T3 home>\runtime\safe-update\keepalive.paused.
  While t3_safe_update is installing (even across sleep) it never relaunches,
  nor while rollback-failed.json exists (a failed update rollback; remove it after recovering).
#>
[CmdletBinding(DefaultParameterSetName = 'Status')]
param(
  [Parameter(ParameterSetName = 'Install')] [switch] $Install,
  [Parameter(ParameterSetName = 'Uninstall')] [switch] $Uninstall,
  [Parameter(ParameterSetName = 'Status')] [switch] $Status,
  [Parameter(ParameterSetName = 'Run')] [switch] $Run,
  [string] $InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\t3code'),
  [string] $T3Home = $(if ($env:T3CODE_HOME) { $env:T3CODE_HOME } else { Join-Path $HOME '.t3' }),
  [int] $IntervalSeconds = 30
)
$ErrorActionPreference = 'Stop'
$taskName = 'T3 Code Keepalive'
$stateDir = Join-Path $T3Home 'runtime\safe-update'

function Get-T3Exe {
  Get-ChildItem -LiteralPath $InstallDir -Filter 'T3 Code*.exe' |
    Where-Object { $_.Name -notlike 'Uninstall*' } | Select-Object -First 1
}

function Test-T3Running([string] $exePath) {
  [bool](Get-CimInstance Win32_Process -Filter "Name = '$([IO.Path]::GetFileName($exePath).Replace("'", "''"))'" |
      Where-Object { $_.ExecutablePath -eq $exePath })
}

function Get-UpdateLock {
  try { Get-Item -LiteralPath (Join-Path $stateDir 'updating.lock') -ErrorAction Stop }
  catch [System.Management.Automation.ItemNotFoundException] { return $null }
}

function Get-UpdateDirectory($lock) {
  $raw = [IO.File]::ReadAllText($lock.FullName)
  if ($raw -notmatch '^\s*\{') { throw 'Invalid update lock' }
  $id = ($raw | ConvertFrom-Json).id
  if ($id -isnot [string] -or $id -cnotmatch '\A[a-zA-Z0-9_-]+\z') { throw 'Invalid update ID' }
  Join-Path $stateDir $id
}

function Get-WatchdogState([string] $dir) {
  # Never create the marker. Only a successful open proves the watchdog released it.
  try {
    $file = [IO.File]::Open((Join-Path $dir 'watchdog.live'), 'Open', 'ReadWrite', 'ReadWrite')
    $file.Dispose()
    return 'released'
  } catch [IO.FileNotFoundException] { return 'missing' }
  catch { return 'unknown' }
}

function Test-RecoveryHold {
  # Only a missing file ends the hold. Access errors go to Test-Held's outer catch.
  try {
    [void][IO.File]::GetAttributes((Join-Path $stateDir 'rollback-failed.json'))
    return $true
  } catch [IO.FileNotFoundException] { return $false }
  catch [IO.DirectoryNotFoundException] { return $false }
}

function Test-Held {
  try {
    if (Test-Path -LiteralPath (Join-Path $stateDir 'keepalive.paused')) { return $true }
    $lock = Get-UpdateLock
    if (-not $lock) { return (Test-RecoveryHold) }
    $dir = Get-UpdateDirectory $lock
    $owner = Get-WatchdogState $dir
    if ($owner -eq 'released' -and $lock.LastWriteTimeUtc -lt [DateTime]::UtcNow.AddHours(-1)) {
      return (Test-RecoveryHold)
    }
    $raw = [IO.File]::ReadAllText((Join-Path $dir 'status.json'))
    if ($raw -notmatch '^\s*\{') { return $true }
    $status = $raw | ConvertFrom-Json
    # A successful result is published before cleanup releases the live handle.
    $finished = $status.id -is [string] -and $status.id -ceq (Split-Path -Leaf $dir) -and
      $status.phase -is [string] -and $status.phase -ceq 'done' -and
      $status.outcome -is [string] -and ($status.outcome -cin @('installed', 'rolled_back') -or
        ($owner -ne 'unknown' -and $status.outcome -ceq 'failed'))
    return (-not $finished -or (Test-RecoveryHold))
  } catch { return $true }
}

switch ($PSCmdlet.ParameterSetName) {
  'Install' {
    $self = $PSCommandPath
    $arg = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$self`" -Run -InstallDir `"$InstallDir`" -T3Home `"$T3Home`" -IntervalSeconds $IntervalSeconds"
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    # One loop process; the restart policy brings the loop itself back if it dies.
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
      -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
      -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName $taskName
    Write-Output "Installed '$taskName' for $InstallDir."
  }
  'Uninstall' {
    if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
      Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
      Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
      Write-Output "Removed '$taskName'."
    } else {
      Write-Output "'$taskName' is not installed."
    }
  }
  'Status' {
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    $exe = Get-T3Exe
    [pscustomobject]@{
      Task = if ($task) { $task.State } else { 'not installed' }
      Exe = if ($exe) { $exe.FullName } else { 'missing' }
      Running = if ($exe) { Test-T3Running $exe.FullName } else { $false }
      Held = Test-Held
    }
  }
  'Run' {
    $mutex = [Threading.Mutex]::new($false, 'Local\T3CodeKeepalive')
    if (-not $mutex.WaitOne(0)) { return }
    try {
      while ($true) {
        $exe = Get-T3Exe
        if ($exe -and -not (Test-Held) -and -not (Test-T3Running $exe.FullName)) {
          Start-Process -FilePath $exe.FullName -WorkingDirectory $InstallDir
        }
        Start-Sleep -Seconds $IntervalSeconds
      }
    } finally {
      $mutex.ReleaseMutex()
      $mutex.Dispose()
    }
  }
}
