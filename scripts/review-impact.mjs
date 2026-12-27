// Advisory only. Check every changed path, but keep records and additional tests
// separate from runtime changes. Never infer an RFC state or select tests here.
const records = /^(RFCS|TEST-STRATEGY|RFCs\/RFC-\d{3}-[\w-]+|reviews\/REVIEW-RFC-\d{3})\.md$/;
const ui = /^src\/client\/(?:[\w-]+\/)*[\w-]+\.(?:css|tsx?)$/;
const asset = /^public\/(?:[\w-]+\/)*[\w-]+\.(?:webp|png|jpe?g|avif)$/;
const test = /^tests\/(?:client\/[\w-]+\.test\.tsx?|e2e\/[\w-]+(?:\.spec)?\.ts)$/;
const shared =
  /(?:^|[-/])(?:helpers?|shared|fixtures?|setup|config|mocks?|server|test-utils|game-layout|text-contrast)(?:[-./]|$)/i;
const sensitivePath =
  /(?:^|\/)(?:app\.tsx|api\.ts|.*(?:auth|truth|private|identity|secret|storage|session|vote|ballot|night-action|action-key|submit|receipt|handoff|dialog-input|permission|token|socket|request|transport).*)$/i;
const sensitiveLine =
  /权限|隐私|结算|投票|确认|自曝|真相|private|truth|action|fetch|submit|vote|roleId|observer|auth|token|secret|shared\/|onClick|disabled|storage|sendBeacon|websocket|\.send\(|dangerouslySetInnerHTML|https?:|@import|url\(/i;
const setup =
  /\.(skip|only|todo|fails?|fixme|slow|configure|use|setTimeout)\b|(?:before|after)(?:All|Each)\b|\bvi\.|\.mock\(|test\.extend\b|@ts-ignore|eslint-disable/;

function lines(diff) {
  if (/^(?:Binary files |GIT binary patch)/m.test(diff)) return [];
  return diff
    .split('\n')
    .filter(
      (line) =>
        /^[+-]/.test(line) && !/^(?:--- (?:a\/|\/dev\/null)|\+\+\+ (?:b\/|\/dev\/null))/.test(line),
    );
}

export function productImpact(files, patch) {
  const code = [],
    art = [],
    cases = [],
    notes = [];
  for (const { path, regular, status } of files) {
    if (!regular || !['A', 'M'].includes(status)) return 'D';
    if (records.test(path) && status === 'M') notes.push(path);
    else if (test.test(path) && !shared.test(path)) cases.push(path);
    else if (asset.test(path)) art.push(path);
    else if (ui.test(path) && !sensitivePath.test(path)) code.push(path);
    else return 'D';
  }
  if (!code.length && !art.length) return 'D';
  if (code.length) {
    const changes = lines(patch(code));
    if (!changes.length || changes.some((s) => sensitiveLine.test(s) || /\bcan[A-Z]/.test(s)))
      return 'D';
  }
  let reviewSetup = false;
  if (cases.length) {
    const edits = lines(patch(cases));
    if (
      !edits.length ||
      edits.some(
        (s) => setup.test(s) || /^-.*(?:\b(?:expect|assert|test|it|describe)\b|\.to[A-Z])/.test(s),
      )
    )
      return 'D';
    // A fixture change needs a human comparison of the covered inputs and outcomes.
    reviewSetup =
      !edits.some((s) => /^\+.*\bexpect\s*\(/.test(s)) ||
      edits.some((s) => /^-\s*\S|\.route\(|\breturn\b.*\bskip\b/.test(s));
  }
  if (notes.length) {
    const changes = lines(patch(notes));
    if (
      !changes.length ||
      changes.some((s) =>
        /Depends on|^[-+]## \d|^-\s*\|.*\bMust\b|^[-+].*(?:降低门槛|跳过验收|免测)/i.test(s),
      )
    )
      return 'D';
  }
  return reviewSetup ? '待核' : 'C';
}
