$ErrorActionPreference = 'Stop'

$mirrorUrl = 'https://doudana.com/downloads/doudana-blue-term-skill.zip'
$githubUrl = 'https://github.com/dicdoker-rgb/doudana-blue-term-skill/releases/latest/download/doudana-blue-term-skill.zip'
$zipPath = Join-Path $env:TEMP 'doudana-blue-term-skill.zip'

Write-Host '正在下载 Doudana 蓝词助手技能包...' -ForegroundColor Cyan
try {
  Invoke-WebRequest -Uri $mirrorUrl -OutFile $zipPath -TimeoutSec 20
} catch {
  Write-Host '官网镜像下载失败，切换 GitHub Releases...' -ForegroundColor Yellow
  Invoke-WebRequest -Uri $githubUrl -OutFile $zipPath -TimeoutSec 30
}

$extractRoot = Join-Path $env:TEMP 'doudana-skill-extract'
if (Test-Path $extractRoot) { Remove-Item $extractRoot -Recurse -Force }
Expand-Archive -Path $zipPath -DestinationPath $extractRoot -Force
$sourceSkill = Join-Path $extractRoot 'doudana-blue-term'

$targets = @(
  (Join-Path $env:USERPROFILE '.workbuddy\skills\doudana-blue-term'),
  (Join-Path $env:USERPROFILE '.claude\skills\doudana-blue-term'),
  (Join-Path $env:USERPROFILE '.agents\skills\doudana-blue-term')
)

foreach ($dst in $targets) {
  $parent = Split-Path $dst -Parent
  if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
  if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
  Copy-Item -Path $sourceSkill -Destination $dst -Recurse -Force
  Write-Host "已安装至: $dst" -ForegroundColor Green
}

Write-Host ''
Write-Host '安装完成！支持以下超快原生 MCP 配置（可选写入 WorkBuddy/Cursor/Claude mcpServers）：' -ForegroundColor Cyan
$mcpScript = Join-Path ($targets[0]) 'scripts\mcp.mjs'
Write-Host (@{
  doudana = @{
    command = 'node'
    args = @($mcpScript)
  }
} | ConvertTo-Json -Depth 4)
