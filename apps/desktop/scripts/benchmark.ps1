# Reproducible resource benchmark for the desktop pet (P3-03, docs/DESKTOP_CAPABILITIES.md).
#
# Starts the app in demo mode (local pet, no sign-in, no network), waits for a
# warm-up, then samples CPU and memory of the whole process tree once per
# second: the app process and every WebView2 process it started.
#
# Usage (PowerShell 7):
#   pwsh apps/desktop/scripts/benchmark.ps1 -Exe <path to pet-agent-desktop.exe> [-Mode off|reduced|hidden] [-Seconds 60] [-Warmup 15] [-Out result.json]
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [ValidateSet('off', 'reduced', 'hidden')][string]$Mode = 'off',
  [int]$Seconds = 60,
  [int]$Warmup = 15,
  [string]$Out = ''
)

$ErrorActionPreference = 'Stop'

# Windows gives out process ids again and never updates ParentProcessId, so a
# process can name a parent that is long gone and whose id now belongs to the app.
# Only what started after its parent is a child: everything found here is also stopped.
function Get-Tree([int]$RootId) {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, CreationDate
  $ids = [System.Collections.Generic.List[int]]::new()
  $tree = [System.Collections.Generic.List[object]]::new()
  foreach ($p in $all) {
    if ($p.ProcessId -eq $RootId) { $tree.Add($p); $ids.Add($RootId) }
  }
  $i = 0
  while ($i -lt $tree.Count) {
    $parent = $tree[$i]
    foreach ($p in $all) {
      if ($p.ParentProcessId -eq $parent.ProcessId -and $p.CreationDate -ge $parent.CreationDate -and -not $ids.Contains([int]$p.ProcessId)) {
        $tree.Add($p)
        $ids.Add([int]$p.ProcessId)
      }
    }
    $i++
  }
  return $ids
}

function Get-Sample([int]$RootId) {
  $cpu = 0.0; $appWs = 0; $webWs = 0; $appPriv = 0; $webPriv = 0; $count = 0
  foreach ($id in (Get-Tree $RootId)) {
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if (-not $p) { continue }
    $count++
    $cpu += $p.TotalProcessorTime.TotalMilliseconds
    if ($p.ProcessName -like 'msedgewebview2*') { $webWs += $p.WorkingSet64; $webPriv += $p.PrivateMemorySize64 }
    else { $appWs += $p.WorkingSet64; $appPriv += $p.PrivateMemorySize64 }
  }
  [pscustomobject]@{
    t = [DateTime]::UtcNow; cpuMs = $cpu; processes = $count
    appWs = $appWs; webviewWs = $webWs; appPrivate = $appPriv; webviewPrivate = $webPriv
  }
}

function Stat([double[]]$xs) {
  $sorted = $xs | Sort-Object
  $p95 = $sorted[[Math]::Min($sorted.Count - 1, [Math]::Floor($sorted.Count * 0.95))]
  [pscustomobject]@{
    avg = [Math]::Round(($xs | Measure-Object -Average).Average, 2)
    p95 = [Math]::Round($p95, 2)
    max = [Math]::Round(($xs | Measure-Object -Maximum).Maximum, 2)
  }
}

$cores = [Environment]::ProcessorCount
$proc = Start-Process -FilePath $Exe -ArgumentList @('--demo', "--performance=$Mode") -PassThru
try {
  Start-Sleep -Seconds $Warmup
  if ($proc.HasExited) { throw "app exited during warm-up (code $($proc.ExitCode))" }

  $samples = @()
  $prev = Get-Sample $proc.Id
  for ($s = 0; $s -lt $Seconds; $s++) {
    Start-Sleep -Seconds 1
    $cur = Get-Sample $proc.Id
    $wallMs = ($cur.t - $prev.t).TotalMilliseconds
    # Share of the whole machine (all logical cores) used by the app's process tree.
    $cpuPct = [Math]::Max(0, ($cur.cpuMs - $prev.cpuMs)) / ($wallMs * $cores) * 100
    $samples += [pscustomobject]@{
      cpuPct = $cpuPct; processes = $cur.processes
      appWsMB = $cur.appWs / 1MB; webviewWsMB = $cur.webviewWs / 1MB
      totalWsMB = ($cur.appWs + $cur.webviewWs) / 1MB
      totalPrivateMB = ($cur.appPrivate + $cur.webviewPrivate) / 1MB
    }
    $prev = $cur
  }
} finally {
  foreach ($id in (Get-Tree $proc.Id)) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
}

$cpuInfo = Get-CimInstance Win32_Processor | Select-Object -First 1
$os = Get-CimInstance Win32_OperatingSystem
$webview = (Get-ItemProperty -Path 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' -ErrorAction SilentlyContinue).pv

$result = [ordered]@{
  mode = $Mode
  warmupSeconds = $Warmup
  sampledSeconds = $Seconds
  exeSizeMB = [Math]::Round((Get-Item $Exe).Length / 1MB, 2)
  processes = (Stat ($samples | ForEach-Object processes))
  cpuPercentOfMachine = (Stat ($samples | ForEach-Object cpuPct))
  workingSetMB = [ordered]@{
    app = (Stat ($samples | ForEach-Object appWsMB))
    webview2 = (Stat ($samples | ForEach-Object webviewWsMB))
    total = (Stat ($samples | ForEach-Object totalWsMB))
  }
  privateBytesMB = (Stat ($samples | ForEach-Object totalPrivateMB))
  machine = [ordered]@{
    cpu = $cpuInfo.Name.Trim()
    logicalCores = $cores
    ramGB = [Math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
    os = "$($os.Caption) $($os.Version)"
    webview2 = $webview
  }
  measuredAtUtc = [DateTime]::UtcNow.ToString('o')
}

$json = $result | ConvertTo-Json -Depth 5
if ($Out) { Set-Content -Path $Out -Value $json -Encoding utf8 }
Write-Output $json
