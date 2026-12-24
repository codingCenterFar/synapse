/**
 * SQLite persistence repository for Route Workbench workspaces (F1.3).
 * Uses Node 22+ built-in `node:sqlite` (zero external database dependencies)
 * behind a clean Repository interface so PostgreSQL can be swapped in later.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const ID_RE = /^[A-Za-z0-9_-]{3,80}$/;
const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;

export function validWorkspaceId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

export function createWorkbenchStore(dbPath) {
  if (dbPath !== ':memory:') {
    mkdirSync(dbPath, { mode: 0o700, recursive: true });
  }
  const file = dbPath === ':memory:' ? ':memory:' : join(dbPath, 'workbench.sqlite');
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    CREATE TABLE IF NOT EXISTS workbench_workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      target_count INTEGER NOT NULL DEFAULT 0,
      branch_count INTEGER NOT NULL DEFAULT 0,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workbench_revisions (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      active_branch_id TEXT NOT NULL,
      summary TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_wb_rev_ws ON workbench_revisions(workspace_id, seq);
    CREATE TABLE IF NOT EXISTS workbench_favorites (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'reaction',
      created_at TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS scenario_snapshots (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      payload TEXT NOT NULL
    );
  `);

  const listScenariosStmt = db.prepare(
    'SELECT payload FROM scenario_snapshots ORDER BY created_at DESC LIMIT 80',
  );
  const upsertScenarioStmt = db.prepare(`
    INSERT INTO scenario_snapshots (id, title, created_at, payload)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      payload = excluded.payload
  `);
  const deleteScenarioStmt = db.prepare('DELETE FROM scenario_snapshots WHERE id = ?');

  const listFavStmt = db.prepare(
    'SELECT payload FROM workbench_favorites ORDER BY created_at DESC LIMIT 120',
  );
  const upsertFavStmt = db.prepare(`
    INSERT INTO workbench_favorites (id, name, category, created_at, payload)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      category = excluded.category,
      payload = excluded.payload
  `);
  const deleteFavStmt = db.prepare('DELETE FROM workbench_favorites WHERE id = ?');

  const listStmt = db.prepare(
    'SELECT id, name, updated_at, target_count, branch_count FROM workbench_workspaces ORDER BY updated_at DESC LIMIT 60',
  );
  const getStmt = db.prepare('SELECT payload FROM workbench_workspaces WHERE id = ?');
  const upsertStmt = db.prepare(`
    INSERT INTO workbench_workspaces (id, name, updated_at, target_count, branch_count, payload)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      updated_at = excluded.updated_at,
      target_count = excluded.target_count,
      branch_count = excluded.branch_count,
      payload = excluded.payload
  `);
  const insertRevStmt = db.prepare(
    'INSERT INTO workbench_revisions (workspace_id, updated_at, active_branch_id, summary) VALUES (?, ?, ?, ?)',
  );
  const deleteStmt = db.prepare('DELETE FROM workbench_workspaces WHERE id = ?');
  const deleteRevsStmt = db.prepare('DELETE FROM workbench_revisions WHERE workspace_id = ?');
  const listRevsStmt = db.prepare(
    'SELECT seq, updated_at, active_branch_id, summary FROM workbench_revisions WHERE workspace_id = ? ORDER BY seq DESC LIMIT 30',
  );

  return {
    driver: 'sqlite',
    list() {
      return listStmt.all().map((row) => ({
        id: row.id,
        name: row.name,
        updatedAt: row.updated_at,
        targetCount: row.target_count,
        branchCount: row.branch_count,
      }));
    },
    get(id) {
      if (!validWorkspaceId(id)) return null;
      const row = getStmt.get(id);
      if (!row) return null;
      return JSON.parse(row.payload);
    },
    revisions(id) {
      if (!validWorkspaceId(id)) return [];
      return listRevsStmt.all(id).map((r) => ({
        seq: r.seq,
        updatedAt: r.updated_at,
        activeBranchId: r.active_branch_id,
        summary: r.summary,
      }));
    },
    upsert(workspace, summary = '保存工作区') {
      if (!workspace || !validWorkspaceId(workspace.id)) {
        throw new Error('工作区 ID 无效。');
      }
      const payload = JSON.stringify(workspace);
      if (Buffer.byteLength(payload, 'utf8') > MAX_PAYLOAD_BYTES) {
        throw new Error('工作区体积超出上限（2 MB）。');
      }
      const name = String(workspace.name || '路线推演沙盘').slice(0, 120);
      const updatedAt = typeof workspace.updatedAt === 'string' ? workspace.updatedAt : new Date().toISOString();
      const targetCount = Array.isArray(workspace.targets) ? workspace.targets.length : 0;
      const branchCount = workspace.branches && typeof workspace.branches === 'object'
        ? Object.keys(workspace.branches).length
        : 0;
      const activeBranchId = String(workspace.activeBranchId || '');

      db.exec('BEGIN IMMEDIATE');
      try {
        upsertStmt.run(workspace.id, name, updatedAt, targetCount, branchCount, payload);
        insertRevStmt.run(workspace.id, updatedAt, activeBranchId, String(summary).slice(0, 200));
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return { id: workspace.id, name, updatedAt, targetCount, branchCount };
    },
    remove(id) {
      if (!validWorkspaceId(id)) return false;
      db.exec('BEGIN IMMEDIATE');
      try {
        deleteRevsStmt.run(id);
        const info = deleteStmt.run(id);
        db.exec('COMMIT');
        return info.changes > 0;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    listFavorites() {
      return listFavStmt.all().map((row) => JSON.parse(row.payload));
    },
    saveFavorite(entry) {
      if (!entry || !validWorkspaceId(entry.id) || typeof entry.name !== 'string' || !entry.name.trim()) {
        throw new Error('收藏条目格式无效。');
      }
      const createdAt = typeof entry.createdAt === 'string' ? entry.createdAt : new Date().toISOString();
      const normalized = { ...entry, name: entry.name.trim().slice(0, 120), createdAt };
      const payload = JSON.stringify(normalized);
      if (Buffer.byteLength(payload, 'utf8') > 64 * 1024) {
        throw new Error('单条收藏体积过大。');
      }
      upsertFavStmt.run(normalized.id, normalized.name, String(entry.category || 'reaction').slice(0, 32), createdAt, payload);
      return normalized;
    },
    removeFavorite(id) {
      if (!validWorkspaceId(id)) return false;
      return deleteFavStmt.run(id).changes > 0;
    },
    listScenarios() {
      return listScenariosStmt.all().map((row) => JSON.parse(row.payload));
    },
    saveScenario(snapshot) {
      if (!snapshot || !validWorkspaceId(snapshot.id) || typeof snapshot.title !== 'string' || !snapshot.title.trim()) {
        throw new Error('组合推演记录格式无效。');
      }
      const createdAt = typeof snapshot.createdAt === 'string' ? snapshot.createdAt : new Date().toISOString();
      const payload = JSON.stringify(snapshot);
      if (Buffer.byteLength(payload, 'utf8') > 512 * 1024) {
        throw new Error('单条组合推演记录体积超出上限。');
      }
      upsertScenarioStmt.run(snapshot.id, snapshot.title.trim().slice(0, 120), createdAt, payload);
      return snapshot;
    },
    removeScenario(id) {
      if (!validWorkspaceId(id)) return false;
      return deleteScenarioStmt.run(id).changes > 0;
    },
    close() {
      db.close();
    },
  };
}
