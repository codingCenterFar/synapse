// The Windows task launches this process directly. No service token appears
// in the scheduler definition or process command line, and no shell remains
// running as a parent after startup.
import { spawnSync } from 'node:child_process';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireRuntime, verifyPack } from '../verify-pack.mjs';

const maxConfig = 128 * 1024;
const jsonFields = new Set([
  'SYNAPSE_STATION_MODELS',
  'SYNAPSE_ACCS_RESULT_FIELDS',
  'SYNAPSE_ACCS_FORECAST_FIELDS',
]);
const allowed = new Set([
  'SYNAPSE_STATION_ENABLED',
  'SYNAPSE_STATION_DIR',
  'SYNAPSE_STATION_TOKEN',
  'SYNAPSE_STATION_MODELS_FILE',
  'SYNAPSE_STATION_APPROVER_TOKEN',
  'SYNAPSE_STATION_PROGRAM_ENABLED',
  'SYNAPSE_STATION_SEMINAR_ENABLED',
  'SYNAPSE_STATION_CAMPAIGN_ENABLED',
  'SYNAPSE_STATION_ROUND_CAP_CENTS',
  'SYNAPSE_STATION_SUBMIT_ENABLED',
  'SYNAPSE_STATION_SUBMIT_TOKEN',
  'SYNAPSE_STATION_SUBMIT_PATH',
  'SYNAPSE_STATION_SUBMIT_LOOKUP_PATH',
  'SYNAPSE_STATION_SUBMIT_TIMEOUT_MS',
  'SYNAPSE_STATION_WEBHOOK_URL',
  'SYNAPSE_STATION_WEBHOOK_TOKEN',
  'SYNAPSE_STATION_WEBHOOK_ORIGIN',
  'SYNAPSE_PORT',
  'SYNAPSE_ORIGIN',
  'SYNAPSE_NO_OPEN',
  'SYNAPSE_ACCS_ORIGIN',
  'SYNAPSE_ACCS_TOKEN',
  'SYNAPSE_ACCS_AUTH_SCHEME',
  'SYNAPSE_ACCS_TIMEOUT_MS',
  'SYNAPSE_ACCS_ALLOW_ANONYMOUS',
  'SYNAPSE_ACCS_COMPLETED_STATUSES',
  'SYNAPSE_ACCS_UTC_OFFSET',
  'SYNAPSE_ACCS_RESULT_PATH',
  'SYNAPSE_LLM_PROVIDER',
  'SYNAPSE_LLM_MODEL',
  'SYNAPSE_LLM_BASE_URL',
  'SYNAPSE_LLM_API_KEY',
  'SYNAPSE_LLM_ALLOWED_URLS',
  'SYNAPSE_LLM_ALLOW_CLOUD',
  'SYNAPSE_ROUTE_API_URL',
  'SYNAPSE_ROUTE_API_KEY',
  'SYNAPSE_ROUTE_API_TOKEN',
  'SYNAPSE_ROUTE_TIMEOUT_MS',
  ...jsonFields,
]);

function ensure(ok) {
  if (!ok) throw Error('Station configuration is invalid.');
}

function fixedPath(raw) {
  ensure(typeof raw === 'string' && /^[A-Za-z]:[\\/]/.test(raw));
  const parts = raw.slice(3).split(/[\\/]/);
  ensure(
    parts.every(
      (s) =>
        s &&
        !/[. ]$/.test(s) &&
        !/[\x00-\x1f<>:"|?*]/.test(s) &&
        !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s),
    ),
  );
  return win32.normalize(raw);
}
function inside(directory, path) {
  const rel = win32.relative(directory, path);
  return !win32.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..\\');
}

// The config is a JSON map, not a shell script or an arbitrary environment
// loader. Paths into the package, its parent directories and the database
// itself cannot be used to hold the administrator's configuration.
export function stationEnvironment(data, root, config) {
  try {
    ensure(typeof data === 'string' && Buffer.byteLength(data) <= maxConfig);
    const fields = JSON.parse(data.replace(/^\uFEFF/, ''));
    ensure(fields && typeof fields === 'object' && !Array.isArray(fields));
    const env = Object.create(null);
    for (const [key, raw] of Object.entries(fields)) {
      ensure(allowed.has(key) || /^SYNAPSE_STATION_KEY_[A-Z0-9_]{1,80}$/.test(key));
      const value = jsonFields.has(key) && raw && typeof raw === 'object' ? JSON.stringify(raw) : raw;
      ensure(typeof value === 'string' && !/[\x00-\x1f]/.test(value) && value.length < 32767);
      env[key] = value;
    }
    ensure(env.SYNAPSE_STATION_ENABLED === undefined || env.SYNAPSE_STATION_ENABLED === '1');
    ensure(env.SYNAPSE_STATION_TOKEN && /^[!-~]{32,256}$/.test(env.SYNAPSE_STATION_TOKEN));
    ensure(!(env.SYNAPSE_STATION_MODELS && env.SYNAPSE_STATION_MODELS_FILE));
    ensure(env.SYNAPSE_LLM_ALLOW_CLOUD === undefined || env.SYNAPSE_LLM_ALLOW_CLOUD === '0');
    ensure(env.SYNAPSE_LLM_PROVIDER?.trim().toLowerCase() !== 'deepseek-cloud');
    const dir = fixedPath(env.SYNAPSE_STATION_DIR?.replace(/[\\/]+$/, ''));
    const cfg = fixedPath(config);
    ensure(!inside(root, dir) && !inside(dir, root) && !inside(root, cfg) && !inside(dir, cfg));
    env.SYNAPSE_STATION_DIR = dir;
    if (env.SYNAPSE_STATION_MODELS_FILE !== undefined) {
      const path = fixedPath(env.SYNAPSE_STATION_MODELS_FILE);
      ensure(!inside(root, path) && !inside(dir, path) && !inside(cfg, path));
      env.SYNAPSE_STATION_MODELS_FILE = path;
    }
    env.SYNAPSE_NO_OPEN = '1';
    env.SYNAPSE_STATION_ENABLED = '1';
    env.SYNAPSE_LLM_ALLOW_CLOUD = '0';
    return env;
  } catch {
    // Native parser diagnostics can contain the secret or part of the file.
    throw Error('Station configuration is invalid.');
  }
}

async function requirePlain(path, folder) {
  const info = await lstat(path);
  ensure(!info.isSymbolicLink() && (folder ? info.isDirectory() : info.isFile()));
  ensure((await realpath(path)).toLowerCase() === path.toLowerCase());
  return info;
}
async function launch() {
  ensure(process.platform === 'win32' && process.arch === 'x64' && process.argv.length === 3);
  const root = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
  const config = fixedPath(process.argv[2]);
  process.chdir(root);
  const manifest = await readFile(join(root, 'SHA256SUMS'), 'utf8');
  requireRuntime(
    manifest
      .trimEnd()
      .split(/\r?\n/)
      .map((row) => row.slice(66)),
  );
  await verifyPack(root);
  // Repeat the ACL check at every reboot; installation-time permissions can
  // change later. Never pass the parsed config as command-line arguments.
  const ps = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const check = spawnSync(
    ps,
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-File',
      join(root, 'server', 'station-release', 'station.ps1'),
      '-Action',
      'Check',
      '-Config',
      config,
    ],
    { stdio: 'ignore', windowsHide: true, timeout: 30000 },
  );
  ensure(check.status === 0 && !check.error);
  ensure((await requirePlain(config, false)).size <= maxConfig);
  const env = stationEnvironment(
    new TextDecoder('utf-8', { fatal: true }).decode(await readFile(config)),
    root,
    config,
  );
  await requirePlain(env.SYNAPSE_STATION_DIR, true);
  if (env.SYNAPSE_STATION_MODELS_FILE) await requirePlain(env.SYNAPSE_STATION_MODELS_FILE, false);
  for (const name of Object.keys(process.env)) {
    if (/^(?:SYNAPSE_|PYTHONHOME$|PYTHONPATH$|NODE_OPTIONS$|NODE_PATH$)/i.test(name))
      delete process.env[name];
  }
  process.env.PYTHONNOUSERSITE = '1';
  process.env.PATH = [
    join(root, 'bin'),
    join(root, 'server', '.retro', 'Scripts'),
    join(process.env.SystemRoot, 'System32'),
    process.env.SystemRoot,
  ].join(';');
  Object.assign(process.env, env);
  await import('../intranet.mjs');
}
if (import.meta.main)
  launch().catch(() => {
    console.error(
      'Station startup failed. Check the offline package, task permissions and external configuration.',
    );
    process.exitCode = 1;
  });
