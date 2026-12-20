#!/usr/bin/env node
/**
 * 零依赖 Node 版可追踪性校验脚本（等价移植自 .dsh/skills/workflow-status/scripts/trace-check.py）。
 *
 *   node scripts/trace-check.mjs [project-dir]
 *
 * 退出码：
 *   0 = 无 FAIL（允许 WARN）
 *   1 = 至少存在 1 条 FAIL
 *   2 = 参数错误（路径不是目录或未知选项）
 *
 * 只用 Node 内置模块，macOS 与 Windows 行为一致；不需要 Python。
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const USAGE = [
  'Deterministic traceability check for an ai-prd-workflow project.',
  '',
  'Usage:  node scripts/trace-check.mjs [project-dir]',
  'Exit:   0 = no failures (warnings allowed), 1 = at least one failure,',
  '        2 = usage error (a path that is not a directory, an unknown option).',
  'Needs:  Node.js 18+, standard library only.',
].join('\n');

const fails = [];
const warns = [];

function fail(msg) {
  fails.push(msg);
}

function warn(msg) {
  warns.push(msg);
}

function read(filePath) {
  return readFileSync(filePath, 'utf8');
}

function splitLines(text) {
  return text.split(/\r?\n/);
}

function splitRow(line) {
  return line
    .trim()
    .replace(/^\|+|\|+$/g, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isSeparator(line) {
  return /^\s*\|?\s*:?-{3,}/.test(line);
}

function tables(text) {
  const result = [];
  const lines = splitLines(text);
  let heading = '';
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('#')) {
      heading = line.replace(/^#+/, '').trim();
    }
    if (line.trim().startsWith('|') && i + 1 < lines.length && isSeparator(lines[i + 1])) {
      const header = splitRow(line);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      result.push({ header, rows, heading });
      continue;
    }
    i += 1;
  }
  return result;
}

function priorityOf(text) {
  const t = text.toLowerCase();
  if (t.startsWith('must')) return 'Must';
  if (t.startsWith('should')) return 'Should';
  if (t.startsWith('could')) return 'Could';
  if (t.startsWith('won')) return "Won't";
  return null;
}

function idDefinitions(text, pattern) {
  const bullets = new Map();
  const tableCounts = new Map();
  const tableRe = new RegExp(`^\\s*\\|\\s*\\**(${pattern})\\**\\s*\\|`);
  const bulletRe = new RegExp(`^\\s*(?:[-*]|\\d+[.)]|#{1,6})\\s+\\**(${pattern})\\**\\b`);
  let tableNo = -1;
  let inTable = false;

  for (const line of splitLines(text)) {
    if (line.trim().startsWith('|')) {
      if (!inTable) {
        tableNo += 1;
        inTable = true;
      }
      const match = line.match(tableRe);
      if (match) {
        const id = match[1];
        let perTable = tableCounts.get(id);
        if (!perTable) {
          perTable = new Map();
          tableCounts.set(id, perTable);
        }
        perTable.set(tableNo, (perTable.get(tableNo) ?? 0) + 1);
      }
      continue;
    }
    inTable = false;
    const match = line.match(bulletRe);
    if (match) {
      const id = match[1];
      bullets.set(id, (bullets.get(id) ?? 0) + 1);
    }
  }

  const defined = new Set([...bullets.keys(), ...tableCounts.keys()]);
  const duplicated = new Set();
  for (const [id, count] of bullets.entries()) {
    if (count > 1) duplicated.add(id);
  }
  for (const [id, perTable] of tableCounts.entries()) {
    for (const count of perTable.values()) {
      if (count > 1) duplicated.add(id);
    }
  }
  return { defined, duplicated };
}

function matchAllStrings(text, regex) {
  const out = [];
  for (const match of text.matchAll(regex)) {
    out.push(match[0]);
  }
  return out;
}

function checkPrd(root) {
  const prd = join(root, 'PRD.md');
  if (!existsSync(prd)) return new Set();
  const text = read(prd);
  const { defined, duplicated } = idDefinitions(text, '(?:FR|NFR)-\\d+');
  for (const rid of [...duplicated].sort()) {
    fail(`PRD.md: requirement ${rid} is defined more than once`);
  }
  if (defined.size === 0) {
    warn(
      'PRD.md: no requirement IDs (FR-n / NFR-n), so coverage from PRD to features cannot be checked',
    );
  } else if (!text.includes('## Product Type') && !text.includes('## Product type')) {
    warn(
      "PRD.md: no 'Product Type' section; downstream commands will have to re-classify the product",
    );
  }
  return defined;
}

function parseFeatures(text) {
  const features = new Map();
  let sectionPriority = null;
  for (const line of splitLines(text)) {
    if (line.startsWith('#')) {
      const p = priorityOf(line.replace(/^#+/, '').trim());
      if (p) sectionPriority = p;
    }
  }

  for (const { header, rows, heading } of tables(text)) {
    const cols = new Map();
    header.forEach((h, idx) => {
      cols.set(h.toLowerCase(), idx);
    });
    const idCol = cols.get('id');
    if (idCol === undefined) continue;
    const headingPriority = priorityOf(heading);

    for (const row of rows) {
      if (row.length <= idCol) continue;
      const fid = row[idCol].replace(/[*`]/g, '').trim();
      if (!/^F\d+$/.test(fid)) continue;
      const cell = (name) => {
        const idx = cols.get(name);
        return idx !== undefined && idx < row.length ? row[idx] : '';
      };
      const prio = priorityOf(cell('priority')) ?? headingPriority;
      const status = cell('status');
      const removed = row.join(' ').includes('[REMOVED]');
      if (features.has(fid)) {
        fail(`FEATURES.md: duplicate feature ID ${fid}`);
        continue;
      }
      features.set(fid, {
        priority: prio,
        status: removed ? 'removed' : status.toLowerCase(),
        source: cell('source'),
        row: row.join(' | '),
      });
    }
  }

  const hasMissingPriority = [...features.values()].some((f) => f.priority === null);
  if (sectionPriority && hasMissingPriority) {
    let current = null;
    for (const line of splitLines(text)) {
      if (line.startsWith('#')) {
        current = priorityOf(line.replace(/^#+/, '').trim()) ?? current;
      }
      const match = line.match(/^\s*\|\s*\**(F\d+)\**\s*\|/);
      if (match) {
        const feat = features.get(match[1]);
        if (feat && feat.priority === null) {
          feat.priority = current;
        }
      }
    }
  }

  return features;
}

function compareReqId(a, b) {
  const [pa, na] = a.split('-');
  const [pb, nb] = b.split('-');
  if (pa !== pb) return pa < pb ? -1 : 1;
  return Number(na) - Number(nb);
}

function checkFeatures(root, prdIds) {
  const filePath = join(root, 'FEATURES.md');
  if (!existsSync(filePath)) return new Map();
  const text = read(filePath);
  const features = parseFeatures(text);
  if (features.size === 0) {
    fail('FEATURES.md: no feature tables with an ID column found');
    return new Map();
  }

  const sortedIds = [...features.keys()].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  for (const fid of sortedIds) {
    const feat = features.get(fid);
    if (feat && feat.priority === null && feat.status !== 'removed') {
      fail(`FEATURES.md: ${fid} has no MoSCoW priority`);
    }
  }

  if (prdIds.size > 0) {
    const mentioned = new Set(matchAllStrings(text, /\b(?:FR|NFR)-\d+\b/g));
    const unknown = [...mentioned].filter((rid) => !prdIds.has(rid)).sort();
    for (const rid of unknown) {
      fail(`FEATURES.md: cites ${rid}, which PRD.md does not define`);
    }
  }

  const cited = new Set();
  for (const feat of features.values()) {
    if (feat.status !== 'removed') {
      for (const rid of matchAllStrings(feat.row, /\b(?:FR|NFR)-\d+\b/g)) {
        cited.add(rid);
      }
    }
  }

  if (prdIds.size > 0) {
    const rulesPath = join(root, 'RULES.md');
    const rulesText = existsSync(rulesPath) ? read(rulesPath) : '';
    const uncovered = [...prdIds].filter((rid) => !cited.has(rid)).sort(compareReqId);
    for (const rid of uncovered) {
      if (rid.startsWith('NFR') && new RegExp(`\\b${rid}\\b`).test(rulesText)) {
        continue;
      }
      fail(`${rid} (PRD.md) is not covered by any feature -- add one, or list it as Won't Have`);
    }
  }

  return features;
}

function checkRules(root) {
  const filePath = join(root, 'RULES.md');
  if (!existsSync(filePath)) return new Set();
  const { defined, duplicated } = idDefinitions(read(filePath), '[A-Z][A-Z0-9]*-\\d+');
  for (const rid of [...duplicated].sort()) {
    fail(`RULES.md: rule ${rid} is defined more than once`);
  }
  if (defined.size === 0) {
    warn('RULES.md: rules have no IDs, so RFCs, reviews and change requests cannot cite them');
  }
  return defined;
}

function field(text, ...names) {
  for (const name of names) {
    const re = new RegExp(`^\\s*(?:[-*]\\s+)?\\**${name}\\**\\s*:\\**\\s*(.*)$`, 'mi');
    const match = text.match(re);
    if (match) return match[1];
  }
  return null;
}

function checkRfcs(root, features, ruleIds) {
  const folder = join(root, 'RFCs');
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    return new Map();
  }

  const rfcs = new Map();
  const rfcFiles = readdirSync(folder)
    .filter((name) => name.startsWith('RFC-') && name.endsWith('.md'))
    .sort();

  for (const fileName of rfcFiles) {
    const match = fileName.match(/^RFC-(\d+)/);
    if (!match) continue;
    const num = match[1];
    if (rfcs.has(num)) {
      fail(`RFCs/: two files claim RFC-${num}`);
    }
    const text = read(join(folder, fileName));
    const featLine = field(text, 'Features');
    const depLine = field(text, 'Depends on', 'Builds upon', 'Predecessors');
    const rulesLine = field(text, 'Rules');
    if (featLine === null) {
      fail(`${fileName}: no '**Features**:' line, so its coverage cannot be traced`);
    }
    if (depLine === null) {
      fail(`${fileName}: no '**Depends on**:' line, so its predecessors are undeclared`);
    }
    const rfcRefsInRules = new Set(matchAllStrings(rulesLine ?? '', /RFC-\d+/g));
    const rules = new Set(
      matchAllStrings(rulesLine ?? '', /\b[A-Z][A-Z0-9]*-\d+\b/g).filter(
        (id) => !rfcRefsInRules.has(id),
      ),
    );
    const deps = new Set([...(depLine ?? '').matchAll(/RFC-(\d+)/g)].map((m) => m[1]));
    const featSet = new Set(matchAllStrings(featLine ?? '', /\bF\d+\b/g));
    rfcs.set(num, { file: fileName, features: featSet, deps, rules });
  }

  for (const num of [...rfcs.keys()].sort()) {
    const rfc = rfcs.get(num);
    if (!rfc) continue;
    if (features.size > 0) {
      const missingFeatures = [...rfc.features].filter((fid) => !features.has(fid)).sort();
      for (const fid of missingFeatures) {
        fail(`${rfc.file}: cites ${fid}, which FEATURES.md does not define`);
      }
    }
    for (const dep of [...rfc.deps].sort()) {
      if (!rfcs.has(dep)) {
        fail(`${rfc.file}: depends on RFC-${dep}, which does not exist`);
      } else if (Number(dep) >= Number(num)) {
        fail(
          `${rfc.file}: depends on RFC-${dep}, which is not lower-numbered -- numbering must be a valid implementation order`,
        );
      }
    }
    if (ruleIds.size > 0) {
      const missingRules = [...rfc.rules].filter((rid) => !ruleIds.has(rid)).sort();
      for (const rid of missingRules) {
        fail(`${rfc.file}: cites rule ${rid}, which RULES.md does not define`);
      }
    }
  }

  const owners = new Map();
  for (const [num, rfc] of rfcs.entries()) {
    for (const fid of rfc.features) {
      const list = owners.get(fid) ?? [];
      list.push(num);
      owners.set(fid, list);
    }
  }

  const sortedFeatureIds = [...features.keys()].sort(
    (a, b) => Number(a.slice(1)) - Number(b.slice(1)),
  );
  for (const fid of sortedFeatureIds) {
    const feat = features.get(fid);
    if (
      !feat ||
      feat.status === 'removed' ||
      feat.priority === "Won't" ||
      feat.status.includes('implemented')
    ) {
      continue;
    }
    const assigned = owners.get(fid);
    if (!assigned || assigned.length === 0) {
      if (feat.priority === 'Must') {
        fail(`${fid} (Must have) is not assigned to any RFC`);
      } else if (rfcs.size > 0) {
        warn(
          `${fid} (${feat.priority} have) is not assigned to any RFC -- fine if RFCS.md defers it`,
        );
      }
    } else if (assigned.length > 1) {
      const refs = [...assigned]
        .sort()
        .map((n) => `RFC-${n}`)
        .join(', ');
      warn(`${fid} is split across ${refs}`);
    }
  }

  return rfcs;
}

function checkIndex(root, rfcs) {
  if (rfcs.size === 0) return;
  for (const name of ['FEATURES.md', 'RULES.md']) {
    if (!existsSync(join(root, name))) {
      fail(`RFCs exist but ${name} does not`);
    }
  }
  const indexPath = join(root, 'RFCS.md');
  if (!existsSync(indexPath)) {
    fail('RFCs exist but the RFCS.md index does not');
    return;
  }

  const text = read(indexPath);
  const listed = new Set([...text.matchAll(/RFC-(\d+)/g)].map((m) => m[1]));
  for (const num of [...rfcs.keys()].filter((n) => !listed.has(n)).sort()) {
    fail(`RFCS.md does not list RFC-${num}`);
  }
  for (const num of [...listed].filter((n) => !rfcs.has(n)).sort()) {
    fail(`RFCS.md lists RFC-${num}, which has no file in RFCs/`);
  }
  if (!existsSync(join(root, 'TEST-STRATEGY.md'))) {
    warn('RFCs exist but TEST-STRATEGY.md does not -- run /test-strategy before implementing');
  }

  for (const { header, rows } of tables(text)) {
    const cols = new Map();
    header.forEach((h, idx) => {
      cols.set(h.toLowerCase(), idx);
    });
    const statusCol = cols.get('status');
    if (statusCol === undefined) continue;
    for (const row of rows) {
      const match = row.join(' ').match(/RFC-(\d+)/);
      if (!match || statusCol >= row.length) continue;
      const num = match[1];
      const rawStatus = row[statusCol];
      const status = rawStatus.toLowerCase();
      const reviewPath = join(root, 'reviews', `REVIEW-RFC-${num}.md`);
      const relReview = relative(root, reviewPath).split(/[\\/]/).join('/');
      if (
        (status.includes('review') || status.includes('changes requested')) &&
        !existsSync(reviewPath)
      ) {
        fail(`RFCS.md marks RFC-${num} as ${rawStatus}, but ${relReview} does not exist`);
      } else if (status.includes('implemented') && !existsSync(reviewPath)) {
        warn(`RFC-${num} is implemented but not reviewed -- run /review-rfc ${num}`);
      }
    }
  }

  if (existsSync(join(root, 'FEATURES.md')) && !existsSync(join(root, 'PRD-REVIEW.md'))) {
    warn('PRD-REVIEW.md does not exist -- was the PRD verified with /verify-prd?');
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.length > 0 && (args[0] === '-h' || args[0] === '--help')) {
    console.log(USAGE);
    return 0;
  }
  if (args.length > 1 || (args.length > 0 && args[0].startsWith('-'))) {
    console.error(`trace-check: usage: trace-check.mjs [project-dir]  (got: ${args.join(' ')})`);
    return 2;
  }
  const root = resolve(args[0] ?? '.');
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    console.error(`trace-check: error: '${root}' is not a directory`);
    return 2;
  }
  if (!existsSync(join(root, 'PRD.md'))) {
    console.log(`trace-check: no PRD.md in ${root} -- nothing to check yet`);
    return 0;
  }

  const prdIds = checkPrd(root);
  const features = checkFeatures(root, prdIds);
  const ruleIds = checkRules(root);
  const rfcs = checkRfcs(root, features, ruleIds);
  checkIndex(root, rfcs);

  console.log(`trace-check: ${root}`);
  console.log(
    `  ${prdIds.size} requirements, ${features.size} features, ${ruleIds.size} rules, ${rfcs.size} RFCs`,
  );
  for (const msg of fails) {
    console.log(`  FAIL  ${msg}`);
  }
  for (const msg of warns) {
    console.log(`  WARN  ${msg}`);
  }
  console.log(`  ${fails.length} failure(s), ${warns.length} warning(s)`);
  return fails.length > 0 ? 1 : 0;
}

process.exit(main());
