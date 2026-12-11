param([Parameter(Mandatory=$true)][string]$Worktree,
      [Parameter(Mandatory=$true)][string]$ExpectedHead,
      [Parameter(Mandatory=$true)][string]$Version,
      [Parameter(Mandatory=$true)][string]$Branch,
      [Parameter(Mandatory=$true)][string]$Stage,
      # Feature markers separated by '|', e.g. 'Survey waiting|Choose time'.
      [Parameter(Mandatory=$true)][string]$FeatureMarkers,
      [string]$NodeDir=$env:T3_BUILD_NODE_DIR)
# Foreground worker (sees a subst drive). Usage: powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden
#   -ExecutionPolicy Bypass -File run-worker.ps1 -Worktree Y:\t3-build -ExpectedHead <sha> -Version <v> -Branch <b> -Stage <dir> -FeatureMarkers 'a|b'
$ErrorActionPreference='Stop'
$markers=@($FeatureMarkers -split '\|'|Where-Object{$_})
& (Join-Path $PSScriptRoot 'build-desktop.ps1') -Worker -Worktree $Worktree -Preset takeover -ExpectedHead $ExpectedHead -Version $Version -Branch $Branch -Stage $Stage -NodeDir $NodeDir -FeatureMarker $markers
exit $LASTEXITCODE
