# Installs a built Stick, gives him three tasks that need no key, and checks the result. For GitHub's test PC, not for yours:
# it replaces the settings in %APPDATA%\couch.
param([Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'Only for a throwaway test PC.' }
Start-Process $Setup -ArgumentList '/S' -Wait
$exe = "$env:LOCALAPPDATA\Programs\couch\Stick.exe"
if (-not (Test-Path $exe)) { throw "Not installed at $exe. Found: $(Get-ChildItem "$env:LOCALAPPDATA\Programs" -Recurse -Filter Stick.exe | ForEach-Object FullName)" }

$data = "$env:APPDATA\couch"; $docs = "$HOME\smoke-docs"; $tasks = "$env:TEMP\smoke.txt"
New-Item -ItemType Directory -Force $data, $docs | Out-Null # not in TEMP: he never looks inside AppData
'The lease for the blue house ends in May.' | Out-File "$docs\lease.txt" -Encoding utf8
@{ muted = $true; voice = $false; fullControl = $true; onboarded = $true; simHome = $true; roots = @($docs) } | ConvertTo-Json | Out-File "$data\settings.json" -Encoding ascii
"#wait 8`nturn off the lamp`nmake a folder called smoke on my desktop`nlist windows" | Out-File $tasks -Encoding ascii

$env:COUCH_DEMO = $tasks
$app = Start-Process $exe -PassThru
$log = "$tasks.log.jsonl"
$end = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $end -and @(Get-Content $log -ErrorAction SilentlyContinue | Select-String '"done"').Count -lt 3) { Start-Sleep 2 }
Get-Content $log
if ($app.HasExited) { throw 'He closed by himself.' }
taskkill /PID $app.Id /T /F | Out-Null
if (@(Get-Content $log | Select-String '"done"').Count -lt 3) { throw 'Not all three tasks finished.' }
if (-not (Test-Path (Join-Path ([Environment]::GetFolderPath('Desktop')) 'smoke'))) { throw 'The folder was not made.' }
if (-not (Select-String -Path "$data\file-index*.json" -Pattern 'lease' -Quiet)) { throw 'The file index is empty.' }
'All good.'
