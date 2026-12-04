<#
.SYNOPSIS
  Sends IPA/APK build artifacts to a device on the tailnet with Tailscale Taildrop.

.EXAMPLE
  ./send-mobile-build.ps1 -Device maxi-iphone -Path dist/T3.ipa
  ./send-mobile-build.ps1 -Device pixel-8 -Path apps/mobile/build -WhatIf
#>
[CmdletBinding(SupportsShouldProcess)]
param(
  [Parameter(Mandatory)] [string] $Device,
  [Parameter(Mandatory)] [string[]] $Path
)
$ErrorActionPreference = 'Stop'

$tailscale = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
if (-not $tailscale) {
  $fallback = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
  if (Test-Path $fallback) { $tailscale = $fallback } else { throw 'tailscale CLI not found.' }
}

$artifacts = foreach ($p in $Path) {
  $item = Get-Item -LiteralPath $p
  if ($item.PSIsContainer) {
    Get-ChildItem -LiteralPath $item.FullName -Recurse -File -Include *.ipa, *.apk, *.aab
  } elseif ($item.Extension -in '.ipa', '.apk', '.aab') {
    $item
  } else {
    throw "Not an IPA/APK/AAB artifact: $($item.FullName)"
  }
}
if (-not $artifacts) { throw 'No IPA/APK/AAB artifacts found.' }

$targets = & $tailscale file cp --targets 2>$null
if ($LASTEXITCODE -eq 0 -and $targets -and -not ($targets | Select-String -SimpleMatch $Device -Quiet)) {
  throw "Device '$Device' is not a Taildrop target. Available:`n$($targets -join "`n")"
}

foreach ($artifact in $artifacts) {
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $artifact.FullName).Hash.ToLowerInvariant()
  if ($PSCmdlet.ShouldProcess("$Device", "Taildrop $($artifact.Name) ($hash)")) {
    & $tailscale file cp $artifact.FullName "${Device}:"
    if ($LASTEXITCODE -ne 0) { throw "tailscale file cp failed for $($artifact.Name)" }
    Write-Output "sent $($artifact.Name) sha256=$hash -> $Device"
  }
}
