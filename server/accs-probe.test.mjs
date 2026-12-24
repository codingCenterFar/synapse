import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  diagnoseMonitorPayloads,
  diagnoseReceiptSample,
  inspectConfiguration,
  runLiveReadOnlyProbe,
  runSampleProbe,
} from './accs-probe.mjs';

describe('accs-probe static configuration inspection', () => {
  it('reports safe defaults with zero errors when unconfigured', () => {
    const res = inspectConfiguration({});
    assert.equal(res.summary.accsConfigured, false);
    assert.equal(res.summary.monitorConfigured, false);
    assert.equal(res.summary.submitConfigured, false);
    assert.equal(res.summary.errorCount, 0);
  });

  it('pinpoints invalid result paths, sensitive field mappings, and reused submit tokens', () => {
    const sharedSecret = 'super-secret-token-value-12345';
    const res = inspectConfiguration({
      SYNAPSE_ACCS_ORIGIN: 'http://accs.internal.example',
      SYNAPSE_ACCS_TOKEN: sharedSecret,
      SYNAPSE_ACCS_RESULT_PATH: '/base-api/experiment/execute/?id={id}',
      SYNAPSE_ACCS_RESULT_FIELDS: JSON.stringify({ value: 'user_token.val', unit: 'sample.unit' }),
      SYNAPSE_STATION_SUBMIT_ENABLED: '1',
      SYNAPSE_STATION_SUBMIT_TOKEN: sharedSecret,
      SYNAPSE_STATION_SUBMIT_PATH: '/base-api/experiment/run_drafts/',
      SYNAPSE_STATION_SUBMIT_LOOKUP_PATH: '/base-api/experiment/lookup/{key}/',
    });

    assert.equal(res.summary.submitConfigured, false);
    assert.ok(res.summary.errorCount >= 5);
    const byName = new Map(res.checks.map((c) => [`${c.scope}:${c.name}`, c]));
    assert.equal(byName.get('monitor:SYNAPSE_ACCS_RESULT_PATH').status, 'error');
    assert.equal(byName.get('monitor:SYNAPSE_ACCS_RESULT_FIELDS').status, 'error');
    assert.equal(byName.get('submit:gateway-origin-policy').status, 'error');
    assert.equal(byName.get('submit:SYNAPSE_STATION_SUBMIT_TOKEN').status, 'error');
    assert.equal(byName.get('submit:SYNAPSE_STATION_SUBMIT_PATH').status, 'error');
    assert.equal(byName.get('submit:SYNAPSE_STATION_SUBMIT_LOOKUP_PATH').status, 'error');
    // Ensure secret never appears anywhere in serialized diagnostic output
    assert.equal(JSON.stringify(res).includes(sharedSecret), false);
  });

  it('validates a complete, properly isolated enterprise configuration', () => {
    const res = inspectConfiguration({
      SYNAPSE_ACCS_ORIGIN: 'https://accs.internal.example',
      SYNAPSE_ACCS_TOKEN: 'read-only-token-abc',
      SYNAPSE_ACCS_RESULT_PATH: '/base-api/experiment/results/?experiment_id={id}',
      SYNAPSE_ACCS_RESULT_FIELDS: '{"rows":"measurements.items","value":"sample.value"}',
      SYNAPSE_ACCS_COMPLETED_STATUSES: 'COMPLETED,VERIFIED',
      SYNAPSE_ACCS_UTC_OFFSET: '+08:00',
      SYNAPSE_STATION_SUBMIT_ENABLED: '1',
      SYNAPSE_STATION_SUBMIT_TOKEN: 'draft-write-token-xyz',
      SYNAPSE_STATION_SUBMIT_PATH: '/base-api/experiment/drafts/',
      SYNAPSE_STATION_SUBMIT_LOOKUP_PATH: '/base-api/experiment/receipts/{key}/',
    });

    assert.equal(res.summary.accsConfigured, true);
    assert.equal(res.summary.monitorConfigured, true);
    assert.equal(res.summary.submitConfigured, true);
    assert.equal(res.summary.canLookupReceipt, true);
    assert.equal(res.summary.errorCount, 0);
    assert.ok(res.summary.submitIdentityPrefix.length === 12);
    assert.equal(JSON.stringify(res).includes('read-only-token-abc'), false);
    assert.equal(JSON.stringify(res).includes('draft-write-token-xyz'), false);
  });
});

describe('accs-probe offline sample diagnosis', () => {
  const baseEnv = {
    SYNAPSE_ACCS_RESULT_PATH: '/base-api/experiment/results/?experiment_id={id}',
    SYNAPSE_ACCS_COMPLETED_STATUSES: 'COMPLETED',
    SYNAPSE_ACCS_UTC_OFFSET: '+08:00',
  };

  it('accepts a valid completed detail + steps + results bundle via real accs middleware', async () => {
    const detail = {
      id: 7301,
      code: 'EX-TEST-7301',
      current_version: 2,
      batch_id: '402',
      status: 'COMPLETED',
      executed_at: '2024-07-20T03:30:00Z',
      completed_at: '2024-07-20T05:00:00Z',
      updated_at: '2024-07-20T05:05:00Z',
    };
    const steps = { success: true, total: 1, data: [{ id: 'st-1', name: '反应', code: 'ACT-1', status: 'COMPLETED' }] };
    const results = {
      success: true,
      total: 1,
      data: [
        {
          experiment_id: 7301,
          experiment_code: 'EX-TEST-7301',
          current_version: 2,
          batch_id: '402',
          id: 'OBS-7301',
          update_id: 'v1',
          metric: 'yield',
          unit: '%',
          value: 84.5,
          observed_at: '2024-07-20T04:25:00Z',
          updated_at: '2024-07-20T05:05:00Z',
        },
      ],
    };

    const res = await runSampleProbe({ env: baseEnv, experimentId: 7301, detail, steps, results });
    assert.equal(res.sample.monitor.status, 200);
    assert.equal(res.sample.monitor.snapshot.resultState, 'ready');
    assert.equal(res.sample.monitor.snapshot.results.length, 1);
    assert.equal(res.sample.findings.filter((f) => f.level === 'error').length, 0);
  });

  it('explains field-level mismatch causes without echoing sensitive values', async () => {
    const detail = {
      id: 7301,
      code: 'EX-TEST-7301',
      current_version: 2,
      batch_id: '402',
      status: 'COMPLETED',
      executed_at: '2024-07-20T03:30:00Z',
      completed_at: '2024-07-20T05:00:00Z',
      updated_at: '2024-07-20T05:05:00Z',
    };
    const steps = { success: true, total: 1, data: [{ id: 'st-1', name: '反应', code: 'ACT-1', status: 'RUNNING' }] };
    const results = {
      success: true,
      total: 1,
      data: [
        {
          experiment_id: 7301,
          experiment_code: 'EX-TEST-7301',
          current_version: 2,
          batch_id: 'WRONG-BATCH',
          id: 'OBS-1',
          update_id: 'v1',
          metric: 'yield',
          unit: 'pct',
          value: '84.5',
          observed_at: '2024-07-20T02:00:00Z',
          updated_at: '2024-07-20T01:00:00Z',
        },
      ],
    };

    const res = await runSampleProbe({ env: baseEnv, experimentId: 7301, detail, steps, results });
    assert.equal(res.sample.monitor.snapshot.resultState, 'mismatch');
    const reasons = res.sample.findings.map((f) => f.reason).join('\n');
    assert.match(reasons, /矛盾/);
    assert.match(reasons, /batch_id/);
    assert.match(reasons, /要求单位 "%"/);
    assert.match(reasons, /字符串数字不会自动转换/);
    assert.match(reasons, /updatedAt 早于 observedAt/);
    assert.match(reasons, /observedAt 早于实验 executed_at/);
  });

  it('flags unknown enterprise statuses and redacted sensitive strings safely', () => {
    const diag = diagnoseMonitorPayloads({
      experimentId: 10,
      detail: { id: 10, status: 'ARCHIVED_BY_QA', code: 'https://secret.corp/token=abc' },
      env: baseEnv,
    });
    assert.equal(diag.snapshotPreview.status, 'UNKNOWN');
    const text = JSON.stringify(diag);
    assert.equal(text.includes('secret.corp'), false);
    assert.match(text, /SYNAPSE_ACCS_COMPLETED_STATUSES/);
  });
});

describe('accs-probe draft receipt contract check', () => {
  const key = '9baa8910-906f-4b73-80d4-86c498a91a72';

  it('validates conforming created and rejected receipts', () => {
    const ok = diagnoseReceiptSample(
      JSON.stringify({
        success: true,
        request_id: key,
        data: { id: 7302, code: 'EX-TEST-7302', current_version: 1, status: 'DRAFT' },
      }),
      key,
    );
    assert.equal(ok.valid, true);
    assert.equal(ok.kind, 'created');

    const rej = diagnoseReceiptSample(JSON.stringify({ success: false, request_id: key, rejected: true }), key);
    assert.equal(rej.valid, true);
    assert.equal(rej.kind, 'rejected');
  });

  it('rejects non-DRAFT status, duplicate JSON keys, and extra fields', () => {
    const badStatus = diagnoseReceiptSample(
      JSON.stringify({
        success: true,
        request_id: key,
        data: { id: 7302, code: 'EX-TEST-7302', current_version: 1, status: 'RUNNING' },
      }),
      key,
    );
    assert.equal(badStatus.valid, false);
    assert.match(badStatus.issues.join(' '), /DRAFT/);

    const dupKeys = diagnoseReceiptSample(
      `{"success":true,"request_id":"${key}","request_id":"${key}","data":{"id":1,"code":"EX-1","current_version":1,"status":"DRAFT"}}`,
      key,
    );
    assert.equal(dupKeys.valid, false);
    assert.match(dupKeys.issues.join(' '), /键计数/);
  });
});

describe('accs-probe read-only live probe', () => {
  it('issues only GET requests and aggregates list, detail, and monitor diagnostics', async () => {
    const methods = [];
    const env = {
      SYNAPSE_ACCS_ORIGIN: 'https://accs.example.invalid',
      SYNAPSE_ACCS_TOKEN: 'readonly-probe-token-999',
      SYNAPSE_ACCS_RESULT_PATH: '/base-api/experiment/results/?experiment_id={id}',
    };
    const mockFetch = async (url, init = {}) => {
      methods.push(init.method || 'GET');
      const u = new URL(url);
      const p = u.pathname + u.search;
      if (p.startsWith('/base-api/experiment/experiment/?')) {
        return new Response(
          JSON.stringify({ success: true, total: 1, data: [{ id: 88, name: 'Test Exp', code: 'EX-88', status: 'COMPLETED' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (p === '/base-api/experiment/experiment/88/') {
        return new Response(
          JSON.stringify({
            id: 88,
            name: 'Test Exp',
            code: 'EX-88',
            current_version: 1,
            batch_id: 'B1',
            status: 'COMPLETED',
            completed_at: '2025-01-01T10:00:00Z',
            updated_at: '2025-01-01T10:05:00Z',
            nodes: [],
            edges: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (p === '/base-api/experiment/latest_step_status/?experiment_id=88') {
        return new Response(JSON.stringify({ success: true, total: 0, data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (p === '/base-api/experiment/results/?experiment_id=88') {
        return new Response(
          JSON.stringify({
            success: true,
            total: 1,
            data: [
              {
                experiment_id: 88,
                experiment_code: 'EX-88',
                current_version: 1,
                batch_id: 'B1',
                id: 'R1',
                update_id: 'U1',
                metric: 'purity',
                unit: '%',
                value: 98.2,
                observed_at: '2025-01-01T09:30:00Z',
                updated_at: '2025-01-01T10:01:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    };

    const report = await runLiveReadOnlyProbe({ env, fetchImpl: mockFetch });
    assert.ok(methods.length >= 4);
    assert.ok(methods.every((m) => m === 'GET'));
    assert.equal(report.live.executed, true);
    assert.equal(report.live.list.ok, true);
    assert.equal(report.live.detail.ok, true);
    assert.equal(report.live.monitor.ok, true);
    assert.equal(report.live.monitor.resultState, 'ready');
    assert.equal(report.live.findings.length, 0);
    assert.equal(JSON.stringify(report).includes('readonly-probe-token-999'), false);
  });
});
