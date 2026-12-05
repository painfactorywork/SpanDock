param([switch]$Offline,[switch]$CompileOnly,[string]$ReleaseNotesPath)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$vsRoots=@(${env:ProgramFiles(x86)},$env:ProgramFiles) | Where-Object {$_}
$vsScripts=foreach($root in $vsRoots){Get-ChildItem -LiteralPath (Join-Path $root 'Microsoft Visual Studio') -Filter VsDevCmd.bat -Recurse -ErrorAction SilentlyContinue}
$vsScript=$vsScripts | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if(!$vsScript){throw 'C++ Build Tools / VsDevCmd.bat was not found.'}
$lines=& cmd.exe /c ('"'+$vsScript.FullName+'" -arch=x64 -host_arch=x64 >nul && set')
foreach($line in $lines){if($line -match '^([^=]+)=(.*)$'){[Environment]::SetEnvironmentVariable($matches[1],$matches[2],'Process')}}
$sdkRoot=(Get-ItemProperty 'HKLM:/SOFTWARE/Microsoft/Windows Kits/Installed Roots' -ErrorAction SilentlyContinue).KitsRoot10
if(!$sdkRoot){$sdkRoot=Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10'}
$sdk=Get-ChildItem -LiteralPath (Join-Path $sdkRoot 'Lib') -Directory | Where-Object {Test-Path -LiteralPath (Join-Path $_.FullName 'um/x64/kernel32.lib')} | Sort-Object Name -Descending | Select-Object -First 1
if(!$sdk){throw 'Windows SDK x64 libraries (kernel32.lib) were not found.'}
$env:LIB+=';'+(Join-Path $sdk.FullName 'um/x64')+';'+(Join-Path $sdk.FullName 'ucrt/x64')
foreach($part in @('um','shared','winrt','ucrt')){$env:INCLUDE+=';'+(Join-Path $sdkRoot ('Include/'+$sdk.Name+'/'+$part))}
$env:PATH=(Join-Path $sdkRoot ('bin/'+$sdk.Name+'/x64'))+';'+$env:PATH
$env:WindowsSdkDir=$sdkRoot.TrimEnd('\')+'\'
$env:WindowsSDKVersion=$sdk.Name+'\'
$cargo=Join-Path ([Environment]::GetFolderPath('UserProfile')) '.cargo/bin/cargo.exe'
if(!(Test-Path -LiteralPath $cargo)){$cargo=(Get-Command cargo -ErrorAction Stop).Source}
if(!$Offline -and !$CompileOnly){
  if(!$ReleaseNotesPath){throw 'Use -ReleaseNotesPath to pass the Markdown release notes.'}
  $releaseNotes=(Resolve-Path -LiteralPath $ReleaseNotesPath).ProviderPath
  if([string]::IsNullOrWhiteSpace([IO.File]::ReadAllText($releaseNotes))){throw 'Release notes must describe the changes.'}
  $key=Join-Path ([Environment]::GetFolderPath('UserProfile')) '.tauri/SpanDock-updater.key'
  if(!$env:TAURI_SIGNING_PRIVATE_KEY -and (Test-Path -LiteralPath $key)){$env:TAURI_SIGNING_PRIVATE_KEY=$key}
  if(!$env:TAURI_SIGNING_PRIVATE_KEY){throw 'SpanDock updater signing key is required for a release.'}
  $version=(Get-Content -LiteralPath 'src-tauri/tauri.conf.json' -Raw | ConvertFrom-Json).version
  & npx.cmd --yes @tauri-apps/cli@2.13.0 build --bundles nsis -- --locked
  if($LASTEXITCODE){exit $LASTEXITCODE}
  $target=if($env:CARGO_TARGET_DIR){$env:CARGO_TARGET_DIR}else{'src-tauri/target'}
  & python ./publish-spandock.py (Join-Path $target "release/bundle/nsis/SpanDock_${version}_x64-setup.exe") --notes-file $releaseNotes
  exit $LASTEXITCODE
}
$arguments=@('build','--locked','--release','--features','custom-protocol','--manifest-path','src-tauri/Cargo.toml')
if($Offline){$arguments+='--offline'}
& $cargo @arguments
exit $LASTEXITCODE
