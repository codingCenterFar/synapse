// Exercise only the pure config loader and inspect the deployment artifacts.
// No Windows command is launched and no scheduler or OS settings are changed.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { stationEnvironment } from './station-start.mjs';

const root = 'D:\\Synapse\\Synapse-Windows-x64-Station';
const file = 'D:\\SynapsePrivate\\station.json';
const token = randomUUID();
const input = { SYNAPSE_STATION_DIR: 'D:\\SynapsePrivate\\Data', SYNAPSE_STATION_TOKEN: token };
const read = (extra = {}, path = file) =>
  stationEnvironment(JSON.stringify({ ...input, ...extra }), root, path);

test('startup accepts only dedicated external paths, private strings and named structured fields', () => {
  const models = [{ id: 'S1', provider: 'local' }];
  const fields = { rows: 'data', metric: 'measurement' };
  const env = read({
    SYNAPSE_STATION_MODELS: models,
    SYNAPSE_ACCS_RESULT_FIELDS: fields,
    SYNAPSE_STATION_KEY_SERVICE: randomUUID(),
    SYNAPSE_PORT: '5188',
    SYNAPSE_ORIGIN: 'https://portal.intra.invalid',
    SYNAPSE_LLM_ALLOWED_URLS: 'https://models.intra.invalid/v1',
  });
  assert.equal(Object.getPrototypeOf(env), null);
  assert.equal(env.SYNAPSE_STATION_ENABLED, '1');
  assert.equal(env.SYNAPSE_NO_OPEN, '1');
  assert.equal(env.SYNAPSE_LLM_ALLOW_CLOUD, '0');
  assert.ok(env.SYNAPSE_STATION_TOKEN === token);
  assert.deepEqual(JSON.parse(env.SYNAPSE_STATION_MODELS), models);
  assert.deepEqual(JSON.parse(env.SYNAPSE_ACCS_RESULT_FIELDS), fields);
  assert.equal(
    read({ SYNAPSE_STATION_DIR: input.SYNAPSE_STATION_DIR + '\\' }).SYNAPSE_STATION_DIR,
    input.SYNAPSE_STATION_DIR,
  );
  assert.ok(read({ SYNAPSE_STATION_MODELS_FILE: 'E:\\其他目录\\模型.json' }));
  assert.ok(stationEnvironment('\ufeff' + JSON.stringify(input), root, file));
  for (const length of [32, 256]) assert.ok(read({ SYNAPSE_STATION_TOKEN: 'X'.repeat(length) }));
});

test('deployment rejects inherited shell options, mixed storage or cleartext diagnostics', () => {
  const fail = (e) => e.message === 'Station configuration is invalid.' && !e.message.includes(token);
  for (const dir of [
    '.',
    '../relative',
    '\\\\host\\share',
    'D:\\',
    root,
    'D:\\Synapse',
    root.toLowerCase() + '\\Data',
    'D:\\SynapsePrivate',
    'C:\\A\\..\\other',
    'D:\\invalid:alternate',
    'D:\\folder\\NUL',
    'D:\\folder\\file.',
  ]) {
    assert.throws(() => read({ SYNAPSE_STATION_DIR: dir }), fail);
  }
  for (const path of [root + '\\credentials.json', 'D:\\SynapsePrivate\\Data\\config.json', 'station.json']) {
    assert.throws(() => read({}, path), fail);
  }
  for (const invalid of [
    { NODE_OPTIONS: '--invalid' },
    { PATH: 'bad' },
    { SYNAPSE_STATION_ENABLED: '0' },
    { SYNAPSE_STATION_MODELS: [], SYNAPSE_STATION_MODELS_FILE: 'E:\\dir\\models.json' },
    { SYNAPSE_STATION_MODELS_FILE: root + '\\models.json' },
    { SYNAPSE_LLM_PROVIDER: 'deepseek-cloud' },
    { SYNAPSE_LLM_ALLOW_CLOUD: '1' },
    { SYNAPSE_STATION_TOKEN: 'X'.repeat(31) },
    { SYNAPSE_STATION_TOKEN: 'X'.repeat(257) },
    { SYNAPSE_STATION_TOKEN: token + ' ' },
    { SYNAPSE_STATION_TOKEN: token + '\n' },
    { SYNAPSE_STATION_TOKEN: undefined },
    { SYNAPSE_STATION_TOKEN: ['secret'] },
  ]) {
    assert.throws(() => read(invalid), fail);
  }
  assert.throws(() => stationEnvironment('{"value":"' + token, root, file), fail);
});

test('scheduled action references the package root and a private path, never a token or a shell command', async () => {
  const ps = await readFile(new URL('station.ps1', import.meta.url), 'utf8');
  assert.match(ps, /\$Action = 'Status'/);
  assert.match(
    ps,
    /New-ScheduledTaskAction -Execute \$Node -Argument \$ArgsForNode -WorkingDirectory \$Root/,
  );
  assert.match(ps, /\$ArgsForNode = [^\r\n]*\$Launcher[^\r\n]*\$ConfigPath/);
  assert.match(ps, /New-ScheduledTaskTrigger -AtStartup/);
  assert.match(ps, /-RestartCount 30 -RestartInterval/);
  assert.match(ps, /S-1-5-19/);
  assert.match(ps, /station-kernel\.mjs/);
  assert.doesNotMatch(
    ps,
    /ExecutionPolicy\s+Bypass|Invoke-Expression|Remove-Item|\$ArgsForNode = [^\r\n]*TOKEN/i,
  );
});

test('campaign enablement and a per-draft cap can be provided in protected external JSON',()=>{
 const env=read({SYNAPSE_STATION_CAMPAIGN_ENABLED:'1',SYNAPSE_STATION_ROUND_CAP_CENTS:'12500'});
 assert.equal(env.SYNAPSE_STATION_CAMPAIGN_ENABLED,'1');
 assert.equal(env.SYNAPSE_STATION_ROUND_CAP_CENTS,'12500');
});

test('direction discovery requires an explicit configuration string on Windows', () => {
  assert.equal(read().SYNAPSE_STATION_PROGRAM_ENABLED, undefined);
  assert.equal(read({ SYNAPSE_STATION_PROGRAM_ENABLED: '1' }).SYNAPSE_STATION_PROGRAM_ENABLED, '1');
  assert.throws(() => read({ SYNAPSE_STATION_PROGRAM_ENABLED: true }));
});
