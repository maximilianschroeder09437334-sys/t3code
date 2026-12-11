# Detached, resumable Windows desktop installer builder for the fork. This script never installs. See ../README.md.
# Usage: build-desktop.ps1 -Worktree <short subst path, e.g. Y:\t3-build> -Preset takeover -ExpectedHead <40-char sha>
#          -Version <e.g. 0.1.14-nightly.20261207.40> -Branch <published branch holding the sha> -Stage <output folder>
#          -FeatureMarker <string>[,...] [-NodeDir <node.exe folder, default $env:T3_BUILD_NODE_DIR>] [-Owner <name>]
#          [-RequiredAncestor <sha>[,...]] [-Worker]
# Without -Worker it relaunches itself hidden via WMI (that copy does not see a subst drive; run -Worker in the foreground then).
# Status, logs, installer and verification land in -Stage (desktop-build-status.json); re-run with the same inputs to resume.
# pnpm_config_store_dir points at the populated home store (%LOCALAPPDATA%\pnpm\store): with a subst drive pnpm 12.14.0
# picked an empty Y:\.pnpm-store and then failed every tarball download with os error 10013.
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Worktree,
      [Parameter(Mandatory=$true)][ValidateSet('takeover')][string]$Preset,
      [Parameter(Mandatory=$true)][ValidatePattern('^[0-9a-fA-F]{40}$')][string]$ExpectedHead,
      [Parameter(Mandatory=$true)][string]$Version,
      [Parameter(Mandatory=$true)][string]$Branch,
      [Parameter(Mandatory=$true)][string]$Stage,
      [Parameter(Mandatory=$true)][string[]]$FeatureMarker,[string[]]$UsageFeatureMarker,
      [string]$NodeDir=$env:T3_BUILD_NODE_DIR,
      [string]$Owner='T3 next features desktop',
      # Fork history every build must contain: .16 base through .39 (99f359eb0b) and upstream 026cb37ba9.
      [string[]]$RequiredAncestor=@('7ad1d18c8630538abc80bc768716faee0710ec14', 'b3357dc9f8', 'e3cd9fdd7612bb92e2f5ceaf508155038ca23cde', '10b1eac371995978bf0dc2e410fb50bfc0eb14f1', '8778bf815ca4d2769696a03c7ae769329b8f79da', '4bbbd76227a32230005700b86d85db281d4b9b44', 'be284c54a7880385e4ebaeeacfe2b0c46e9f2f07', '9c3909a9a503bd5fff5e9e1c48d593235630ac84', '09c31e153a643cd5a05d053286226f5a99ee65c4', '188a8db5ab473983e7ff9015050b02d13c798d4f', 'cc15112571e876356a2fbc704d3e416bfa1f5011', 'bb9565a095b5d37876937e1327cd75a4caa63c9a', '2fd790fe148685ed6d95b6ee2ceffbca383cc30f', '33e53394d527a9b3daf181687e0cd1d0ceb699a8', '154ec492d68da7fe81df73c85d90e99c0b9d9f70', '0152ba8f491ecbdcb3aca421592048551f0b87ea', 'd9a98c73b2f9d2636fb3eb3a243397d652902303', 'fef22974a8398c07691f3020e7428baab0238504', '3c28b13e8f7bf1b8e5a56ccc3a4ae13e935a7b51', '2ebb081129a691a6afe4f3e1013249eb5c03960a', 'e8a150d0d634553113093b92633a7759cf26cd77', '99f359eb0bad921560f0d2a67789b3b5b3591d31', '026cb37ba9'),
      [switch]$Worker)
$ErrorActionPreference='Stop'
if([string]::IsNullOrWhiteSpace($NodeDir)){throw 'Pass -NodeDir (folder holding node.exe) or set T3_BUILD_NODE_DIR'}
$UsageMarkers=@();if($UsageFeatureMarker){$UsageMarkers=@($UsageFeatureMarker)}
# Absolute paths before the hidden relaunch (it starts in the worktree).
$Stage=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Stage);$NodeDir=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($NodeDir)
# makensis cannot open nsis includes past 260 characters, so the source must sit behind a short subst path.
$Worktree=[IO.Path]::GetFullPath($Worktree);if($Worktree.Length -gt 40){throw 'Source must be a checkout behind a short subst path such as Y:\t3-build (makensis cannot open nsis includes past 260 characters)'}
if(-not (Test-Path -LiteralPath $Worktree -PathType Container)){throw 'Reviewed release worktree does not exist'}
if(-not $FeatureMarker -or @($FeatureMarker|Where-Object{[string]::IsNullOrWhiteSpace($_) -or $_.Length -lt 8}).Count){throw 'Supply each reviewed feature marker; there are no marker defaults.'}
if($UsageMarkers.Count){throw 'Preset takeover takes no -UsageFeatureMarker'}
if(@($UsageMarkers|Where-Object{$FeatureMarker -contains $_}).Count){throw 'A marker cannot be in both -FeatureMarker and -UsageFeatureMarker'}
if(-not $Worker){
  $markerLiteral=($FeatureMarker|ForEach-Object{"'"+$_.Replace("'","''")+"'"}) -join ','
  $usageArgument='';if($UsageMarkers.Count){$usageArgument=' -UsageFeatureMarker @('+(($UsageMarkers|ForEach-Object{"'"+$_.Replace("'","''")+"'"}) -join ',')+')'}
  $q={param($s)"'"+([string]$s).Replace("'","''")+"'"}
  $ancestorLiteral=($RequiredAncestor|ForEach-Object{& $q $_}) -join ','
  $launch="& '"+$PSCommandPath.Replace("'","''")+"' -Worker -Worktree '"+$Worktree.Replace("'","''")+"' -Preset '"+$Preset+"' -ExpectedHead '"+$ExpectedHead+"' -Version "+(& $q $Version)+" -Branch "+(& $q $Branch)+" -Stage "+(& $q $Stage)+" -NodeDir "+(& $q $NodeDir)+" -Owner "+(& $q $Owner)+" -RequiredAncestor @("+$ancestorLiteral+") -FeatureMarker @("+$markerLiteral+")"+$usageArgument
  $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($launch));$cmd='"'+(Join-Path $PSHOME 'powershell.exe')+'" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand '+$encoded
  $startup=New-CimInstance Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}
  $r=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$cmd;CurrentDirectory=$Worktree;ProcessStartupInformation=$startup}
  if($r.ReturnValue -ne 0){throw "Hidden worker launch failed: $($r.ReturnValue)"};"Detached worker PID $($r.ProcessId)";exit
}
$workerProcess=Get-Process -Id $PID
$currentAffinity=[UInt64]$workerProcess.ProcessorAffinity.ToInt64()
$workerAffinity=[UInt64]0
$workerAffinityCount=0
for($affinityBit=0;$affinityBit -lt 32 -and $workerAffinityCount -lt 4;$affinityBit++){
  $bitMask=[UInt64][Math]::Pow(2,$affinityBit)
  if(($currentAffinity -band $bitMask) -ne 0){$workerAffinity=$workerAffinity -bor $bitMask;$workerAffinityCount++}
}
if($workerAffinityCount -eq 0){throw 'No processor affinity available for the detached worker'}
$workerProcess.ProcessorAffinity=[IntPtr]([Int64]$workerAffinity)
# Pipeline jobs have priority: children inherit below-normal priority and the four-CPU affinity.
$workerProcess.PriorityClass=[Diagnostics.ProcessPriorityClass]::BelowNormal
$workerProcess.Refresh()
if([UInt64]$workerProcess.ProcessorAffinity.ToInt64() -ne $workerAffinity){throw 'Could not enforce the four-CPU worker limit'}
if($workerProcess.PriorityClass -ne [Diagnostics.ProcessPriorityClass]::BelowNormal){throw 'Could not enforce below-normal worker priority'}
if(-not(Test-Path -LiteralPath $Stage)){New-Item -ItemType Directory -Path $Stage|Out-Null}
$stage=[IO.Path]::GetFullPath($Stage);$scriptDir=[IO.Path]::GetFullPath($PSScriptRoot);$statusPath=Join-Path $stage 'desktop-build-status.json'
# .32: the worktree has its own pnpm install (in-tree workspace symlinks); no borrowed node_modules, so no relink manifest.
$relinkManifestSha256='own-pnpm-install-no-relink'
$inputReceipt=[ordered]@{schema=1;owner=$Owner;version=$Version;preset=$Preset;branch=$Branch;expectedHead=$ExpectedHead.ToLowerInvariant();worktree=$Worktree;featureMarkers=@($FeatureMarker);usageFeatureMarkers=$UsageMarkers;skipServerCompileCache=$true;cpuLimit=4;priority='BelowNormal';gpu='none';nodeModulesRelinkManifestSha256=$relinkManifestSha256}|ConvertTo-Json -Compress
function Get-TextSha256([string]$Text){$sha=[Security.Cryptography.SHA256]::Create();try{([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Text)))).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose()}}
$inputReceiptSha256=Get-TextSha256 $inputReceipt
$lockPath=Join-Path $stage 'desktop-build.lock';$lock=$null
try{$lock=[IO.File]::Open($lockPath,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None);$lock.SetLength(0);$writer=New-Object IO.StreamWriter($lock,[Text.Encoding]::UTF8,1024,$true);$writer.WriteLine($PID);$writer.Flush()}catch{throw 'Another desktop worker owns this staging lock; resume only after it exits'}
$status=[ordered]@{state='running';pid=$PID;owner=$Owner;inputReceipt=$inputReceipt;inputReceiptSha256=$inputReceiptSha256;version=$Version;preset=$Preset;branch=$Branch;expectedHead=$ExpectedHead;worktree=$Worktree;featureMarkers=@($FeatureMarker);usageFeatureMarkers=$UsageMarkers;started=(Get-Date).ToString('o');steps=[ordered]@{}}
if(Test-Path -LiteralPath $statusPath){$old=Get-Content -LiteralPath $statusPath -Raw|ConvertFrom-Json;if($old.inputReceiptSha256 -ne $inputReceiptSha256){throw 'Existing staging status belongs to a different or legacy input receipt; preserve it and reconcile before starting another build'};foreach($p in $old.steps.PSObject.Properties){if($p.Value.state -eq 'done'){$expectedStepReceipt=Get-TextSha256 "$inputReceiptSha256`n$($p.Name)`n$($p.Value.result)";if($p.Value.inputReceiptSha256 -ne $inputReceiptSha256 -or $p.Value.receiptSha256 -ne $expectedStepReceipt){throw "Existing step $($p.Name) has an invalid deterministic resume receipt; preserve and reconcile"};$status.steps[$p.Name]=$p.Value}}}
# .23 lesson: a reader holding the status file broke the final write. Retry briefly instead of failing the build.
function SaveStatus{$json=$status|ConvertTo-Json -Depth 8;for($try=1;;$try++){try{Set-Content -LiteralPath $statusPath -Value $json -Encoding utf8;return}catch{if($try -ge 20){throw};Start-Sleep -Milliseconds 250}}}
function TestPayloadHashes([string]$Dir,$Manifest){if(-not(Test-Path -LiteralPath $Dir -PathType Container)){return $false};foreach($p in $Manifest.payloadHashes.PSObject.Properties){$file=Join-Path $Dir $p.Name;if(-not(Test-Path -LiteralPath $file -PathType Leaf) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $p.Value){return $false}};return $true}
function TestReceiptPayloadHashes($Receipt,$Manifest){foreach($p in $Manifest.payloadHashes.PSObject.Properties){$copy=$Receipt.payloadHashes.PSObject.Properties[$p.Name];if(-not $copy -or $copy.Value -ne $p.Value){return $false}};return $true}
function TestStepOutput([string]$name){$saved=$status.steps[$name];if(-not $saved){return $false};if($name -eq 'build'){$m=[regex]::Match([string]$saved.result,'installerSha256=([0-9a-fA-F]{64})');$installer=Join-Path $stage "windows-release\T3-Code-$Version-x64.exe";return $m.Success -and (Test-Path -LiteralPath $installer -PathType Leaf) -and (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -eq $m.Groups[1].Value};if($name -eq 'source-resolution'){$m=[regex]::Match([string]$saved.result,'reportSha256=([0-9a-fA-F]{64})');$report=Join-Path $stage 'source-resolution.json';return $m.Success -and (Test-Path -LiteralPath $report -PathType Leaf) -and (Get-FileHash -LiteralPath $report -Algorithm SHA256).Hash -eq $m.Groups[1].Value};if($name -eq 'verify'){$m=[regex]::Match([string]$saved.result,'manifestSha256=([0-9a-fA-F]{64})');$manifestPath=Join-Path $stage 'artifact-verification.json';if(-not $m.Success -or -not(Test-Path -LiteralPath $manifestPath -PathType Leaf) -or (Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash -ne $m.Groups[1].Value){return $false};$manifest=Get-Content -LiteralPath $manifestPath -Raw|ConvertFrom-Json;if($manifest.sourceHead -ne $ExpectedHead -or $manifest.version -ne $Version -or (@($manifest.featureMarkers)-join "`n") -ne (@($FeatureMarker)-join "`n") -or $manifest.preset -ne $Preset -or (@($manifest.usageFeatureMarkers)-join "`n") -ne ($UsageMarkers-join "`n")){return $false};$dest=Join-Path $stage 'win-unpacked';if(TestPayloadHashes $dest $manifest){return $true};$kept=Join-Path $stage 'kept-stage.txt';if(Test-Path -LiteralPath $kept){$root=[IO.Path]::GetFullPath((Get-Content -LiteralPath $kept -Raw).Trim());$temp=[IO.Path]::GetFullPath($env:TEMP);if((Split-Path $root -Parent) -eq $temp -and (Split-Path $root -Leaf) -match '^t3code-desktop-win-stage-[A-Za-z0-9_-]+$'){return TestPayloadHashes (Join-Path $root 'app\dist\win-unpacked') $manifest}};return $false};if($name -eq 'keep-unpacked'){$manifest=Get-Content -LiteralPath (Join-Path $stage 'artifact-verification.json') -Raw|ConvertFrom-Json;return TestPayloadHashes (Join-Path $stage 'win-unpacked') $manifest};if($name -eq 'preflight'){$m=[regex]::Match([string]$saved.result,'preflightReceipt=(.+);receiptSha256=([0-9a-fA-F]{64})');if(-not $m.Success -or -not(Test-Path -LiteralPath $m.Groups[1].Value -PathType Leaf) -or (Get-FileHash -LiteralPath $m.Groups[1].Value -Algorithm SHA256).Hash -ne $m.Groups[2].Value){return $false};$receipt=Get-Content -LiteralPath $m.Groups[1].Value -Raw|ConvertFrom-Json;$manifest=Get-Content -LiteralPath (Join-Path $stage 'artifact-verification.json') -Raw|ConvertFrom-Json;return $receipt.result -eq 'pass' -and $receipt.tempHomeRemoved -eq $true -and (TestReceiptPayloadHashes $receipt $manifest)};return $false}
function Step([string]$name,[scriptblock]$body,[switch]$Force){if(-not $Force -and $status.steps[$name] -and $status.steps[$name].state -eq 'done'){if(-not(TestStepOutput $name)){throw "Saved $name receipt no longer matches its output; preserve staging and reconcile"};return};$status.steps[$name]=@{state='running';inputReceiptSha256=$inputReceiptSha256;at=(Get-Date).ToString('o')};SaveStatus;$v=&$body;$result="$v";$receiptSha=Get-TextSha256 "$inputReceiptSha256`n$name`n$result";$status.steps[$name]=@{state='done';result=$result;inputReceiptSha256=$inputReceiptSha256;receiptSha256=$receiptSha;at=(Get-Date).ToString('o')};SaveStatus}
$toolchain=[IO.Path]::GetFullPath($NodeDir);if(-not(Test-Path -LiteralPath (Join-Path $toolchain 'node.exe') -PathType Leaf)){throw "node.exe not found in -NodeDir $toolchain"}
$tools=Join-Path $stage 'preflight-tools';$unpacked=Join-Path $stage 'win-unpacked';$buildTempRoot=Join-Path $stage 'build-temp';if(-not(Test-Path -LiteralPath $buildTempRoot)){New-Item -ItemType Directory -Path $buildTempRoot|Out-Null};$buildTempRoot=[IO.Path]::GetFullPath($buildTempRoot);$tempItem=Get-Item -LiteralPath $buildTempRoot -Force;if(-not $tempItem.PSIsContainer -or $tempItem.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)){throw 'Refusing an unsafe task-specific temp root'}
$env:TEMP=$buildTempRoot;$env:TMP=$buildTempRoot
$env:PATH="$toolchain;$Worktree\node_modules\.bin;$env:PATH";$env:UV_THREADPOOL_SIZE='4';$env:CMAKE_BUILD_PARALLEL_LEVEL='4';$env:CARGO_BUILD_JOBS='4';$env:MAKEFLAGS='-j4';$env:JOBS='4';$env:pnpm_config_store_dir=(Join-Path $env:LOCALAPPDATA 'pnpm\store');$env:npm_config_maxsockets='4';$env:npm_config_jobs='4';$env:GOMAXPROCS='4';$env:NVIDIA_VISIBLE_DEVICES='none';$env:CUDA_VISIBLE_DEVICES='-1';$env:SDL_AUDIODRIVER='dummy'
$env:T3CODE_DESKTOP_SKIP_SERVER_COMPILE_CACHE='true'
try{
  SaveStatus
  Step published-source {
    function HiddenGit([string[]]$GitArgs) {
      $out = Join-Path $stage 'published-source.log'; $err = Join-Path $stage 'published-source.err.log'
      $p = Start-Process -FilePath 'git.exe' -ArgumentList (@('-C', ('"'+$Worktree+'"')) + $GitArgs) -WindowStyle Hidden -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
      $null = $p.Handle; $p.WaitForExit(); $p.Refresh()
      if ($p.ExitCode -ne 0) { throw "Published source check failed: $($GitArgs -join ' ')" }
      (Get-Content -LiteralPath $out -Raw)
    }
    function HiddenGitExitCode([string[]]$GitArgs) {
      $out = Join-Path $stage 'published-source.log'; $err = Join-Path $stage 'published-source.err.log'
      $p = Start-Process -FilePath 'git.exe' -ArgumentList (@('-C', ('"'+$Worktree+'"')) + $GitArgs) -WindowStyle Hidden -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
      $null = $p.Handle; $p.WaitForExit(); $p.Refresh(); $p.ExitCode
    }
    # Detached checkout: the pinned SHA must be on the published branch (it may have moved on since).
    $remote = ((HiddenGit @('ls-remote', 'origin', "refs/heads/$Branch")) -split '\s+')[0]
    if ($remote -notmatch '^[0-9a-f]{40}$') { throw 'Branch is not published on origin' }
    if ($remote -ne $ExpectedHead) { HiddenGit @('fetch', '--no-tags', 'origin', $Branch); HiddenGit @('merge-base', '--is-ancestor', $ExpectedHead, $remote) }
    # -RequiredAncestor: fork history the build must contain (default: .16 base through .39 99f359eb0b and upstream 026cb37ba9).
    foreach ($ancestor in $RequiredAncestor) {
      HiddenGit @('merge-base', '--is-ancestor', $ancestor, $ExpectedHead)
    }
    "Published $Branch $ExpectedHead (preset $Preset) includes $(@($RequiredAncestor).Count) required ancestors"
  } -Force
  Step source {$gitOut=Join-Path $stage 'source-check.log';$gitErr=Join-Path $stage 'source-check.err.log';$p=Start-Process -FilePath 'git.exe' -ArgumentList @('-C',('"'+$Worktree+'"'),'rev-parse','HEAD') -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput $gitOut -RedirectStandardError $gitErr;if($p.ExitCode -ne 0){throw 'Could not read reviewed HEAD'};$head=(Get-Content -LiteralPath $gitOut -Raw).Trim();if($head -ne $ExpectedHead){throw "HEAD $head != reviewed SHA $ExpectedHead"};$p=Start-Process -FilePath 'git.exe' -ArgumentList @('-C',('"'+$Worktree+'"'),'status','--porcelain','--untracked-files=all') -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput $gitOut -RedirectStandardError $gitErr;if($p.ExitCode -ne 0){throw 'Reviewed source status failed'};$dirty=Get-Content -LiteralPath $gitOut -Raw;if($null -eq $dirty){$dirty=''};$dirtyLines=@($dirty -split "`r?`n"|Where-Object{$_ -ne ''});$testRunLines=@($dirtyLines|Where-Object{$_ -match '^\?\? "?apps/server/backups/T3 Code/staging/T3Hooks/'});if($dirtyLines.Count -ne $testRunLines.Count){throw 'Reviewed release worktree is dirty'};if($testRunLines.Count){Set-Content -LiteralPath (Join-Path $stage 'source-check-tolerated-untracked.txt') -Value $testRunLines -Encoding utf8;"clean $head;toleratedUntrackedTestRunFiles=$($testRunLines.Count)"}else{"clean $head"}} -Force
  Step build {
    $free=(New-Object IO.DriveInfo 'C:\').AvailableFreeSpace
    if($free -lt 12GB){throw 'Need at least 12 GiB free on C:'}
    $before=@(Get-ChildItem -LiteralPath $buildTempRoot -Directory -Filter 't3code-desktop-win-stage-*'|ForEach-Object{$_.FullName})
    $log=Join-Path $stage 'desktop-build.log';$err=Join-Path $stage 'desktop-build.err.log'
    $p=Start-Process -FilePath (Join-Path $toolchain 'node.exe') -ArgumentList @('scripts/build-desktop-artifact.ts','--platform','win','--target','nsis','--arch','x64','--keep-stage','--build-version',$Version,'--output-dir',('"'+(Join-Path $stage 'windows-release')+'"')) -WorkingDirectory $Worktree -WindowStyle Hidden -PassThru -RedirectStandardOutput $log -RedirectStandardError $err
    $null=$p.Handle;$p.ProcessorAffinity=[IntPtr]([Int64]$workerAffinity);$p.PriorityClass=[Diagnostics.ProcessPriorityClass]::BelowNormal
    if([UInt64]$p.ProcessorAffinity.ToInt64() -ne $workerAffinity){throw 'Desktop build did not retain the four-CPU affinity limit'}
    $p.WaitForExit();$p.Refresh()
    if($p.ExitCode -ne 0 -or -not(Select-String -LiteralPath $log -SimpleMatch 'Done. Artifacts:' -Quiet)){throw "Build exit $($p.ExitCode); see logs"}
    $new=@(Get-ChildItem -LiteralPath $buildTempRoot -Directory -Filter 't3code-desktop-win-stage-*'|Where-Object{$before -notcontains $_.FullName}|Sort-Object LastWriteTime -Descending)
    if($new.Count -ne 1){throw 'Expected one new owned build stage; no candidates removed'}
    $newRoot=[IO.Path]::GetFullPath($new[0].FullName);$packageRoot=Join-Path $newRoot 'app\dist\win-unpacked'
    if(-not(Test-Path -LiteralPath $packageRoot -PathType Container)){throw 'New build stage has no packaged win-unpacked directory'}
    $preparedCache=Join-Path $packageRoot 'resources\server-compile-cache'
    if(Test-Path -LiteralPath $preparedCache){throw 'New clean package unexpectedly retained server-compile-cache'}
    $packagedFileCount=@(Get-ChildItem -LiteralPath $packageRoot -Recurse -File).Count
    if($packagedFileCount -gt 80){throw "Clean packaged payload has $packagedFileCount files; source validator ceiling remains 80"}
    Set-Content -LiteralPath (Join-Path $stage 'kept-stage.txt') -Value $newRoot -Encoding utf8
    $installer=Join-Path $stage "windows-release\T3-Code-$Version-x64.exe"
    if(-not(Test-Path -LiteralPath $installer -PathType Leaf)){throw 'Expected installer missing after build'}
    "stage=$newRoot;packagedFileCount=$packagedFileCount;skipServerCompileCache=true;cpuLimit=4;cpuAffinityMask=0x$($workerAffinity.ToString('x'));priority=BelowNormal;installerSha256=$((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant())"
  }
  Step source-resolution {$report=Join-Path $stage 'source-resolution.json';$log=Join-Path $stage 'source-resolution.log';$err=Join-Path $stage 'source-resolution.err.log';$p=Start-Process -FilePath (Join-Path $toolchain 'node.exe') -ArgumentList @(('"'+(Join-Path $scriptDir 'check-source-maps.cjs')+'"'),('"'+$Worktree+'"'),('"'+$report+'"')) -WorkingDirectory $Worktree -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput $log -RedirectStandardError $err;if($p.ExitCode -ne 0){throw "Bundled sources include another worktree's workspace packages; see source-resolution.json"};"$((Get-Content -LiteralPath $log -Raw).Trim());reportSha256=$((Get-FileHash -LiteralPath $report -Algorithm SHA256).Hash)"}
  Step verify {$root=(Get-Content -LiteralPath (Join-Path $stage 'kept-stage.txt') -Raw).Trim();$log=Join-Path $stage 'artifact-verification.log';$err=Join-Path $stage 'artifact-verification.err.log';$env:T3_FEATURE_MARKERS_JSON=ConvertTo-Json -Compress -InputObject @($FeatureMarker);$env:T3_USAGE_MARKERS_JSON=ConvertTo-Json -Compress -InputObject $UsageMarkers;$scriptPath=Join-Path $scriptDir 'verify-artifact.cjs';$arguments=@(('"'+$scriptPath+'"'),('"'+$root+'"'),$ExpectedHead,$Preset,('"'+$stage+'"'),('"'+$Version+'"'));$p=Start-Process -FilePath (Join-Path $toolchain 'node.exe') -ArgumentList $arguments -WorkingDirectory $Worktree -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput $log -RedirectStandardError $err;if($p.ExitCode -ne 0){throw "Artifact verification failed exit $($p.ExitCode)"};$manifest=Join-Path $stage 'artifact-verification.json';"$(Get-Content -LiteralPath $log -Raw);manifestSha256=$((Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash)"}
  Step keep-unpacked {$root=[IO.Path]::GetFullPath((Get-Content -LiteralPath (Join-Path $stage 'kept-stage.txt') -Raw).Trim());$temp=[IO.Path]::GetFullPath($env:TEMP);$leaf=Split-Path $root -Leaf;if((Split-Path $root -Parent) -ne $temp -or $leaf -notmatch '^t3code-desktop-win-stage-[A-Za-z0-9_-]+$'){throw 'Refusing cleanup outside one exact owned TEMP stage'};$item=Get-Item -LiteralPath $root -Force;if($item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)){throw 'Refusing cleanup of a reparse-point build stage'};$links=@(Get-ChildItem -LiteralPath $root -Recurse -Force|Where-Object{$_.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)})
$linkEntries=@()
foreach($link in $links){
  if($link.LinkType -ne 'SymbolicLink' -or -not $link.PSIsContainer){throw 'Refusing cleanup of a non-directory symbolic link or unsupported reparse point'}
  $rawTarget=[string](@($link.Target)[0])
  if([string]::IsNullOrWhiteSpace($rawTarget)){throw "Refusing symbolic link without a recorded target: $($link.FullName)"}
  $targetPath=if([IO.Path]::IsPathRooted($rawTarget)){[IO.Path]::GetFullPath($rawTarget)}else{[IO.Path]::GetFullPath((Join-Path (Split-Path $link.FullName -Parent) $rawTarget))}
  if(-not $targetPath.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)){throw "Refusing cleanup link outside owned temp root: $($link.FullName) -> $targetPath"}
  if(-not(Test-Path -LiteralPath $targetPath -PathType Container)){throw "Refusing cleanup link with missing target: $($link.FullName) -> $targetPath"}
  $linkEntries+=@([ordered]@{path=$link.FullName;linkType=$link.LinkType;rawTarget=$rawTarget;normalizedTarget=$targetPath;targetWithinOwnedRoot=$true})
}
$cleanupManifestPath=Join-Path $stage 'build-temp-cleanup-manifest.json'
$cleanupManifest=[ordered]@{schema=2;ownedTempRoot=$root;removedTempRoot=$false;removedAt=$null;reparsePointCount=$linkEntries.Count;reparsePoints=$linkEntries;cleanupAction='Remove verified internal symbolic links, then remove this exact temp root'}
$cleanupManifest|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $cleanupManifestPath -Encoding utf8
$src=Join-Path $root 'app\dist\win-unpacked';$dest=Join-Path $stage 'win-unpacked';$m=Get-Content -LiteralPath (Join-Path $stage 'artifact-verification.json') -Raw|ConvertFrom-Json;if(-not(Test-Path -LiteralPath $dest)){if(-not(Test-Path -LiteralPath $src -PathType Container)){throw 'Unpacked payload missing'};$resolvedSrc=[IO.Path]::GetFullPath($src);if(-not $resolvedSrc.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Refusing payload move outside owned stage'};$resolvedDest=[IO.Path]::GetFullPath($dest);if(-not $resolvedDest.StartsWith($stage+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Refusing payload move outside current staging folder'};Move-Item -LiteralPath $resolvedSrc -Destination $resolvedDest};foreach($p in $m.payloadHashes.PSObject.Properties){if((Get-FileHash -LiteralPath (Join-Path $dest $p.Name) -Algorithm SHA256).Hash -ne $p.Value){throw "Payload hash mismatch $($p.Name)"}}
$files=@(Get-ChildItem -LiteralPath $dest -Recurse -File|Sort-Object FullName|ForEach-Object{[ordered]@{path=$_.FullName.Substring($dest.Length+1).Replace('\','/');bytes=$_.Length;sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}})
$inventory=[ordered]@{schema=1;sourceHead=$ExpectedHead.ToLowerInvariant();version=$Version;inputReceiptSha256=$inputReceiptSha256;payloadRoot=$dest;packagedFileCount=$files.Count;optionalServerCompileCache=$(if(Test-Path -LiteralPath (Join-Path $dest 'resources\server-compile-cache')){'present'}else{'absent'});files=$files}
$inventory|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $stage 'packaged-file-inventory.json') -Encoding utf8
foreach($link in $links){[IO.Directory]::Delete($link.FullName,$false)};$remainingLinks=@(Get-ChildItem -LiteralPath $root -Recurse -Force|Where-Object{$_.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)});if($remainingLinks.Count){throw 'Refusing temp removal because reparse points remain'};Remove-Item -LiteralPath $root -Recurse -Force
if(Test-Path -LiteralPath $root){throw 'Owned temp root still exists after removal'}
$cleanupManifest.removedTempRoot=$true;$cleanupManifest.removedAt=(Get-Date).ToString('o');$cleanupManifest|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $cleanupManifestPath -Encoding utf8
"$dest;packagedFileCount=$($files.Count);cleanupManifestSha256=$((Get-FileHash -LiteralPath $cleanupManifestPath -Algorithm SHA256).Hash)"}
  $status.state='ready';$status.finished=(Get-Date).ToString('o');SaveStatus
}catch{$status.state='failed';$status.error=$_.Exception.Message;$status.finished=(Get-Date).ToString('o');SaveStatus;exit 1}finally{if($lock){$lock.Dispose()}}
