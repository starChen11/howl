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
  function luminance(hex: string): number {
    const value = hex.replace('#', '');
    const rgb = [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16) / 255);
    const linear = rgb.map((channel) =>
      channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
  }

  function contrast(a: string, b: string): number {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
  }

  it('白天 :root 与黑夜 [data-theme="night"] 均定义 --border，且文字与语义色在三背景上 ≥ 4.5:1', () => {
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
      expect(
        contrast(hexVar(theme.block, 'btn-primary-fg'), hexVar(theme.block, 'accent')),
        `${theme.name}: primary button fg on accent`,
      ).toBeGreaterThanOrEqual(4.5);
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
    }
  });

  it('已清理死文件 PhaseClock.tsx 与 VoiceStage 调试 console.log', () => {
    expect(existsSync('src/client/components/PhaseClock.tsx')).toBe(false);
    const voiceStage = readFileSync('src/client/components/VoiceStage.tsx', 'utf8');
    expect(voiceStage).not.toContain('console.log');
  });

  it('拆分后的样式文件与核心改造前端模块单文件均 ≤ 400 行（STYLE-6）', () => {
    const targets = [
      ...allCssFiles().map((file) => join(STYLES_DIR, file.name)),
      'src/client/App.tsx',
      'src/client/app-helpers.ts',
      'src/client/use-game-session.ts',
      'src/client/components/GameFooter.tsx',
      'src/client/components/TruthViewPanel.tsx',
      'src/client/pages/Home.tsx',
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
