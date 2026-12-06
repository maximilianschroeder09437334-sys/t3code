/**
 * The hidden launcher written next to each update's plan. The install logic lives outside the app
 * install dir (T3CODE_SAFE_UPDATE_WATCHDOG_SCRIPT, the t3-safe-update skill), so it survives the
 * install and can be fixed without rebuilding T3. Without it the launcher refuses: it reports a
 * failed status (never over existing evidence), removes its own task and touches nothing else.
 */
export const UPDATE_WATCHDOG_PS1 = String.raw`param(
  [Parameter(Mandatory)] [string] $PlanFile,
  [string] $WatchdogScript = ''
)
$ErrorActionPreference = 'Stop'

# While T3 is closed nobody sees the banner: one silent toast says when it is back. It runs on a
# background thread of this hidden launcher (no window, no extra process), starts when the watchdog
# writes updating.lock for this update, and reads the expected time from go.json. Tests set
# T3_UPDATE_NO_TOAST, or T3_UPDATE_TOAST_XML_FILE to get the toast XML written instead of shown.
function Start-UpdateToast([string]$PlanFile) {
  if ($env:T3_UPDATE_NO_TOAST -eq '1') { return $null }
  try {
    $script = {
      param([string]$PlanFile)
      try {
        $plan = [IO.File]::ReadAllText($PlanFile) | ConvertFrom-Json
        $lockFile = Join-Path (Split-Path -Parent (Split-Path -Parent $PlanFile)) 'updating.lock'
        $deadline = [DateTime]::UtcNow.AddHours(6)
        $found = $false
        while ([DateTime]::UtcNow -lt $deadline -and -not $found) {
          if (Test-Path -LiteralPath $lockFile) {
            try { $found = (([IO.File]::ReadAllText($lockFile) | ConvertFrom-Json).id -eq $plan.id) } catch {}
          }
          if (-not $found) { Start-Sleep -Milliseconds 500 }
        }
        if (-not $found) { return }
        $title = 'T3 is updating'
        try {
          $go = [IO.File]::ReadAllText([string]$plan.goFile) | ConvertFrom-Json
          if ($go.backAt) {
            # Windows PowerShell 5.1 turns ISO strings into local DateTime values on its own.
            $back = if ($go.backAt -is [DateTime]) { $go.backAt.ToLocalTime() } else { [DateTimeOffset]::Parse([string]$go.backAt, [Globalization.CultureInfo]::InvariantCulture).LocalDateTime }
            $title = 'T3 is updating, back ~' + $back.ToString('HH:mm')
          }
        } catch {}
        $xml = '<toast><visual><binding template="ToastGeneric"><text>' + $title + '</text><text>Don''t reopen it. It reopens by itself.</text></binding></visual><audio silent="true"/></toast>'
        if ($env:T3_UPDATE_TOAST_XML_FILE) {
          [IO.File]::WriteAllText($env:T3_UPDATE_TOAST_XML_FILE, $xml, (New-Object System.Text.UTF8Encoding $false))
          return
        }
        [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
        [void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
        $document = New-Object Windows.Data.Xml.Dom.XmlDocument
        $document.LoadXml($xml)
        # Windows PowerShell's own app id is always registered, so the toast is never dropped.
        $appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
        [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show((New-Object Windows.UI.Notifications.ToastNotification $document))
        Start-Sleep -Seconds 2
      } catch {}
    }
    $shell = [powershell]::Create()
    [void]$shell.AddScript($script.ToString()).AddArgument($PlanFile)
    [void]$shell.BeginInvoke()
    return $shell
  } catch { return $null }
}

if ($WatchdogScript -ne '' -and (Test-Path -LiteralPath $WatchdogScript -PathType Leaf)) {
  # The watchdog relaunches T3 itself (install, rollback). That launch inherits this, so T3 knows
  # it is not a person double-clicking during the update.
  $env:T3_UPDATE_WATCHDOG_RELAUNCH = '1'
  $toast = Start-UpdateToast $PlanFile
  & $WatchdogScript -PlanFile $PlanFile
  $code = $LASTEXITCODE
  if ($toast) { try { $toast.Stop() } catch {} }
  exit $code
}
$reason = if ($WatchdogScript -eq '') { 'no watchdog script is configured' } else { "the watchdog script $WatchdogScript is missing" }
try {
  $plan = [IO.File]::ReadAllText($PlanFile) | ConvertFrom-Json
  if (-not (Test-Path -LiteralPath $plan.statusFile)) {
    $status = [ordered]@{
      id = [string]$plan.id; phase = 'done'; outcome = 'failed'; targetVersion = [string]$plan.targetVersion
      message = "Update watchdog refused: $reason. Nothing was touched."; updatedAt = [DateTime]::UtcNow.ToString('o')
    }
    [IO.File]::WriteAllText([string]$plan.statusFile, ($status | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding $false))
  }
  Unregister-ScheduledTask -TaskName ('T3CodeSafeUpdate-' + $plan.id) -Confirm:$false -ErrorAction SilentlyContinue
} catch {}
[Console]::Error.WriteLine("T3 watchdog refused: $reason")
exit 1
`;
