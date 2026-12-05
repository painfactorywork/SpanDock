$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = $null
foreach ($base in @($env:LOCALAPPDATA,$env:APPDATA)) {
    $info = Join-Path $base 'Dropbox/info.json'
    if (Test-Path -LiteralPath $info) {
        $accounts = Get-Content -LiteralPath $info -Raw -Encoding UTF8 | ConvertFrom-Json
        $root = @($accounts.personal.path,$accounts.business.path | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) }) | Select-Object -First 1
        if ($root) { break }
    }
}
if (!$root) { throw 'Dropbox folder unavailable' }
$prefix = [IO.Path]::GetFullPath($root).TrimEnd('\')+'\'
$scope = 'file:'+ $root.Replace('\','/').Replace("'","''")
$conn = New-Object -ComObject ADODB.Connection
$conn.CommandTimeout = 6
$conn.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';")
try {
    $rows = $conn.Execute("SELECT TOP 64 System.ItemPathDisplay FROM SYSTEMINDEX WHERE SCOPE='$scope' AND System.ItemType <> 'Directory' ORDER BY System.DateModified DESC")
    $shell = New-Object -ComObject Shell.Application
    $recent = @()
    $active = @()
    while (!$rows.EOF) {
        $path = [string]$rows.Fields.Item(0).Value
        $rows.MoveNext()
        if (!$path.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)) { continue }
        $name = $path.Substring($prefix.Length)
        if ($name -match '(^|\\)\.dropbox(\.cache)?(\\|$)') { continue }
        $folder = $shell.Namespace([IO.Path]::GetDirectoryName($path))
        if (!$folder) { continue }
        $item = $folder.ParseName([IO.Path]::GetFileName($path))
        if (!$item -or $item.IsFolder) { continue }
        if ($recent.Count -lt 8) { $recent += $name }
        $state = [int]$item.ExtendedProperty('System.SyncTransferStatus')
        if (($state -band 4) -and !($state -band 280)) { $active += $name }
    }
    @{recent=$recent;files=$active} | ConvertTo-Json -Compress
} finally { $conn.Close() }
