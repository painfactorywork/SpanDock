$ErrorActionPreference='Stop'
$bridgeDirectory=$PSScriptRoot
$pythonExe=(Get-Command python.exe -ErrorAction Stop).Source
if($pythonExe -like '*WindowsApps*'){throw 'Set PATH to the installed Python executable first.'}
$extensionManifest=Get-Content -LiteralPath (Join-Path $bridgeDirectory 'manifest.json') -Raw -Encoding UTF8|ConvertFrom-Json
$sha=[Security.Cryptography.SHA256]::Create()
$digest=$sha.ComputeHash([Convert]::FromBase64String($extensionManifest.key))
$hex=-join ($digest[0..15]|ForEach-Object {$_.ToString('x2')})
$extensionId=-join ($hex.ToCharArray()|ForEach-Object {[char]([int][char]'a'+[Convert]::ToInt32([string]$_,16))})
$launcher=Join-Path $bridgeDirectory 'native-host.cmd'
$commandText=@('@echo off','chcp 65001 >nul',('"'+$pythonExe+'" "'+(Join-Path $bridgeDirectory 'host.py')+'" %*')) -join "`r`n"
[IO.File]::WriteAllText($launcher,$commandText,(New-Object Text.UTF8Encoding($false)))
$hostManifest=Join-Path $bridgeDirectory 'native-host.json'
@{name='com.dualdock.usage';description='DualDock quota-only bridge';path=$launcher;type='stdio';allowed_origins=@('chrome-extension://'+$extensionId+'/')}|ConvertTo-Json|Set-Content -LiteralPath $hostManifest -Encoding UTF8
foreach($browser in @('Microsoft\Edge')){
  $key='HKCU:\Software\'+$browser+'\NativeMessagingHosts\com.dualdock.usage'
  New-Item -Path $key -Force|Out-Null
  Set-Item -Path $key -Value $hostManifest
}
Write-Output ('Native host registered. Extension ID: '+$extensionId)
