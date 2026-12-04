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
if ($WatchdogScript -ne '' -and (Test-Path -LiteralPath $WatchdogScript -PathType Leaf)) {
  & $WatchdogScript -PlanFile $PlanFile
  exit $LASTEXITCODE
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
