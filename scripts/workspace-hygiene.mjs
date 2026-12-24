#!/usr/bin/env node
// Workspace disk-usage & Git-bloat hygiene tool.
// Strictly read-only on `check`; `clean` only removes allowlisted regenerable scratch targets.
import { execFileSync } from 'node:child_process';
import { lstat, readdir, rm, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));

const TRACKED_DIRECTORIES = [
  '.git',
  'test-results',
  'artifacts',
  'dist',
  'tmp',
  'playwright-report',
  'server/models',
  'server/.retro',
  'node_modules',
];

const CLEAN_TARGETS = ['test-results', 'playwright-report', 'tsconfig.tsbuildinfo'];
const LARGE_FILE_BYTES = 2 * 1024 * 1024;
const SCRATCH_WARN_BYTES = 512 * 1024 * 1024;

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index++;
  }
  return `${value >= 100 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function insideRoot(targetPath) {
  const rel = relative(root, targetPath);
  return !!rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

export async function measurePath(targetPath) {
  let info;
  try {
    info = await lstat(targetPath);
  } catch {
    return { exists: false, bytes: 0, files: 0 };
  }
  if (info.isSymbolicLink() || info.isFile()) {
    return { exists: true, bytes: info.size, files: 1 };
  }
  if (!info.isDirectory()) return { exists: true, bytes: 0, files: 0 };

  let bytes = 0;
  let files = 0;
  const stack = [targetPath];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          const s = await stat(full);
          bytes += s.size;
          files++;
        } catch {
          // Ignore racing deletions
        }
      }
    }
  }
  return { exists: true, bytes, files };
}

async function scanTrackedLargeFiles(threshold = LARGE_FILE_BYTES) {
  let raw = '';
  try {
    raw = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  } catch {
    return { available: false, totalTrackedBinaryBytes: 0, totalTrackedBinaryFiles: 0, largest: [] };
  }
  const paths = raw.split('\0').filter(Boolean);
  const largest = [];
  let totalTrackedBinaryBytes = 0;
  let totalTrackedBinaryFiles = 0;
  const binaryExt = /\.(?:webm|mp4|mov|zip|tar|gz|7z|png|jpe?g|webp|pdf|onnx|gguf|npy)$/i;

  for (const rel of paths) {
    let info;
    try {
      info = await stat(join(root, rel));
    } catch {
      continue;
    }
    if (binaryExt.test(rel)) {
      totalTrackedBinaryBytes += info.size;
      totalTrackedBinaryFiles++;
    }
    if (info.size >= threshold) {
      largest.push({ path: rel, bytes: info.size });
    }
  }
  largest.sort((a, b) => b.bytes - a.bytes);
  return {
    available: true,
    totalTrackedBinaryBytes,
    totalTrackedBinaryFiles,
    largest: largest.slice(0, 15),
  };
}

export async function inspectWorkspace() {
  const directories = [];
  for (const name of TRACKED_DIRECTORIES) {
    const stats = await measurePath(join(root, name));
    directories.push({ name, ...stats });
  }
  const tracked = await scanTrackedLargeFiles();
  const scratchBytes = directories
    .filter((d) => ['test-results', 'playwright-report', 'tmp'].includes(d.name))
    .reduce((sum, d) => sum + d.bytes, 0);

  const warnings = [];
  if (scratchBytes >= SCRATCH_WARN_BYTES) {
    warnings.push(
      `临时测试产物占用 ${formatBytes(scratchBytes)}（建议运行 npm run hygiene:clean -- --keep-audit 释放空间）。`,
    );
  }
  if (tracked.totalTrackedBinaryBytes >= 50 * 1024 * 1024) {
    warnings.push(
      `Git 已追踪 ${tracked.totalTrackedBinaryFiles} 个二进制/媒体文件（共 ${formatBytes(tracked.totalTrackedBinaryBytes)}），导致仓库克隆与同步变慢。建议迁至 Git LFS 或外部对象存储归档。`,
    );
  }
  return { root, directories, scratchBytes, tracked, warnings };
}

export async function cleanWorkspace({ dryRun = false, keepAudit = false } = {}) {
  let trackedPaths = new Set();
  try {
    const raw = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    trackedPaths = new Set(raw.split('\0').filter(Boolean));
  } catch {
    // Proceed with allowlist only outside git repos
  }
  const hasTrackedInside = (relPrefix) => {
    for (const p of trackedPaths) {
      if (p === relPrefix || p.startsWith(relPrefix + '/')) return true;
    }
    return false;
  };
  const plan = [];
  for (const target of CLEAN_TARGETS) {
    const abs = resolve(root, target);
    if (!insideRoot(abs)) throw new Error(`拒绝清理工作区外路径: ${target}`);
    if (hasTrackedInside(target)) continue;
    if (target === 'test-results' && keepAudit) {
      let entries = [];
      try {
        entries = await readdir(abs);
      } catch {
        continue;
      }
      for (const name of entries) {
        if (name === 'independent-audit') continue;
        if (hasTrackedInside(`test-results/${name}`)) continue;
        const child = join(abs, name);
        const m = await measurePath(child);
        if (!m.exists) continue;
        plan.push({ path: `test-results/${name}`, bytes: m.bytes, files: m.files });
        if (!dryRun) await rm(child, { recursive: true, force: true });
      }
      continue;
    }
    const m = await measurePath(abs);
    if (!m.exists) continue;
    plan.push({ path: target, bytes: m.bytes, files: m.files });
    if (!dryRun) await rm(abs, { recursive: true, force: true });
  }
  const reclaimedBytes = plan.reduce((sum, item) => sum + item.bytes, 0);
  const reclaimedFiles = plan.reduce((sum, item) => sum + item.files, 0);
  return { dryRun, keepAudit, items: plan, reclaimedBytes, reclaimedFiles };
}

function parseArgs(argv) {
  const args = new Set(argv.slice(2));
  const mode = argv[2] === 'clean' ? 'clean' : 'check';
  return {
    mode,
    json: args.has('--json'),
    dryRun: args.has('--dry-run'),
    keepAudit: args.has('--keep-audit'),
    strict: args.has('--strict'),
  };
}

async function main() {
  const opts = parseArgs(process.argv);
  if (opts.mode === 'clean') {
    const result = await cleanWorkspace({ dryRun: opts.dryRun, keepAudit: opts.keepAudit });
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    const label = opts.dryRun ? '预览将释放' : '已清理释放';
    console.log(
      `[hygiene] ${label} ${formatBytes(result.reclaimedBytes)}（${result.reclaimedFiles} 个文件，${result.items.length} 项）` +
        (opts.keepAudit ? ' [已保留 test-results/independent-audit]' : ''),
    );
    for (const item of result.items.sort((a, b) => b.bytes - a.bytes).slice(0, 15)) {
      console.log(`  - ${item.path.padEnd(42)} ${formatBytes(item.bytes)}`);
    }
    if (result.items.length > 15) {
      console.log(`  … 其余 ${result.items.length - 15} 项已省略`);
    }
    return;
  }

  const report = await inspectWorkspace();
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('=== Synapse 工作区体积与仓库卫生报告 ===');
    for (const dir of report.directories) {
      if (!dir.exists) continue;
      console.log(`  ${dir.name.padEnd(20)} ${formatBytes(dir.bytes).padStart(10)}  (${dir.files} files)`);
    }
    if (report.tracked.available) {
      console.log(
        `\nGit 已追踪二进制/媒体文件: ${report.tracked.totalTrackedBinaryFiles} 个，合计 ${formatBytes(report.tracked.totalTrackedBinaryBytes)}`,
      );
      if (report.tracked.largest.length) {
        console.log('Top 大体积已追踪文件 (>= 2 MiB):');
        for (const f of report.tracked.largest.slice(0, 10)) {
          console.log(`  ${formatBytes(f.bytes).padStart(10)}  ${f.path}`);
        }
      }
    }
    if (report.warnings.length) {
      console.log('\n告警与建议:');
      for (const w of report.warnings) console.log(`  ! ${w}`);
    } else {
      console.log('\n工作区状态良好，无体积告警。');
    }
  }
  if (opts.strict && report.warnings.length) process.exitCode = 1;
}

if (resolve(process.argv[1] || '') === resolve(fileURLToPath(import.meta.url))) {
  await main();
}
