import { randomBytes } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer as createSocket } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const local = join(root, '.revisao-local');
const cluster = join(local, 'postgres');
const stateFile = join(local, 'instancia.json');
const host = '127.0.0.1';
const defaultPort = Number(process.env.REVISAO_LOCAL_PORT || 3000);
const endpointFile = join(local, 'endpoint.json');
const database = 'revisao_homologacao_local';
const roles = ['revisao_app', 'revisao_auth', 'revisao_admin', 'revisao_billing'];
const run = promisify(execFile);
const exists = path => access(path).then(() => true, () => false);
const secret = () => randomBytes(24).toString('hex');

async function ensureDependencies() {
  const pkg = require('../package.json');
  const lock = require('../package-lock.json');
  const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  names.push('@embedded-postgres/' + platform + '-' + process.arch);
  for (const name of names) {
    const manifest = join(root, 'node_modules', name, 'package.json');
    const installed = await readFile(manifest, 'utf8').then(JSON.parse, () => null);
    if (installed?.version === lock.packages['node_modules/' + name]?.version && installed) continue;
    const npm = process.env.npm_execpath;
    if (!npm) throw Error('Inicie com npm run dev:local.');
    console.log('[local] Instalando as dependências do lockfile.');
    await new Promise((done, fail) => {
      const child = spawn(process.execPath, [npm, 'install', '--ignore-scripts', '--no-audit', '--no-fund'], {
        cwd: root, stdio: 'inherit'
      });
      child.on('error', fail);
      child.on('exit', code => code === 0 ? done() : fail(Error('Falha ao instalar as dependências.')));
    });
    return;
  }
}

async function instance() {
  await mkdir(local, { recursive: true, mode: 0o700 });
  if (!(await exists(stateFile))) {
    if (await exists(join(cluster, 'PG_VERSION'))) throw Error('Cluster sem identificação local. Preserve o diretório e verifique a origem.');
    const credentials = Object.fromEntries(['postgres', 'control', ...roles].map(name => [name, secret()]));
    await writeFile(stateFile, JSON.stringify(credentials), { flag: 'wx', mode: 0o600 });
  }
  return JSON.parse(await readFile(stateFile, 'utf8'));
}

async function freePort(preferred = 0) {
  const probe = createSocket();
  await new Promise((done, fail) => {
    probe.once('error', fail);
    probe.listen(preferred, host, done);
  });
  const { port } = probe.address();
  await new Promise(done => probe.close(done));
  return port;
}

function controlPostgres(executable, args) {
  return new Promise((done, fail) => {
    const child = spawn(executable, args, { cwd: root, stdio: 'ignore', windowsHide: true });
    child.on('error', fail);
    child.on('exit', code => code === 0 ? done() : fail(Error('pg_ctl retornou ' + code + '. Consulte .revisao-local/postgres.log.')));
  });
}

async function prepareDatabase(Client, config, credentials) {
  const owner = new Client({ ...config, database: 'postgres', user: 'postgres', password: credentials.postgres });
  await owner.connect();
  try {
    const { rows: [server] } = await owner.query("SELECT current_setting('data_directory') AS path, host(inet_server_addr()) AS host");
    const canonical = path => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
    if (server.host !== host || canonical(server.path) !== canonical(cluster)) throw Error('Cluster PostgreSQL local não confirmado.');
    for (const role of roles) {
      if ((await owner.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount) continue;
      const { rows: [{ sql }] } = await owner.query(
        'SELECT format($sql$CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD %L$sql$, $1::text, $2::text) AS sql',
        [role, credentials[role]]);
      await owner.query(sql);
    }
    if (!(await owner.query('SELECT 1 FROM pg_database WHERE datname=$1', [database])).rowCount) {
      await owner.query('CREATE DATABASE revisao_homologacao_local');
    }
  } finally {
    await owner.end();
  }
  const client = new Client({ ...config, user: 'postgres', password: credentials.postgres });
  await client.connect();
  try {
    const { runMigrations } = require('../db/migrate');
    const { seedLocal } = require('./local-demo-seed');
    const { applied, total } = await runMigrations({ client });
    console.log('[local] PostgreSQL 17 · ' + total + ' migrations (' + applied.length + ' novas).');
    if (await seedLocal(client)) console.log('[local] Dados de demonstração criados.');
  } finally {
    await client.end();
  }
}

async function main() {
  if (process.env.NODE_ENV === 'production') throw Error('O ambiente de demonstração não pode rodar em produção.');
  if (!Number.isInteger(defaultPort) || defaultPort < 1024 || defaultPort > 65535) throw Error('REVISAO_LOCAL_PORT deve estar entre 1024 e 65535.');
  if (process.argv.includes('--stop')) {
    if (!(await exists(join(cluster, 'postmaster.pid')))) {
      console.log('[local] A instância está parada.');
      return;
    }
    const { port } = JSON.parse(await readFile(endpointFile, 'utf8'));
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Porta local inválida.');
    const origin = 'http://' + host + ':' + port;
    const credentials = JSON.parse(await readFile(stateFile, 'utf8'));
    const response = await fetch(origin + '/_local/stop', {
      method: 'POST', headers: { Origin: origin, 'X-Revisao-Local-Control': credentials.control }
    });
    if (!response.ok) throw Error('A instância local recusou o encerramento.');
    for (let attempt = 0; attempt < 100; attempt++) {
      if (!(await exists(join(cluster, 'postmaster.pid')))) {
        console.log('[local] Aplicação e PostgreSQL parados.');
        return;
      }
      await new Promise(done => setTimeout(done, 200));
    }
    throw Error('PostgreSQL ainda está finalizando.');
  }
  for (const name of Object.keys(process.env)) {
    if (/^(DATABASE_URL$|PG|DB_|AUTH_|ADMIN_|BILLING_|GOOGLE_|MP_|ALLOW_LEGACY_UID$)|(?:TOKEN|PASSWORD|SECRET|API_KEY)$/i.test(name)) delete process.env[name];
  }
  const port = await freePort(defaultPort).catch(error => {
    if (error.code !== 'EADDRINUSE') throw error;
    return freePort();
  });
  const origin = 'http://' + host + ':' + port;
  await ensureDependencies();
  await run(process.execPath, [join(root, 'scripts/build-saas-glass.mjs')], { cwd: root, windowsHide: true });
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const embeddedEntry = pathToFileURL(require.resolve('embedded-postgres'));
  const { default: binaries } = await import(new URL('./binary.js', embeddedEntry));
  const { pg_ctl: pgCtl } = await binaries();
  const credentials = await instance();
  const pgPort = await freePort();
  const pg = new EmbeddedPostgres({ databaseDir: cluster, user: 'postgres', password: credentials.postgres,
    port: pgPort, persistent: true, authMethod: 'scram-sha-256', autoRehydrateSymlinks: true,
    initdbFlags: ['--locale=C', '--encoding=UTF8'], onLog: () => {} });
  const { Client } = require('pg');
  const { createServer, checkDatabase } = require('../server');
  const { localDemo } = require('./local-demo-http');
  let started = false;
  let stopping;
  const server = createServer(localDemo({ origin, control: credentials.control, stop }));
  server.on('error', error => console.error('[local]', error.code || error.message));

  function stop() {
    stopping ??= (async () => {
      if (server.listening) await new Promise(done => server.close(done));
      await require('../lib/db').closePool();
      if (started) await controlPostgres(pgCtl, ['-D', cluster, '-m', 'fast', '-w', 'stop']);
    })();
    return stopping;
  }
  try {
    if (!(await exists(join(cluster, 'PG_VERSION')))) await pg.initialise();
    await controlPostgres(pgCtl, ['-D', cluster, '-l', join(local, 'postgres.log'), '-o',
      '-h ' + host + ' -p ' + pgPort + ' -c unix_socket_directories=', '-w', 'start']);
    started = true;
    const config = { host, port: pgPort, database, connectionTimeoutMillis: 3000 };
    await prepareDatabase(Client, config, credentials);
    Object.assign(process.env, {
      NODE_ENV: 'development', APP_ORIGIN: origin, AUTH_ALLOW_INSECURE_LOCALHOST: 'true',
      GOOGLE_CLIENT_ID: 'revisao-local.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'somente-local',
      REVISAO_SAAS_DB_CONFIRMED: 'true', ADMIN_ENABLED: 'true', MP_ENABLED: 'false', MP_LIVE_CONFIRMED: 'false',
      PGHOST: host, PGPORT: String(pgPort), PGDATABASE: database, PGUSER: 'revisao_app',
      PGPASSWORD: credentials.revisao_app, AUTH_PGPASSWORD: credentials.revisao_auth,
      ADMIN_PGPASSWORD: credentials.revisao_admin, BILLING_PGPASSWORD: credentials.revisao_billing
    });
    await checkDatabase();
    await new Promise((done, fail) => {
      server.once('error', fail);
      server.listen(port, host, done);
    });
    await writeFile(endpointFile, JSON.stringify({ port }), { mode: 0o600 });
    if (!(await fetch(origin + '/healthz')).ok || !(await fetch(origin)).ok) throw Error('A aplicação não respondeu na porta local.');
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, () => stop().catch(error => {
        console.error('[local] Falha ao parar:', error.message);
        process.exitCode = 1;
      }));
    }
    console.log('[local] ' + origin + ' · perfis em ' + origin + '/perfis · painel em ' + origin + '/admin');
    console.log('[local] Pare com Ctrl+C ou npm run dev:local -- --stop. Reinicie com npm run dev:local.');
  } catch (error) {
    await stop();
    throw error;
  }
}

main().catch(error => {
  const message = error.code === 'EADDRINUSE' ? 'A porta local passou a ser usada por outro processo.' : (error.code || error.message);
  console.error('[local] ' + (message || 'Falha na inicialização. Consulte .revisao-local/postgres.log.'));
  process.exitCode = 1;
});
