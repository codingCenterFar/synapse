import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createWorkbenchStore } from './workbench-store.mjs';
import { createWorkbenchHandler } from './workbench.mjs';
import { runWorkbenchCritique } from './workbench-critique.mjs';
import { runWorkbenchBatchCommand } from './workbench-batch.mjs';
import { createPythonPool } from './python-pool.mjs';

function mockReq({ method = 'GET', url = '/', headers = {}, body = '' }) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.headers = { host: '127.0.0.1:5188', ...headers };
  req.socket = { remoteAddress: '127.0.0.1' };
  req.setEncoding = () => {};
  req[Symbol.asyncIterator] = async function* () {
    if (body) yield body;
  };
  return req;
}

function mockRes() {
  const res = new EventEmitter();
  res.statusCode = 200;
  res.headers = {};
  res.body = '';
  res.writableEnded = false;
  res.destroyed = false;
  res.setHeader = (k, v) => {
    res.headers[k.toLowerCase()] = v;
  };
  res.end = (chunk = '') => {
    res.body += chunk;
    res.writableEnded = true;
    res.emit('close');
  };
  return res;
}

test('workbench SQLite repository persists, updates, tracks revisions, and deletes workspaces', () => {
  const store = createWorkbenchStore(':memory:');
  try {
    assert.equal(store.driver, 'sqlite');
    assert.deepEqual(store.list(), []);

    const sample = {
      id: 'wb-demo-1',
      name: '阿司匹林推演',
      updatedAt: '2026-12-23T10:00:00Z',
      targets: [{ id: 't1', name: '阿司匹林' }],
      activeBranchId: 'base-t1',
      branches: { 'base-t1': { id: 'base-t1', isBaseline: true } },
    };

    const meta = store.upsert(sample, '首次保存');
    assert.equal(meta.id, 'wb-demo-1');
    assert.equal(meta.targetCount, 1);
    assert.equal(meta.branchCount, 1);

    const loaded = store.get('wb-demo-1');
    assert.equal(loaded.name, '阿司匹林推演');
    assert.equal(store.revisions('wb-demo-1').length, 1);
    assert.equal(store.list().length, 1);

    assert.throws(() => store.upsert({ id: '../bad', name: 'bad' }), /无效/);
    assert.equal(store.remove('wb-demo-1'), true);
    assert.equal(store.get('wb-demo-1'), null);
  } finally {
    store.close();
  }
});

test('workbench HTTP handler serves health, workspace CRUD, and warm RDKit precheck', async () => {
  const store = createWorkbenchStore(':memory:');
  const serverDir = resolve(process.cwd(), 'server');
  const python = resolve(serverDir, '.retro', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const script = resolve(serverDir, 'retro/precheck.py');
  const hasRealRdkit = existsSync(python) && existsSync(script);

  const pool = hasRealRdkit
    ? createPythonPool({
        command: python,
        args: ['-B', '-X', 'utf8', '-u', script, '--daemon'],
        cwd: serverDir,
        maxWorkers: 1,
        idleMs: 10_000,
        timeoutMs: 8_000,
      })
    : {
        async run() {
          return { ok: true, engine: 'rdkit', elapsedMs: 1, issues: [], pgReactionIds: [] };
        },
        close() {},
      };

  const handler = createWorkbenchHandler({
    pool,
    store,
    trustedOrigin: undefined,
    rdkitReady: () => true,
  });

  try {
    // 1. Health endpoint
    const hRes = mockRes();
    await handler(mockReq({ method: 'GET', url: '/__synapse/workbench/health' }), hRes, () => {});
    assert.equal(hRes.statusCode, 200);
    const health = JSON.parse(hRes.body);
    assert.equal(health.ok, true);
    assert.equal(health.storage, 'sqlite');

    // 2. PUT & GET workspace
    const ws = {
      id: 'wb-test-01',
      name: '测试工作区',
      updatedAt: '2026-12-23T12:00:00Z',
      targets: [],
      activeBranchId: 'br-1',
      branches: { 'br-1': {} },
    };
    const putRes = mockRes();
    await handler(
      mockReq({
        method: 'PUT',
        url: '/__synapse/workbench/workspaces/wb-test-01',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5188' },
        body: JSON.stringify({ workspace: ws, summary: '创建分支' }),
      }),
      putRes,
      () => {},
    );
    assert.equal(putRes.statusCode, 200);

    const getRes = mockRes();
    await handler(
      mockReq({ method: 'GET', url: '/__synapse/workbench/workspaces/wb-test-01' }),
      getRes,
      () => {},
    );
    assert.equal(getRes.statusCode, 200);
    assert.equal(JSON.parse(getRes.body).workspace.name, '测试工作区');

    // 3. POST precheck (warm RDKit worker if installed)
    const preBody = JSON.stringify({
      molecules: [
        { id: 'm1', name: '水杨酸', smiles: 'O=C(O)c1ccccc1O' },
        { id: 't1', name: '阿司匹林', smiles: 'CC(=O)Oc1ccccc1C(=O)O' },
      ],
      reactions: [
        {
          id: 'r1',
          name: '乙酰化',
          inputIds: ['m1'],
          outputId: 't1',
          status: 'valid',
          conditions: { reagents: 'Grignard MgBr' },
        },
      ],
      blacklist: [],
    });
    const pRes = mockRes();
    await handler(
      mockReq({
        method: 'POST',
        url: '/__synapse/workbench/precheck',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5188' },
        body: preBody,
      }),
      pRes,
      () => {},
    );
    assert.equal(pRes.statusCode, 200);
    const preData = JSON.parse(pRes.body);
    assert.equal(preData.ok, true);
    if (hasRealRdkit) {
      assert.ok(preData.issues.some((i) => i.category === 'fg-conflict'));
    }

    // 4. POST /critique via handler (heuristic fallback when no enterprise LLM configured)
    const critRes = mockRes();
    await handler(
      mockReq({
        method: 'POST',
        url: '/__synapse/workbench/critique',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5188' },
        body: JSON.stringify({
          targetName: '阿司匹林',
          scale: 'kg',
          ledger: { totalSteps: 3, lls: 3, convergenceIndex: 1, startingCount: 2, pgSteps: 1, pgRatio: 33 },
          molecules: [{ id: 'm1', name: '水杨酸', smiles: 'O=C(O)c1ccccc1O', role: 'starting' }],
          reactions: [{ id: 'r1', name: '乙酰化', inputIds: ['m1'], outputId: 't1', status: 'valid', estimatedSteps: 1, conditions: {} }],
          issues: [],
          scaleAlerts: [{ rule: 'chromatography', severity: 'error', reactionId: 'r1', title: '依赖柱层析', detail: '不适合公斤级' }],
        }),
      }),
      critRes,
      () => {},
    );
    assert.equal(critRes.statusCode, 200);
    const critData = JSON.parse(critRes.body);
    assert.equal(critData.ok, true);
    assert.equal(critData.critiques.length, 4);
    const dims = new Set(critData.critiques.map((c) => c.dimension));
    assert.deepEqual(dims, new Set(['convergence', 'selectivity', 'protecting_groups', 'workup']));

    // 5. F6.4 Favorites SQLite CRUD via HTTP handler
    const favPost = mockRes();
    await handler(
      mockReq({
        method: 'POST',
        url: '/__synapse/workbench/favorites',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5188' },
        body: JSON.stringify({
          id: 'fav-suzuki-1',
          name: 'Suzuki 偶联标准条件',
          category: 'reaction',
          conditions: { catalyst: 'Pd(OAc)2', ligand: 'XPhos', solvent: 'EtOH/H2O', purification: '重结晶' },
        }),
      }),
      favPost,
      () => {},
    );
    assert.equal(favPost.statusCode, 200);

    const favList = mockRes();
    await handler(mockReq({ method: 'GET', url: '/__synapse/workbench/favorites' }), favList, () => {});
    assert.equal(favList.statusCode, 200);
    assert.equal(JSON.parse(favList.body).favorites.length, 1);

    const favDel = mockRes();
    await handler(
      mockReq({
        method: 'DELETE',
        url: '/__synapse/workbench/favorites/fav-suzuki-1',
        headers: { origin: 'http://127.0.0.1:5188' },
      }),
      favDel,
      () => {},
    );
    assert.equal(favDel.statusCode, 200);
    assert.equal(store.listFavorites().length, 0);

    // 6. F3.3 Global Batch Command via HTTP handler
    const batRes = mockRes();
    await handler(
      mockReq({
        method: 'POST',
        url: '/__synapse/workbench/batch-command',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5188' },
        body: JSON.stringify({
          instruction: '标出所有含钯催化步骤并给无钯替代建议',
          scale: 'kg',
          molecules: [{ id: 'm1', name: '溴苯', smiles: 'Brc1ccccc1' }],
          reactions: [
            { id: 'r_pd', name: 'Suzuki 偶联', inputIds: ['m1'], outputId: 'm1', status: 'valid', conditions: { catalyst: 'Pd(PPh3)4', solvent: 'THF' } },
            { id: 'r_clean', name: '酯水解', inputIds: ['m1'], outputId: 'm1', status: 'valid', conditions: { reagents: 'NaOH', solvent: 'EtOH' } },
          ],
          issues: [],
          scaleAlerts: [],
        }),
      }),
      batRes,
      () => {},
    );
    assert.equal(batRes.statusCode, 200);
    const batData = JSON.parse(batRes.body);
    assert.equal(batData.ok, true);
    assert.deepEqual(batData.matchedReactionIds, ['r_pd']);
    assert.ok(batData.suggestions[0].patchConditions.catalyst.includes('Ni'));

    // 7. Portfolio Scenario Snapshots SQLite CRUD via HTTP handler
    const snapId = 'scen-snap-001';
    const snapPost = mockRes();
    await handler(
      mockReq({
        method: 'POST',
        url: '/__synapse/workbench/scenarios',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5188' },
        body: JSON.stringify({
          id: snapId,
          createdAt: '2026-12-24T12:00:00Z',
          title: '四目标集约共用方案',
          note: '乙酸酐已备货优先',
          fingerprint: 'fp-1',
          ids: ['preset:aspirin', 'preset:paracetamol'],
          targets: ['阿司匹林', '对乙酰氨基酚'],
          rules: { limit: null, conditions: [], pins: [], objective: 'consolidate' },
          summary: '覆盖 2/2 个目标',
          report: '# 报告',
        }),
      }),
      snapPost,
      () => {},
    );
    assert.equal(snapPost.statusCode, 200);
    assert.equal(JSON.parse(snapPost.body).ok, true);

    const snapList = mockRes();
    await handler(
      mockReq({ method: 'GET', url: '/__synapse/workbench/scenarios' }),
      snapList,
      () => {},
    );
    assert.equal(snapList.statusCode, 200);
    const snapPayload = JSON.parse(snapList.body);
    assert.equal(snapPayload.storage, 'sqlite');
    assert.equal(snapPayload.snapshots.length, 1);
    assert.equal(snapPayload.snapshots[0].title, '四目标集约共用方案');

    const snapDel = mockRes();
    await handler(
      mockReq({
        method: 'DELETE',
        url: `/__synapse/workbench/scenarios/${snapId}`,
        headers: { origin: 'http://127.0.0.1:5188' },
      }),
      snapDel,
      () => {},
    );
    assert.equal(snapDel.statusCode, 200);
    assert.equal(store.listScenarios().length, 0);
  } finally {
    pool.close();
    store.close();
  }
});

test('workbench critique validates LLM JSON output and strips hallucinated node/reaction IDs', async () => {
  const result = await runWorkbenchCritique(
    {
      targetName: '测试分子',
      scale: 'kg',
      ledger: { totalSteps: 2, lls: 2, convergenceIndex: 1, startingCount: 2, pgRatio: 0 },
      molecules: [{ id: 'm_real', name: '原料', smiles: 'CCO', role: 'starting' }],
      reactions: [{ id: 'r_real', name: '氧化', inputIds: ['m_real'], outputId: 'm_real', status: 'valid', estimatedSteps: 1, conditions: {} }],
      issues: [],
      scaleAlerts: [],
    },
    {
      env: {
        SYNAPSE_LLM_PROVIDER: 'compatible',
        SYNAPSE_LLM_BASE_URL: 'http://127.0.0.1:8000/v1',
        SYNAPSE_LLM_MODEL: 'qwen-chem-32b',
      },
      async completionImpl() {
        return JSON.stringify({
          critiques: [
            {
              dimension: 'workup',
              severity: 'warn',
              title: '避免柱层析',
              rationale: '公斤级后处理成本高',
              suggestion: '改为重结晶',
              targetReactionId: 'r_real',
              targetNodeId: 'hallucinated_id',
            },
          ],
        });
      },
    },
  );
  assert.equal(result.engine, 'llm');
  assert.equal(result.model, 'qwen-chem-32b');
  assert.equal(result.critiques.length, 1);
  assert.equal(result.critiques[0].targetReactionId, 'r_real');
  assert.equal(result.critiques[0].targetNodeId, undefined);
});

test('batch command strips hallucinated LLM IDs and preserves valid matches', async () => {
  const res = await runWorkbenchBatchCommand(
    {
      instruction: '找出含钯催化并给无钯方案',
      scale: 'kg',
      molecules: [{ id: 'm1', name: '原料', smiles: 'CCO' }],
      reactions: [{ id: 'r1', name: '偶联', inputIds: ['m1'], outputId: 'm1', status: 'valid', conditions: { catalyst: 'Pd(OAc)2' } }],
    },
    {
      env: {
        SYNAPSE_LLM_PROVIDER: 'compatible',
        SYNAPSE_LLM_BASE_URL: 'http://127.0.0.1:8000/v1',
        SYNAPSE_LLM_MODEL: 'qwen-chem',
      },
      async completionImpl() {
        return JSON.stringify({
          summary: '命中 1 处钯催化',
          suggestions: [
            { targetReactionId: 'r1', title: '替换为镍催化', currentSummary: 'Pd(OAc)2', alternativeSuggestion: '尝试 NiCl2/dtbbpy' },
            { targetReactionId: 'fake_rxn', title: '幻觉条目', currentSummary: 'x', alternativeSuggestion: 'y' },
          ],
        });
      },
    },
  );
  assert.equal(res.engine, 'llm');
  assert.equal(res.suggestions.length, 1);
  assert.equal(res.suggestions[0].targetReactionId, 'r1');
});
