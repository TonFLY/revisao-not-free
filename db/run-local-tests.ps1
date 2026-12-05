$ErrorActionPreference = 'Stop'
# Sobe um PostgreSQL descartavel em .pgtest, aplica as migrations e roda os testes SQL. Nao toca em nenhum banco real.
$bin = 'C:\Program Files\PostgreSQL\18\bin'
$root = Resolve-Path "$PSScriptRoot\.."
$data = Join-Path $root '.pgtest\data'
$port = 54329
if (Test-Path $data) { Remove-Item $data -Recurse -Force }
New-Item -ItemType Directory -Force (Split-Path $data) | Out-Null
$pw = Join-Path $root '.pgtest\pw.txt'; 'x' | Set-Content $pw
& "$bin\initdb.exe" -D $data -U postgres --auth=scram-sha-256 --pwfile=$pw -E UTF8 --locale=C | Out-Null
$env:PGPASSWORD = 'x'
& "$bin\pg_ctl.exe" -D $data -o "-p $port -c listen_addresses=127.0.0.1" -l (Join-Path $root '.pgtest\log.txt') -w start | Out-Null
try {
  $psql = @('-h','127.0.0.1','-p',$port,'-U','postgres','-v','ON_ERROR_STOP=1','-X','-q')
  & "$bin\psql.exe" @psql -d postgres -c "CREATE ROLE revisao_app NOLOGIN; CREATE ROLE revisao_migrator NOLOGIN; CREATE DATABASE revisao_test OWNER revisao_migrator"
  foreach ($f in Get-ChildItem "$root\db\migrations\*.sql" | Sort-Object Name) {
    Write-Host "migration $($f.Name)"
    & "$bin\psql.exe" @psql -d revisao_test -1 -f $f.FullName
    if ($LASTEXITCODE) { throw "falha em $($f.Name)" }
  }
  foreach ($f in Get-ChildItem "$root\db\tests\*.sql" | Sort-Object Name) {
    Write-Host "test $($f.Name)"
    & "$bin\psql.exe" @psql -d revisao_test -At -f $f.FullName
    if ($LASTEXITCODE) { throw "falha em $($f.Name)" }
  }
  Write-Host 'TODOS OS TESTES SQL OK'
} finally {
  & "$bin\pg_ctl.exe" -D $data -m fast stop | Out-Null
}
