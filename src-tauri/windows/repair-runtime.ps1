$ErrorActionPreference='Stop'
$root=$env:SPANDOCK_RUNTIME_DIR
if (!$root -or !(Split-Path $root -Leaf).Equals('x64')) {throw 'Unexpected runtime path'}
$version='158.0.4370.61'
$sha='46F5D06FA2D0709513F0E92DF5ECE1D95ACD22B2748BB17385BD35E8B0514567'
$url="https://msedge.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/fb04cb1e-4719-4b6d-adbd-c0733f160944/Microsoft.WebView2.FixedVersionRuntime.$version.x64.cab"
$work=New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('sd-repair-'+[guid]::NewGuid()))
try {
    $cab=Join-Path $env:TEMP "SpanDock-WebView2-$version-x64.cab"
    if (!(Test-Path -LiteralPath $cab) -or (Get-FileHash -LiteralPath $cab).Hash -ne $sha) {
        $cab=Join-Path $work.FullName 'runtime.cab'
        $ProgressPreference='SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 300 -OutFile $cab
    }
    if ((Get-FileHash -LiteralPath $cab).Hash -ne $sha) {throw 'Incorrect runtime digest'}
    & "$env:SystemRoot\System32\expand.exe" $cab '-F:*' $work.FullName | Out-Null
    if ($LASTEXITCODE) {throw 'Extraction failed'}
    $source=Join-Path $work.FullName "Microsoft.WebView2.FixedVersionRuntime.$version.x64"
    if ((Get-AuthenticodeSignature (Join-Path $source 'msedgewebview2.exe')).Status -ne 'Valid') {throw 'Invalid runtime signature'}
    foreach ($file in Get-ChildItem -LiteralPath $source -Recurse -File) {
        $dest=Join-Path $root $file.FullName.Substring($source.Length+1)
        if ((Test-Path -LiteralPath $dest -PathType Leaf) -and (Get-Item -LiteralPath $dest).Length -eq $file.Length) {continue}
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest)) | Out-Null
        Copy-Item -LiteralPath $file.FullName -Destination $dest -Force
    }
    if ([Environment]::OSVersion.Version.Build -lt 22000) {
        & "$env:SystemRoot\System32\icacls.exe" $root /grant '*S-1-15-2-1:(OI)(CI)(RX)' '*S-1-15-2-2:(OI)(CI)(RX)' | Out-Null
        if ($LASTEXITCODE) {throw 'Runtime permissions failed'}
    }
} finally {
    if ($work.Parent.FullName.TrimEnd([char]92) -eq [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([char]92) -and $work.Name -match '^sd-repair-[0-9a-f-]{36}$') {
        Remove-Item -LiteralPath $work.FullName -Force -Recurse -ErrorAction SilentlyContinue
    }
}
