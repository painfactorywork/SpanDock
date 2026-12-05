param(
  [Parameter(Mandatory)][ValidatePattern('^[\w.-]+/[\w.-]+$')][string]$Repository,
  [Parameter(Mandatory)][string]$Installer
)
$ErrorActionPreference='Stop'
$file=Get-Item -LiteralPath $Installer
if($file.Name -notmatch '^SpanDock_(\d+\.\d+\.\d+)_x64-setup\.exe$'){throw 'Expected SpanDock x64 setup executable'}
$version=$Matches[1]
$signature=(Get-Content -LiteralPath ($file.FullName+'.sig') -Raw).Trim()
if(!$signature){throw 'Missing update signature'}
$platform=@{signature=$signature;url="https://github.com/$Repository/releases/download/v$version/$($file.Name)"}
$manifest=@{version=$version;platforms=@{'windows-x86_64'=$platform}}
$output=Join-Path $file.DirectoryName 'latest.json'
[IO.File]::WriteAllText($output,($manifest | ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
Write-Output $output
