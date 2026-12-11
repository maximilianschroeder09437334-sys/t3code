param([Parameter(Mandatory=$true)][string]$Worktree,
      [Parameter(Mandatory=$true)][string]$ExpectedHead,
      [Parameter(Mandatory=$true)][string]$Version,
      [Parameter(Mandatory=$true)][string]$Branch,
      [Parameter(Mandatory=$true)][string]$Stage,
      # Feature markers separated by '|', e.g. 'Survey waiting|Choose time'.
      [Parameter(Mandatory=$true)][string]$FeatureMarkers,
      [string]$NodeDir=$env:T3_BUILD_NODE_DIR)
# Detached (WMI) launch; same arguments as run-worker.ps1. The detached copy does not see a subst drive: prefer run-worker.ps1.
$ErrorActionPreference='Stop'
$markers=@($FeatureMarkers -split '\|'|Where-Object{$_})
& (Join-Path $PSScriptRoot 'build-desktop.ps1') -Worktree $Worktree -Preset takeover -ExpectedHead $ExpectedHead -Version $Version -Branch $Branch -Stage $Stage -NodeDir $NodeDir -FeatureMarker $markers
