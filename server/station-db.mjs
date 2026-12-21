// The separate exclusive connection is an OS-released single scheduler lock.
// A stale process must never race a replacement owner of the same queue.
import { DatabaseSync } from 'node:sqlite';
import { isAbsolute, join, relative, sep } from 'node:path';
import { realpathSync, mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

export function stationStore(dir) {
  if (!dir || !isAbsolute(dir)) throw Error('请指定独立的绝对路径 SYNAPSE_STATION_DIR。');
  mkdirSync(dir, { mode: 0o700, recursive: true });
  const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
  dir = realpathSync(dir);
  const inside = (a, b) => {
    const path = relative(a, b);
    return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
  };
  if (inside(root, dir) || inside(dir, root) || (process.platform !== 'win32' && statSync(dir).mode & 0o077))
    throw Error('值守数据须保存在应用目录之外的专用私有目录。');
  const lock = new DatabaseSync(join(dir, 'scheduler.lock'));
  let db;
  try {
    lock.exec('BEGIN EXCLUSIVE');
    db = new DatabaseSync(join(dir, 'station.sqlite'));
    db.exec(`
 PRAGMA journal_mode=WAL;
 PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS seminars(id TEXT PRIMARY KEY,head TEXT NOT NULL,corpus TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS seminar_rounds(id TEXT,number INTEGER,state TEXT NOT NULL,PRIMARY KEY(id,number));
 CREATE TABLE IF NOT EXISTS seminar_designs(id TEXT,structure TEXT,PRIMARY KEY(id,structure));
 CREATE TABLE IF NOT EXISTS programs(id TEXT PRIMARY KEY,state TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS campaigns(id TEXT PRIMARY KEY,state TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS campaign_plans(campaign TEXT,branch TEXT,plan TEXT NOT NULL,PRIMARY KEY(campaign,branch));
 CREATE TABLE IF NOT EXISTS mandates(id TEXT PRIMARY KEY,state TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,state TEXT NOT NULL,plan TEXT);
 CREATE TABLE IF NOT EXISTS journal(seq INTEGER PRIMARY KEY,id TEXT UNIQUE,at INTEGER,watchId TEXT,kind TEXT,title TEXT,node TEXT);
 CREATE INDEX IF NOT EXISTS events_by_task ON journal(watchId,seq);
 CREATE TABLE IF NOT EXISTS inbox(id TEXT PRIMARY KEY,at INTEGER,watchId TEXT,kind TEXT,title TEXT,seen INTEGER DEFAULT 0,delivery TEXT,attempts INTEGER DEFAULT 0,due INTEGER);
 CREATE INDEX IF NOT EXISTS delivery_due ON inbox(delivery,due);
 CREATE TABLE IF NOT EXISTS sessions(key TEXT PRIMARY KEY,expires INTEGER);
 `);
  } catch (e) {
    db?.close();
    lock.close();
    throw e;
  }
  const stmt = (sql) => db.prepare(sql);
  const unread = (id) => stmt('SELECT COUNT(*) AS n FROM inbox WHERE watchId=? AND seen=0').get(id).n;
  function save(job, node, event, plan, mandate) {
    const id = job.w.id;
    db.exec('BEGIN IMMEDIATE');
    try {
      stmt('INSERT INTO jobs(id,state) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state').run(
        id,
        JSON.stringify(job),
      );
      // The authorization ledger and dispatch state must share a commit.
      if (mandate)
        stmt(
          'INSERT INTO mandates(id,state) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state',
        ).run(mandate.id, JSON.stringify(mandate));
      if (plan !== undefined)
        stmt('UPDATE jobs SET plan=? WHERE id=?').run(plan ? JSON.stringify(plan) : null, id);
      if (event) {
        const { kind, title, notify, webhook } = event;
        const at = Date.now(),
          key = kind === 'draft' && job.offerId ? job.offerId : randomUUID();
        if (
          kind === 'corrected' ||
          kind === 'archived' ||
          kind === 'invalidated' ||
          kind === 'redirect' ||
          ['withdrawn', 'approved', 'manual'].includes(kind)
        ) {
          stmt(
            "UPDATE inbox SET delivery='superseded' WHERE watchId=? AND (kind='approval' OR delivery IN ('pending','failed')) ",
          ).run(id);
        }
        if (
          ['withdrawn', 'approved', 'manual', 'corrected', 'invalidated', 'redirect', 'archived'].includes(
            kind,
          )
        )
          stmt("UPDATE inbox SET seen=1 WHERE watchId=? AND kind='approval'").run(id);
        if (['authorize', 'amend', 'continue', 'revoke', 'achieved', 'autonomous'].includes(kind)) {
          stmt(
            "UPDATE inbox SET seen=1, delivery=CASE WHEN delivery IN ('pending','failed') THEN 'superseded' ELSE delivery END WHERE watchId=? AND kind IN ('approval','draft','decision','scope','deviation','blocked')",
          ).run(id);
        }
        if (notify)
          stmt('INSERT INTO inbox(id,at,watchId,kind,title,delivery,due) VALUES(?,?,?,?,?,?,?)').run(
            key,
            at,
            id,
            notify,
            title,
            webhook ? 'pending' : 'local',
            at,
          );
        stmt('INSERT INTO journal(id,at,watchId,kind,title,node) VALUES(?,?,?,?,?,?)').run(
          key,
          at,
          id,
          kind,
          title,
          JSON.stringify({ ...node, unread: unread(id) }),
        );
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  // Rebuild a time window from the last known node for each experiment
  // *before* that window, so later results never appear in older frames.
  function history(before = Number.MAX_SAFE_INTEGER) {
    const rows = stmt('SELECT * FROM journal WHERE seq<? ORDER BY seq DESC LIMIT 81').all(before).reverse();
    const more = rows.length > 80;
    if (more) rows.shift();
    const nodes = new Map();
    if (more)
      for (const r of stmt(
        'SELECT node,watchId FROM journal WHERE seq IN (SELECT max(seq) FROM journal WHERE seq<? GROUP BY watchId) ORDER BY seq',
      ).all(rows[0].seq))
        nodes.set(r.watchId, JSON.parse(r.node));
    const grants = new Map();
    for (const n of nodes.values())
      if (
        n.autonomy &&
        (!grants.has(n.autonomy.id) || n.autonomy.version >= grants.get(n.autonomy.id).version)
      )
        grants.set(n.autonomy.id, n.autonomy);
    return {
      before: more ? rows[0].seq : undefined,
      frames: rows.map(({ node, seq, ...r }) => {
        const next = JSON.parse(node);
        if (next.autonomy) grants.set(next.autonomy.id, next.autonomy);
        nodes.set(r.watchId, next);
        return {
          ...r,
          nodes: [...nodes.values()].map((n) =>
            n.autonomy ? { ...n, autonomy: grants.get(n.autonomy.id) } : n,
          ),
        };
      }),
    };
  }
  function saveCampaign(project, records, notice, webhook, resolve) {
    db.exec('BEGIN IMMEDIATE');
    try {
      stmt(
        'INSERT INTO campaigns(id,state) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state',
      ).run(project.id, JSON.stringify(project));
      for (const [branch, plan] of records)
        stmt('INSERT INTO campaign_plans(campaign,branch,plan) VALUES(?,?,?)').run(
          project.id,
          branch,
          JSON.stringify(plan),
        );
      if (resolve)
        stmt(
          "UPDATE inbox SET seen=1,delivery=CASE WHEN delivery IN ('pending','failed') THEN 'superseded' ELSE delivery END WHERE watchId=?",
        ).run(project.id);
      if (notice)
        stmt('INSERT INTO inbox(id,at,watchId,kind,title,delivery,due) VALUES(?,?,?,?,?,?,?)').run(
          randomUUID(),
          project.at,
          project.id,
          notice,
          project.title,
          webhook ? 'pending' : 'local',
          project.at,
        );
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  // Transfers are one database transaction across the research direction,
  // each participating project and the exception outbox.
  function saveProgram(program, updates, alarm, webhook, resolve) {
    db.exec('BEGIN IMMEDIATE');
    try {
      stmt(
        'INSERT INTO programs(id,state) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state',
      ).run(program.id, JSON.stringify(program));
      for (const p of updates)
        stmt(
          'INSERT INTO campaigns(id,state) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state',
        ).run(p.id, JSON.stringify(p));
      if (resolve)
        stmt(
          "UPDATE inbox SET seen=1,delivery=CASE WHEN delivery IN ('pending','failed') THEN 'superseded' ELSE delivery END WHERE watchId=?",
        ).run(program.id);
      if (alarm)
        stmt('INSERT INTO inbox(id,at,watchId,kind,title,delivery,due) VALUES(?,?,?,?,?,?,?)').run(
          randomUUID(),
          program.at,
          program.id,
          alarm,
          program.title,
          webhook ? 'pending' : 'local',
          program.at,
        );
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  // Only the active round is rewritten. Closed rounds can be paged even
  // after a cold restart, without loading years of history into the scheduler.
  function saveSeminar({ head, corpus, round, structures, resolve, alarm, webhook }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (corpus)
        stmt(
          'INSERT INTO seminars(id,head,corpus) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET head=excluded.head,corpus=excluded.corpus',
        ).run(head.id, JSON.stringify(head), JSON.stringify(corpus));
      else if (!stmt('UPDATE seminars SET head=? WHERE id=?').run(JSON.stringify(head), head.id).changes)
        throw Error('missing checkpoint');
      if (round)
        stmt(
          'INSERT INTO seminar_rounds(id,number,state) VALUES(?,?,?) ON CONFLICT(id,number) DO UPDATE SET state=excluded.state',
        ).run(head.id, round.number, JSON.stringify(round));
      for (const key of structures ?? [])
        stmt('INSERT OR IGNORE INTO seminar_designs(id,structure) VALUES(?,?)').run(head.id, key);
      if (resolve)
        stmt(
          "UPDATE inbox SET seen=1,delivery=CASE WHEN delivery IN ('pending','failed') THEN 'superseded' ELSE delivery END WHERE watchId=?",
        ).run(head.id);
      if (alarm)
        stmt('INSERT INTO inbox(id,at,watchId,kind,title,delivery,due) VALUES(?,?,?,?,?,?,?)').run(
          randomUUID(),
          head.at,
          head.id,
          alarm,
          '持续研讨 · ' + head.title,
          webhook ? 'pending' : 'local',
          head.at,
        );
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return {
    saveSeminar,
    seminars: () =>
      stmt('SELECT head FROM seminars ORDER BY rowid')
        .all()
        .map((r) => JSON.parse(r.head)),
    seminarCorpus: (id) => JSON.parse(stmt('SELECT corpus FROM seminars WHERE id=?').get(id).corpus),
    seminarRounds: (id, before = Number.MAX_SAFE_INTEGER, size = 24) =>
      stmt('SELECT state FROM seminar_rounds WHERE id=? AND number<? ORDER BY number DESC LIMIT ?')
        .all(id, before, size)
        .reverse()
        .map((r) => JSON.parse(r.state)),
    seminarKnown: (id, key) =>
      !!stmt('SELECT 1 FROM seminar_designs WHERE id=? AND structure=?').get(id, key),
    programs: () =>
      stmt('SELECT state FROM programs ORDER BY rowid')
        .all()
        .map((r) => JSON.parse(r.state)),
    saveProgram,
    campaigns: () =>
      stmt('SELECT state FROM campaigns ORDER BY rowid')
        .all()
        .map((r) => JSON.parse(r.state)),
    campaignPlan: (id, branch) =>
      JSON.parse(stmt('SELECT plan FROM campaign_plans WHERE campaign=? AND branch=?').get(id, branch).plan),
    saveCampaign,
    save,
    history,
    unread,
    mandates: () =>
      stmt('SELECT state FROM mandates')
        .all()
        .map((r) => JSON.parse(r.state)),
    load: () =>
      stmt('SELECT state FROM jobs ORDER BY rowid')
        .all()
        .map((r) => JSON.parse(r.state)),
    plan: (id) => JSON.parse(stmt('SELECT plan FROM jobs WHERE id=?').get(id).plan),
    notices: () => stmt('SELECT * FROM inbox ORDER BY seen, rowid DESC LIMIT 100').all(),
    count: () => stmt('SELECT COUNT(*) AS n FROM inbox WHERE seen=0').get().n,
    ack: (id) => stmt('UPDATE inbox SET seen=1 WHERE id=?').run(id),
    next: () =>
      stmt(
        "SELECT id,watchId,at,kind,attempts FROM inbox WHERE delivery='pending' AND due<=? ORDER BY due,rowid LIMIT 1",
      ).get(Date.now()),
    delivered: (id, ok, attempts) =>
      stmt("UPDATE inbox SET delivery=?,attempts=?,due=? WHERE id=? AND delivery='pending'").run(
        ok ? 'sent' : attempts >= 8 ? 'failed' : 'pending',
        attempts,
        Date.now() + Math.min(900000, 5000 * 2 ** (attempts - 1)),
        id,
      ),
    retry: (id) =>
      stmt("UPDATE inbox SET delivery='pending',due=?,attempts=0 WHERE id=? AND delivery='failed'").run(
        Date.now(),
        id,
      ),
    session: (key, ttl) => {
      stmt('DELETE FROM sessions WHERE expires<=?').run(Date.now());
      stmt('INSERT INTO sessions VALUES (?,?)').run(key, Date.now() + ttl);
    },
    valid: (key) => !!stmt('SELECT 1 FROM sessions WHERE key=? AND expires>?').get(key, Date.now()),
    revoke: (key) => stmt('DELETE FROM sessions WHERE key=?').run(key),
    close() {
      db.close();
      lock.close();
    },
  };
}
