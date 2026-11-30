# ローカル DB (Supabase Postgres + pgvector) を WSL containers (wslc) で管理するスクリプト
#   pnpm db:start | db:stop | db:status | db:psql | db:reset
# wslc は Docker Compose / Docker ソケット互換を持たないため、Supabase CLI (`supabase start`) ではなく
# Supabase 本番と同じ supabase/postgres イメージを単体コンテナとして起動する。
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('start', 'stop', 'status', 'psql', 'reset', 'logs')]
  [string]$Command
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$Image = 'supabase/postgres:17.12.0.005'
$Name = 'torise-db'
$Volume = 'torise-pgdata'
$Port = 54322
$Password = 'postgres'

function Test-Container {
  $names = wslc list --all --format '{{.Names}}' 2>$null
  if ($LASTEXITCODE -ne 0) { $names = wslc list --all 2>$null }
  return [bool]($names | Select-String -SimpleMatch $Name)
}

function Wait-Ready {
  for ($i = 0; $i -lt 30; $i++) {
    wslc exec $Name pg_isready -U postgres -h 127.0.0.1 *> $null
    if ($LASTEXITCODE -eq 0) { Write-Host "ready: postgres://postgres:$Password@127.0.0.1:$Port/postgres"; return }
    Start-Sleep -Seconds 1
  }
  throw "DB が起動しませんでした。'pnpm db:logs' を確認してください。"
}

switch ($Command) {
  'start' {
    if (Test-Container) {
      wslc start $Name | Out-Null
    } else {
      wslc volume create $Volume | Out-Null
      wslc run -d --name $Name -p "${Port}:5432" `
        -e "POSTGRES_PASSWORD=$Password" `
        -v "${Volume}:/var/lib/postgresql/data" `
        $Image | Out-Null
    }
    Wait-Ready
  }
  'stop' { wslc stop $Name }
  'status' { wslc list --all }
  'logs' { wslc logs $Name }
  'psql' { wslc exec -it $Name psql -U postgres -d postgres }
  'reset' {
    if (Test-Container) { wslc stop $Name *> $null; wslc remove $Name }
    wslc volume remove $Volume *> $null
    Write-Host 'removed container and volume. run `pnpm db:start` to recreate.'
  }
}
