#!/usr/bin/env node
// Read-only navigation. Emit identifiers and line numbers, never document bodies or Git filenames.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { relative } from 'node:path';

const roles = {
  lead: '正式 RFC 实施时核对已有审批、直接前置和变更范围。',
  worker: '按委派核对可写范围、规则和测试原文，只交局部验证与未跑项。',
  explorer: '只读调查，返回位置、证据和疑点。',
  reviewer: '正式 RFC 评审在全新上下文独立核验仓库及实跑结果。',
};
const usage = '用法：node scripts/task-context.mjs --rfc 013 --role lead|worker|explorer|reviewer';

function assert(ok, reason) {
  if (!ok) throw new Error(reason);
}

function options(args) {
  const flags = new Map();
  for (let i = 0; i < args.length; i += 2) flags.set(args[i], args[i + 1]);
  const id = flags.get('--rfc');
  const role = flags.get('--role');
  assert(args.length === 4 && /^\d{3}$/.test(id) && Object.hasOwn(roles, role), usage);
  return { id, role };
}

function git(...args) {
  try {
    return execFileSync('git', ['--no-optional-locks', ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    throw new Error('无法核实 Git 版本与差异，请在受信任的仓库根目录检查。');
  }
}

function version() {
  assert(
    relative(process.cwd(), git('rev-parse', '--show-toplevel').trim()) === '',
    '请在仓库根目录运行',
  );
  const head = git('rev-parse', '--verify', 'HEAD').trim();
  const entries = git('status', '--porcelain=v1', '--no-renames', '-z', '--untracked-files=all')
    .split('\0')
    .filter(Boolean);
  const count = (i) => entries.filter((e) => e[i] !== ' ' && e[i] !== '?').length;
  const unknown = entries.filter((e) => e.startsWith('??')).length;
  return [
    head,
    '暂存 ' + count(0) + '，未暂存 ' + count(1) + '，未跟踪 ' + unknown,
    entries.length ? '工作区有差异，核对材料及待审范围。' : '',
  ]
    .filter(Boolean)
    .join('  ');
}

function read(path, hash) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  assert(info?.isFile(), '缺少普通文件 ' + path);
  const bytes = readFileSync(path);
  hash.update(path + '\0' + bytes.length + '\0').update(bytes);
  const lines = bytes.toString('utf8').split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  // Preserve source positions while excluding fenced examples from heading and table searches.
  let fence;
  let comment = false;
  return lines.map((text, i) => {
    const marker = text.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && text.trim() === marker) fence = undefined;
      text = '';
    } else if (!comment && marker) {
      fence = marker;
      text = '';
    }
    if (!fence) {
      const visible = [];
      while (text.length) {
        const delimiter = comment ? '-->' : '<!--';
        const at = text.indexOf(delimiter);
        if (!comment) visible.push(at < 0 ? text : text.slice(0, at));
        if (at < 0) break;
        comment = !comment;
        text = text.slice(at + delimiter.length);
      }
      text = visible.join('');
    }
    return { text, n: i + 1 };
  });
}

function unique(matches, label) {
  assert(matches.length === 1, label + ' 缺失或重复，请查原文');
  return matches[0];
}

function section(lines, pattern, label) {
  const start = unique(
    lines.filter((row) => pattern.test(row.text)),
    label,
  );
  const end = lines.find((row) => row.n > start.n && /^##\s/.test(row.text));
  return lines.slice(start.n - 1, end ? end.n - 1 : undefined);
}

function table(lines, heading, column) {
  const rows = section(lines, heading, column)
    .filter((row) => /^\s*\|.*\|\s*$/.test(row.text))
    .map((row) => ({
      n: row.n,
      fields: row.text
        .trim()
        .slice(1, -1)
        .split('|')
        .map((x) => x.trim()),
    }));
  const header = unique(
    rows.filter((row) => row.fields.includes(column)),
    column,
  );
  const col = header.fields.indexOf(column);
  assert(col === header.fields.lastIndexOf(column), column + ' 列重复');
  return (id) => {
    const row = unique(
      rows.filter(
        ({ fields: [first] }) => first === 'RFC-' + id || first.startsWith('[RFC-' + id + ']('),
      ),
      column + ' RFC-' + id,
    );
    assert(
      row.fields.length === header.fields.length && row.fields[col],
      column + ' RFC-' + id + ' 列异常',
    );
    return { value: row.fields[col], n: row.n, title: row.fields[0] };
  };
}

function status(value) {
  assert(
    [
      'Not started',
      'Planned',
      'In progress',
      'Implemented',
      'Reviewed',
      'Changes requested',
      'Spec changed',
    ].includes(value),
    '未知 Status，请核对索引',
  );
  return value;
}

function hasBody(rows) {
  return rows.some(({ text }, i) => {
    const line = text.trim();
    if (!line || /^#+\s/.test(line) || !/[\p{L}\p{N}]/u.test(line)) return false;
    // A column name above an empty table is not test or review evidence.
    return !line.includes('|') || !/^\s*\|?[\s:|-]*-{3}/.test(rows[i + 1]?.text ?? '');
  });
}

function checkTitle(rows, id, kind) {
  const title = unique(
    rows.filter((r) => /^#\s+/.test(r.text)),
    kind + '标题',
  );
  // Parentheses can point to another milestone (RFC-029 cites RFC-027).
  const isReview = /(?:\bREVIEW\b|评审|审查)/i.test(title.text);
  assert(
    kind === '评审'
      ? isReview && !rows.some((r) => /^\s*\*\*Depends on\*\*/i.test(r.text))
      : !isReview,
    kind + '标题与材料类型不符',
  );
  const primary = title.text.split(/[（(]/, 1)[0];
  const ids = primary.match(/\bRFC-\d+\b/g) ?? [];
  assert(
    /^#\s+(?:REVIEW(?:\s*·\s*|-))?RFC-\d{3}\b/.test(primary) &&
      ids.length &&
      ids.every((value) => value === 'RFC-' + id) &&
      rows.find((row) => row.text.trim()) === title,
    kind + '标题与目标不符',
  );
}

// One recorded exception. If its text or schema changes, require a human check.
function recordedOrder(index) {
  // Search the whole ID cell, including grouped IDs and ranges. Mentions in other
  // columns do not establish a second decision. Only the exact row below can grant it.
  const rows = index.filter(({ text }) => {
    const line = text.trim().replace(/^\|/, '').replaceAll('\\|', ' ');
    const end = line.indexOf('|');
    if (end < 0) return false;
    const cell = line.slice(0, end).replace(/[*_]/g, '');
    if (/\bC-40\b/i.test(cell)) return true;
    const ranges = cell.matchAll(/\bC-(\d+)\s*(?:[~～–—至到-]|\.\.)\s*(?:C-)?(\d+)\b/gi);
    for (const [, start, stop] of ranges) {
      const a = Number(start);
      const b = Number(stop);
      if (Math.min(a, b) <= 40 && Math.max(a, b) >= 40) return true;
    }
    return false;
  });
  if (rows.length !== 1) return false;
  const row = rows[0];
  const fields = row.text
    .trim()
    .split('|')
    .map((field) => field.trim());
  const above = index.slice(0, row.n - 1);
  const start = above.findLastIndex((r) => !r.text.trim().startsWith('|')) + 1;
  return (
    fields.length === 6 &&
    fields[0] === '' &&
    (fields[1] === 'C-40' || fields[1] === '**C-40**') &&
    fields[5] === '' &&
    fields[2] &&
    fields[4] &&
    /^### 8\.12\s/.test(above.findLast((r) => /^#{1,3}\s/.test(r.text))?.text ?? '') &&
    above[start]?.text.replace(/\s/g, '') === '|#|冲突|处理|状态与痕迹|' &&
    fields[3] ===
      '按用户裁决改顺序：**RFC-007 只依赖 RFC-005；RFC-006 依赖 RFC-004 + RFC-007**。同步改 `RFCS.md` §1 的依赖图与 §3 的依赖表'
  );
}

function dependencies(index, spec, id, expected) {
  const firstSection = spec.findIndex((row) => /^##\s/.test(row.text));
  const header = firstSection < 0 ? spec : spec.slice(0, firstSection);
  const field = unique(
    header.filter((r) => /^\*\*Depends on\*\*[:：]/.test(r.text)),
    'Depends on',
  );
  const raw = field.text.replace(/^\*\*Depends on\*\*[:：]\s*/, '').trim();
  const correction =
    id === '026' &&
    /^CR-021（对已交付 RFC-003 \/ 005 \/ 010 \/ 011 \/ 012 \/ 014 \/ 025 的修正）$/.test(raw);
  assert(correction || /^(?:none|RFC-\d{3}(?:,\s*RFC-\d{3})*)$/.test(raw), 'Depends on 格式异常');
  const actual = correction ? [] : [...raw.matchAll(/RFC-(\d{3})/g)].map((m) => m[1]);
  const forward = header.filter((r) => /^\*\*Forward contract\*\*/.test(r.text));
  if (forward.length || id === '006') {
    assert(
      id === '006' &&
        forward.length === 1 &&
        /^(\*\*Forward contract\*\*)[:：]/.test(forward[0].text) &&
        forward[0].text.includes('RFC-007') &&
        (forward[0].text.match(/\bRFC-\d+\b/g) ?? []).every((key) => key === 'RFC-007') &&
        recordedOrder(index),
      '需核实 Forward contract 裁决',
    );
    actual.push('007');
  }
  const ids = ['—', '无'].includes(expected) ? [] : expected.split(/,\s*/);
  assert(
    !ids.includes(id) &&
      new Set(ids).size === ids.length &&
      ids.every((v) => /^\d{3}$/.test(v)) &&
      ids.sort().join() === actual.sort().join(),
    '直接前置与 Depends on 不一致，请核对契约和裁决',
  );
  return {
    ids,
    line: field.n,
    note: correction
      ? '（CR-021 修正范围）'
      : forward.length
        ? '（含 Forward contract，查 C-40）'
        : '',
  };
}

function reviewInfo(id, state, hash, role) {
  const path = 'reviews/REVIEW-RFC-' + id + '.md';
  if (!existsSync(path) && !['Changes requested', 'Reviewed'].includes(state))
    return ['无既有评审报告'];
  const rows = read(path, hash);
  checkTitle(rows, id, '评审');
  const rounds = rows
    .filter((r) => /^##\s+Round\b/i.test(r.text))
    .map((row) => ({
      number: Number(row.text.match(/^##\s+Round\s+(\d+)\b/i)?.[1]),
      n: row.n,
    }));
  assert(
    rounds.every((r) => Number.isSafeInteger(r.number) && r.number > 0) &&
      new Set(rounds.map((r) => r.number)).size === rounds.length,
    'Round 序号无效或重复',
  );
  const latest = rounds.reduce((a, b) => (a.number > b.number ? a : b), { number: 0, n: 1 });
  const end = rounds.find((r) => r.n > latest.n)?.n ?? rows.length + 1;
  const body = rows
    .slice(latest.number ? latest.n : 0, end - 1)
    .map((r) => r.text)
    .join('\n');
  assert(hasBody(rows.slice(latest.number ? latest.n : 0, end - 1)), '最新评审内容为空');
  const issues = [...new Set(body.match(/\bC-\d+\b/g) ?? [])];
  const label = latest.number ? 'Round ' + latest.number : '首轮（无编号，核对原文）';
  const out = [path + ':' + latest.n + '-' + (end - 1) + '  ' + label];
  if (rounds.some((r, i) => i && r.number < rounds[i - 1].number))
    out.push('轮次顺序异常，已按最高编号定位，另核对提交和历次未关闭项。');
  if (issues.length && ['worker', 'lead'].includes(role)) {
    const anchors = rows.slice(latest.number ? latest.n : 0, end - 1).flatMap(({ text, n }) => {
      const found = text.match(/^(?:#{1,6}\s+)?(?:\*\*)?(C-\d+)\b/);
      return found ? [found[1] + '@' + n] : [];
    });
    if (anchors.length) out.push('条目@行 ' + shortList(anchors));
    out.push('本轮提及（含已关闭） ' + shortList(issues));
  }
  return out;
}

function shortList(values) {
  return (
    values.slice(-8).join('、') +
    (values.length > 8 ? '（共 ' + values.length + ' 处，按编号全文回查）' : '')
  );
}

// Older 8.x conflicts can occur after section 10 and share headings with other RFCs.
function conflicts(index, id) {
  const sections = new Set();
  const target = new RegExp('(?:RFC-|^|[\\s、，/|])' + id + '(?!\\d)');
  let current;
  for (const { text, n } of index) {
    if (/^#{1,3}\s/.test(text)) {
      const number = text.match(/^###\s+(8\.\d+)\b/)?.[1];
      current = number ? number + '@' + n : undefined;
    }
    if (current && target.test(text)) sections.add(current);
  }
  return (
    '冲突候选 §@行 ' +
    (shortList([...sections]) || '未直接命中') +
    '。另查跨轮未结项、规则和上下游引用。'
  );
}

function locate({ id, role }) {
  const snapshot = version();
  const hash = createHash('sha256');
  const index = read('RFCS.md', hash);
  const statusRow = table(index, /^## 2\./, 'Status');
  const target = statusRow(id);
  const state = status(target.value);
  const dep = table(index, /^## 3\./, '直接前置')(id);
  assert(lstatSync('RFCs', { throwIfNoEntry: false })?.isDirectory(), '缺少 RFCs 目录');
  const name = unique(
    readdirSync('RFCs').filter(
      (file) => file.startsWith('RFC-' + id + '-') && file.endsWith('.md'),
    ),
    'RFC-' + id,
  );
  const path = 'RFCs/' + name;
  assert(
    target.title === '[RFC-' + id + '](' + path + ')' && /^RFC-\d{3}-[\w-]+\.md$/.test(name),
    '目标索引链接与 RFC 文件不符',
  );
  const spec = read(path, hash);
  checkTitle(spec, id, '规格');
  const { ids, line, note } = dependencies(index, spec, id, dep.value);
  const deps = ids.map((key) => {
    const value = status(statusRow(key).value);
    assert(
      ['Implemented', 'Reviewed'].includes(value),
      '直接前置 RFC-' + key + ' 为 ' + value + '，停止实施',
    );
    return key + ' ' + value;
  });
  const plan = section(
    read('TEST-STRATEGY.md', hash),
    new RegExp('^## RFC-' + id + '[:：]'),
    '测试小节',
  );
  assert(hasBody(plan.slice(1)), '测试小节为空');
  const toc = spec.filter((row) => /^##\s/.test(row.text));
  const notes = toc.find((row) => /Implementation Notes/i.test(row.text));
  const later = notes ? toc.filter((row) => row.n > notes.n).map((row) => path + ':' + row.n) : [];
  assert(!existsSync('reviews') || lstatSync('reviews').isDirectory(), '评审目录不是普通目录');
  const report = reviewInfo(id, state, hash, role);
  assert(role !== 'reviewer' || state === 'Implemented', '独立评审要求 Implemented，当前 ' + state);
  return [
    'RFC-' + id + '  ' + state + '  RFCS.md:' + target.n + ' / ' + dep.n,
    snapshot,
    '材料 ' + hash.digest('hex'),
    '直接前置 ' + (deps.join('，') || '无') + note + '  ' + path + ':' + line,
    'TEST-STRATEGY.md:' + plan[0].n + '-' + plan.at(-1).n,
    notes && role !== 'explorer' ? '实施记录 ' + path + ':' + notes.n : '',
    later.length ? '记录后仍有正文 ' + shortList(later) : '',
    ...report,
    role === 'explorer' ? '' : conflicts(index, id),
    role === 'lead' ? '核对 PRD、FEATURES、RULES 和已接受的变更，核实授权及共享依赖。' : '',
    roles[role] + ' 仅供定位，不证明授权或通过。日常开发不需要此命令。',
  ]
    .filter(Boolean)
    .join('\n');
}

try {
  console.log(locate(options(process.argv.slice(2))));
} catch (error) {
  console.error(error.code ? '读取材料失败，请核对仓库和访问权限。' : error.message);
  process.exitCode = 1;
}
