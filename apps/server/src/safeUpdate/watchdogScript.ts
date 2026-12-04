export const UPDATE_WATCHDOG_PS1 = String.raw`<#
.SYNOPSIS
  Unsupported native update boundary. Retains exclusion and evidence for adjudication.
  No installer, restore, process stop, restart, or task cleanup is admitted.
#>
param(
  [Parameter(Mandatory)] [string] $PlanFile
)
$ErrorActionPreference = 'Stop'
$refusal = 'native-adapter-unsupported'
try {
  # Do not parse untrusted plan paths or overwrite existing lock/status evidence.
  throw "T3 watchdog refused: $refusal; native-verification-adapter-unsupported. Existing exclusion and evidence retained."
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
} finally {
  # Exclusion, plan, task, backup and status are deliberately retained on all failures.
}
`;
