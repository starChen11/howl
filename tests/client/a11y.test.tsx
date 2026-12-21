import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SeatGrid } from '@client/components/SeatGrid';
import { StatusBar } from '@client/components/StatusBar';
import { buildBoard, boardAnnouncement } from '@client/game-state';
import type { ProjectedContext } from '@shared/project';

/**
 * RFC-012 §5 AC-12 ~ AC-15 与 RFC-032 AC-1 / AC-11 / AC-12：无障碍、双态对比度与样式清洁断言。
 */

const STYLES_DIR = 'src/client/styles';
const CSS = readFileSync(join(STYLES_DIR, 'global.css'), 'utf8');

function allCssFiles(): { name: string; content: string }[] {
  return readdirSync(STYLES_DIR)
    .filter((name) => name.endsWith('.css'))
    .sort()
    .map((name) => ({ name, content: readFileSync(join(STYLES_DIR, name), 'utf8') }));
}

function blockOf(css: string, selector: RegExp): string {
  const match = new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`).exec(css);
  if (match?.[1] === undefined) throw new Error(`找不到样式块 ${selector}`);
  return match[1];
}

function hexVar(block: string, name: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block);
  if (match?.[1] === undefined) throw new Error(`找不到 --${name}`);
  return match[1];
}

afterEach(() => cleanup());

function ctx(): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: true, personaId: null },
    phase: 'DAY_SPEECH',
    day: 1,
    aliveSeats: [1, 2, 3],
    deadSeats: [],
    publicEvents: [],
    privateEvents: [],
    knowledge: {
      teammates: [],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: [],
    pending: 'speak',
  } as ProjectedContext;
}

describe('AC-12 · 焦点可见', () => {
  it('全部 CSS 里没有「无替代的 outline: none」', () => {
    expect(CSS).toContain(':focus-visible');
    for (const file of allCssFiles()) {
      const offenders = file.content
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => /outline\s*:\s*none/.test(line));
      expect(
        offenders.every((line) => line.includes(':focus-visible')),
        `${file.name} 存在无替代的 outline: none`,
      ).toBe(true);
    }
  });

  it('焦点样式给出可见的 outline 宽度', () => {
    const match = /:focus-visible\s*\{([^}]*)\}/.exec(CSS);
    expect(match).not.toBeNull();
    expect(match?.[1]).toMatch(/outline\s*:\s*\d+px/);
  });
});

describe('AC-13 / RFC-032 AC-1 · 白天与黑夜双态对比度（WCAG AA）', () => {
  /** 相对亮度（WCAG 2.1 定义）。 */
  function rgbOf(hex: string): [number, number, number] {
    const value = hex.replace('#', '');
    return [
      parseInt(value.slice(0, 2), 16),
      parseInt(value.slice(2, 4), 16),
      parseInt(value.slice(4, 6), 16),
    ];
  }

  function luminanceRgb([r, g, b]: [number, number, number]): number {
    const linear = [r, g, b].map((channel) => {
      const scaled = channel / 255;
      return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
  }

  function contrastRgb(a: [number, number, number], b: [number, number, number]): number {
    const [light, dark] = [luminanceRgb(a), luminanceRgb(b)].sort((x, y) => y - x);
    return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
  }

  function contrast(a: string, b: string): number {
    return contrastRgb(rgbOf(a), rgbOf(b));
  }

  function alphaVar(block: string, name: string): { rgb: [number, number, number]; alpha: number } {
    const match = new RegExp(
      `--${name}:\\s*rgb\\((\\d+)\\s+(\\d+)\\s+(\\d+)\\s*/\\s*(\\d+)%\\)`,
    ).exec(block);
    if (match === null) throw new Error(`找不到半透明变量 --${name}`);
    return {
      rgb: [Number(match[1]), Number(match[2]), Number(match[3])],
      alpha: Number(match[4]) / 100,
    };
  }

  function composite(
    fg: [number, number, number],
    alpha: number,
    bg: [number, number, number],
  ): [number, number, number] {
    return [
      Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
      Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
      Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
    ];
  }

  function gradientHexes(block: string, name: string): string[] {
    const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(block);
    if (match?.[1] === undefined) throw new Error(`找不到渐变变量 --${name}`);
    const hexes = match[1].match(/#[0-9a-fA-F]{6}/g) ?? [];
    if (hexes.length < 2) throw new Error(`--${name} 缺少两端 hex 色值`);
    return hexes;
  }

  it('白天 :root 与黑夜 [data-theme="night"] 均定义 --border，且文字、语义色、渐变与半透明选中/悬停态均 ≥ 4.5:1', () => {
    const themes = [
      { name: 'day', block: blockOf(CSS, /:root/) },
      { name: 'night', block: blockOf(CSS, /\[data-theme=['"]night['"]\]/) },
    ];

    for (const theme of themes) {
      expect(hexVar(theme.block, 'border')).toMatch(/^#[0-9a-fA-F]{6}$/);
      for (const fg of ['text', 'muted', 'accent', 'accent-2', 'ok', 'danger', 'gold']) {
        for (const bg of ['bg', 'surface', 'surface-2']) {
          expect(
            contrast(hexVar(theme.block, fg), hexVar(theme.block, bg)),
            `${theme.name}: --${fg} on --${bg}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      const btnFg = hexVar(theme.block, 'btn-primary-fg');
      expect(
        contrast(btnFg, hexVar(theme.block, 'accent')),
        `${theme.name}: primary button fg on accent`,
      ).toBeGreaterThanOrEqual(4.5);
      for (const stop of gradientHexes(theme.block, 'accent-grad')) {
        expect(
          contrast(btnFg, stop),
          `${theme.name}: primary button fg on --accent-grad stop ${stop}`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      const selectedFg = rgbOf(hexVar(theme.block, 'selected-fg'));
      const textFg = rgbOf(hexVar(theme.block, 'text'));
      for (const softName of ['accent-soft', 'accent-soft-hover'] as const) {
        const tint = alphaVar(theme.block, softName);
        for (const bgName of ['bg', 'surface', 'surface-2'] as const) {
          const blended = composite(tint.rgb, tint.alpha, rgbOf(hexVar(theme.block, bgName)));
          expect(
            contrastRgb(selectedFg, blended),
            `${theme.name}: --selected-fg on --${softName} over --${bgName}`,
          ).toBeGreaterThanOrEqual(4.5);
          expect(
            contrastRgb(textFg, blended),
            `${theme.name}: --text on --${softName} over --${bgName}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('RFC-033 AC-12：9 位原创角色的白天/黑夜应援色在 roster.ts 与 characters.css 中一致且三层底色均 ≥ 4.5:1', async () => {
    const { CHARACTER_ROSTER } = await import('@client/characters/roster');
    const charCss = readFileSync(join(STYLES_DIR, 'characters.css'), 'utf8');
    const dayBlock = blockOf(CSS, /:root/);
    const nightBlock = blockOf(CSS, /\[data-theme=['"]night['"]\]/);
    for (const profile of CHARACTER_ROSTER) {
      const cssDay = hexVar(
        blockOf(charCss, new RegExp(`(?<!night['"]\\]\\s)\\[data-char=['"]${profile.id}['"]\\]`)),
        'char-accent',
      );
      const cssNight = hexVar(
        blockOf(
          charCss,
          new RegExp(`\\[data-theme=['"]night['"]\\]\\s+\\[data-char=['"]${profile.id}['"]\\]`),
        ),
        'char-accent',
      );
      expect(cssDay.toLowerCase(), `characters.css 白天 ${profile.id}`).toBe(
        profile.accentDay.toLowerCase(),
      );
      expect(cssNight.toLowerCase(), `characters.css 黑夜 ${profile.id}`).toBe(
        profile.accentNight.toLowerCase(),
      );

      for (const bg of ['bg', 'surface', 'surface-2']) {
        expect(
          contrast(cssDay, hexVar(dayBlock, bg)),
          `day ${profile.id} (${cssDay}) on --${bg}`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(cssNight, hexVar(nightBlock, bg)),
          `night ${profile.id} (${cssNight}) on --${bg}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('任何使用 --accent-soft* 背景的 CSS 规则及其后代选择器都不把前景色设为 --accent（防半透明跌破 AA）', () => {
    const files = allCssFiles();
    const softSelectors = new Set<string>();
    for (const file of files) {
      const blocks = file.content.match(/[^{}]+\{[^{}]+\}/g) ?? [];
      for (const rule of blocks) {
        if (!/background(?:-color)?\s*:\s*var\(--accent-soft/.test(rule)) continue;
        expect(
          rule,
          `${file.name} 存在 --accent-soft 背景搭配 color: var(--accent)，请改用 --selected-fg 或 --text`,
        ).not.toMatch(/(?:^|[;\s])color\s*:\s*var\(--accent\)/);
        const header = rule.slice(0, rule.indexOf('{'));
        for (const sel of header.split(',')) {
          const trimmed = sel.trim();
          if (trimmed !== '') softSelectors.add(trimmed);
        }
      }
    }
    expect(softSelectors.size).toBeGreaterThan(0);

    // 同步检查后代选择器（如 .os-compare__bubble--os .os-compare__label）
    for (const file of files) {
      const blocks = file.content.match(/[^{}]+\{[^{}]+\}/g) ?? [];
      for (const rule of blocks) {
        const brace = rule.indexOf('{');
        const body = rule.slice(brace + 1);
        if (!/(?:^|[;\s])color\s*:\s*var\(--accent\)/.test(body)) continue;
        const selectors = rule
          .slice(0, brace)
          .split(',')
          .map((s) => s.trim());
        for (const sel of selectors) {
          for (const softSel of softSelectors) {
            expect(
              sel.startsWith(`${softSel} `) || sel.startsWith(`${softSel}>`),
              `${file.name} 后代规则 "${sel}" 位于 --accent-soft 容器内却使用 color: var(--accent)`,
            ).toBe(false);
          }
        }
      }
    }
  });

  it('RFC-034 B3 回归锁：已出局卡片与席位容器不得因整块 opacity 衰减导致双态文字跌破 AA 4.5:1', () => {
    const themes = [
      { name: 'day', block: blockOf(CSS, /:root/) },
      { name: 'night', block: blockOf(CSS, /\[data-theme=['"]night['"]\]/) },
    ];
    const containerRuleRe =
      /\.(?:curtain__card|replay__seat-chip|seat-card|os-compare|thought|postmortem)[\w-]*$/;
    for (const file of allCssFiles()) {
      const blocks = file.content.match(/[^{}]+\{[^{}]+\}/g) ?? [];
      for (const rule of blocks) {
        const brace = rule.indexOf('{');
        const body = rule.slice(brace + 1);
        const opMatch = /(?:^|[;\s])opacity\s*:\s*(0?\.\d+)/.exec(body);
        if (opMatch === null) continue;
        const opacity = Number(opMatch[1]);
        if (opacity >= 1) continue;
        const selectors = rule
          .slice(0, brace)
          .split(',')
          .map((s) => s.trim());
        for (const sel of selectors) {
          if (!containerRuleRe.test(sel)) continue;
          for (const theme of themes) {
            const pageBg = rgbOf(hexVar(theme.block, 'bg'));
            for (const surfaceName of ['surface', 'surface-2'] as const) {
              const cardBg = composite(rgbOf(hexVar(theme.block, surfaceName)), opacity, pageBg);
              for (const fg of ['text', 'muted', 'ok', 'danger', 'gold'] as const) {
                const effFg = composite(rgbOf(hexVar(theme.block, fg)), opacity, pageBg);
                expect(
                  contrastRgb(effFg, cardBg),
                  `${file.name} ${sel} (opacity: ${opacity}) ${theme.name} --${fg} on --${surfaceName}`,
                ).toBeGreaterThanOrEqual(4.5);
              }
            }
          }
        }
      }
    }
  });
});

describe('RFC-032 AC-11 / AC-12 · CSS 兼容、清洁度与 STYLE-6 文件行数', () => {
  it('全部 CSS 不含 :has()、.night__stage、#fffdf8 及隐藏新手提示规则', () => {
    const files = allCssFiles();
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      expect(file.content, `${file.name} 含不兼容的 :has()`).not.toContain(':has(');
      expect(file.content, `${file.name} 残留死样式 .night__stage`).not.toContain('.night__stage');
      expect(file.content.toLowerCase(), `${file.name} 残留羊皮纸硬编码色`).not.toContain(
        '#fffdf8',
      );
      expect(file.content, `${file.name} 不得隐藏 .input__hint`).not.toMatch(
        /\.input__hint\s*\{[^}]*display\s*:\s*none/,
      );
      if (file.name === 'overlays.css') {
        expect(
          file.content,
          'overlays.css 必须全部使用主题变量，不得硬编码十六进制色值',
        ).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      }
    }
  });

  it('已清理死文件 PhaseClock.tsx 与 VoiceStage 调试 console.log', () => {
    expect(existsSync('src/client/components/PhaseClock.tsx')).toBe(false);
    const voiceStage = readFileSync('src/client/components/VoiceStage.tsx', 'utf8');
    expect(voiceStage).not.toContain('console.log');
  });

  it('RFC-028 AC-7：录音高亮按钮在 prefers-reduced-motion 下显式关闭脉冲动画', () => {
    const controlsCss = readFileSync(join(STYLES_DIR, 'controls.css'), 'utf8');
    expect(controlsCss).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*\.button--recording[\s\S]*animation:\s*none/,
    );
  });

  it('拆分后的样式文件与核心改造前端模块单文件均 ≤ 400 行（STYLE-6）', () => {
    const targets = [
      ...allCssFiles().map((file) => join(STYLES_DIR, file.name)),
      'src/client/App.tsx',
      'src/client/app-helpers.ts',
      'src/client/use-game-session.ts',
      'src/client/characters/roster.ts',
      'src/client/characters/expression.ts',
      'src/client/audio/sfx.ts',
      'src/client/audio/speech-input.ts',
      'src/client/use-game-sfx.ts',
      'src/client/use-voice-input.ts',
      'src/client/replay-helpers.ts',
      'src/client/replay-labels.ts',
      'src/client/components/CharacterAvatar.tsx',
      'src/client/components/VoiceInputButton.tsx',
      'src/client/components/SpeechInput.tsx',
      'src/client/components/NightAction.tsx',
      'src/client/components/PostmortemTurn.tsx',
      'src/client/components/PostmortemStages.tsx',
      'src/client/components/CurtainCall.tsx',
      'src/client/components/ReplayDrawer.tsx',
      'src/client/components/ReplayInspector.tsx',
      'src/client/components/ReplayPostmortemBar.tsx',
      'src/client/components/ThoughtCompareCard.tsx',
      'src/client/components/VoteBarSummary.tsx',
      'src/client/components/RoleArtSvg.tsx',
      'src/client/components/SeatRoster.tsx',
      'src/client/components/GalgameStage.tsx',
      'src/client/components/GameStageColumn.tsx',
      'src/client/components/ReplayShell.tsx',
      'src/client/components/TargetPicker.tsx',
      'src/client/components/TruthModal.tsx',
      'src/client/components/GameFooter.tsx',
      'src/client/components/TruthViewPanel.tsx',
      'src/client/pages/Home.tsx',
      'src/client/pages/ReplayPage.tsx',
    ];
    for (const filePath of targets) {
      const lines = readFileSync(filePath, 'utf8').split('\n').length;
      expect(lines, `${filePath} 为 ${lines} 行，超过 400 行上限`).toBeLessThanOrEqual(400);
    }
  });
});

describe('AC-14 · 状态有文字，不只靠颜色', () => {
  it('席位与状态条都不依赖颜色传达信息', () => {
    render(
      <>
        <StatusBar day={1} phase="DAY_SPEECH" aliveCount={3} remaining={30} speakingSeat={1} />
        <SeatGrid
          seats={[
            { seat: 1, alive: true, isSelf: true, hasSpoken: false, speaking: true },
            { seat: 2, alive: false, isSelf: false, hasSpoken: false, speaking: false },
          ]}
        />
      </>,
    );

    expect(screen.getByText('正在发言')).toBeTruthy();
    expect(screen.getByText('已出局')).toBeTruthy();
    expect(screen.getByRole('timer').textContent).toMatch(/秒/);
  });
});

describe('AC-15 · 读屏能读出身份、阶段与轮到谁', () => {
  it('公告文本包含三件事', () => {
    const text = boardAnnouncement(ctx());
    expect(text).toContain('1 号');
    expect(text).toContain('轮流发言');
    expect(text).toContain('轮到');
  });

  it('席位列表用 list/listitem 语义', () => {
    render(
      <SeatGrid
        seats={[{ seat: 1, alive: true, isSelf: true, hasSpoken: false, speaking: true }]}
      />,
    );
    expect(screen.getByRole('list')).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('board 的推导与公告一致', () => {
    const board = buildBoard(ctx());
    expect(board.speakingSeat).toBe(1);
  });
});

describe('C-116/C-119 · 焦点与对比度也有真浏览器以外的锁', () => {
  it('输入框的提示语与 aria-describedby 不会被删掉', async () => {
    const { SpeechInput } = await import('@client/components/SpeechInput');
    const { cleanup: clean } = await import('@testing-library/react');
    clean();

    const { getByLabelText, container } = render(
      <SpeechInput remaining={30} onSubmit={() => undefined} onSkip={() => undefined} />,
    );

    const box = getByLabelText('你的发言');
    expect(box.getAttribute('aria-describedby')).toBe('speech-hint');
    expect(container.querySelector('#speech-hint')?.textContent).toContain('你怀疑谁');
  });
});

describe('C-120 · 八个术语都被界面使用', () => {
  it('引导里的词汇表覆盖 TERMS 的全部标签', async () => {
    const { OnboardingHints } = await import('@client/components/OnboardingHints');
    const { TERMS } = await import('@shared/terms');
    const { cleanup: clean } = await import('@testing-library/react');
    clean();

    const { getAllByRole } = render(<OnboardingHints role="seer" goal="查验" />);
    const triggers = getAllByRole('button').filter((element) =>
      Object.values(TERMS).some((term) => term.label === element.textContent),
    );

    const required = ['刀', '验 / 查验', '放逐', '悍跳', '自曝', '屠边', '屠城', '垫飞'];
    const labels = new Set(triggers.map((element) => element.textContent));
    for (const label of required) {
      expect(labels.has(label), `缺少术语 ${label}`).toBe(true);
    }
    expect(triggers.length).toBeGreaterThanOrEqual(required.length);
  });
});
