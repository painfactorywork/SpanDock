# Claude Code statusLine bridge. Configure explicitly in Claude Code settings.
# Writes only quota fields, never session messages, credentials, or transcript paths.
param([string]$OutputDirectory)
$raw = [Console]::In.ReadToEnd()
try {
  $data = $raw | ConvertFrom-Json
  if ($null -ne $data.rate_limits) {
    $clean = @{}
    foreach ($scope in @('five_hour','seven_day')) {
      $entry = $data.rate_limits.$scope
      if ($null -ne $entry.used_percentage) {
        $clean[$scope] = @{ used_percentage = $entry.used_percentage; resets_at = $entry.resets_at }
      }
    }
    $directory = if ($OutputDirectory) { $OutputDirectory } else { Join-Path ([Environment]::GetFolderPath('UserProfile')) '.dualdock' }
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    $text = @{ observed_at = [DateTime]::UtcNow.ToString('o'); rate_limits = $clean } | ConvertTo-Json -Depth 5 -Compress
    $target = Join-Path $directory 'claude-usage.json'
    $temporary = Join-Path $directory ('claude-usage-' + [Guid]::NewGuid().ToString('N') + '.tmp')
    [IO.File]::WriteAllText($temporary,$text,[Text.UTF8Encoding]::new($false))
    Move-Item -LiteralPath $temporary -Destination $target -Force
    if ($clean.ContainsKey('five_hour')) { Write-Output ('Claude remaining: ' + (100 - $clean.five_hour.used_percentage) + '%') }
  } else { Write-Output 'Claude usage: unavailable' }
} catch { Write-Output 'Claude usage: unavailable' }
