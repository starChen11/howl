import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectionFooter } from '@client/studio/ProjectionDetails';
import { CHARACTER_IDS } from '@shared/characters';
import { SEAT_IDS } from '@shared/domain';
import { submissionDescription } from '@shared/studio-description';
import { FAMILY_IDS } from '@shared/studio-families';
import type { StudioActor } from '@shared/studio';

const cast: StudioActor[] = FAMILY_IDS.map((family, i) => {
  const seat = SEAT_IDS[8 - i],
    character = CHARACTER_IDS[i];
  if (!seat || !character) throw Error('缺少测试席位');
  return { seat, character, family, role: 'wolf', model: '路由编号' };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('九家投稿简介只有一份完整声明，与座次、型号和对局无关，旧立绘不套用', () => {
  const text = submissionDescription(cast);
  expect(text).toMatch(/^【角色形象及素材声明】\n/);
  expect(text?.match(/【角色形象及素材声明】/g)).toHaveLength(1);
  expect(text).toContain('个人非商业');
  expect(text).toContain('「溟月」原作者为 @上善无形');
  expect(text).toContain('@ZipZipPipe');
  expect(text).toContain('https://www.pixiv.net/artworks/148186519');
  expect(text).toContain('https://github.com/HABAI182/ai-girls-atlas');
  expect(text).toContain('https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans');
  expect(text).toMatch(/不代表相关模型厂商的官方形象及立场。\n$/);
  expect(text).not.toMatch(/参赛席位|本集看点|配音|配乐|置顶|wolf|路由编号/);
  expect(submissionDescription([...cast].reverse())).toBe(text);
  expect(submissionDescription(cast.map(() => ({})))).toBeUndefined();
});

it('网页导出后可另存含完整署名的纯文本简介', async () => {
  vi.useFakeTimers();
  const save = vi.fn<(blob: Blob) => string>(() => 'blob:description');
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = save;
    },
  );
  let file = '';
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    file = this.download;
  });
  render(
    <ProjectionFooter
      title="悬疑推理"
      id="test"
      list={[
        {
          part: 'review',
          cast,
          path: '',
          scene: {
            kind: 'reveal',
            title: '身份揭晓',
            text: '胜方',
            marker: crypto.randomUUID(),
            out: [],
            day: 2,
            night: false,
          },
        },
      ]}
      loading={false}
      note=""
      files={{ subtitles: '', chapters: '章节' }}
      exporting={false}
      save={vi.fn()}
      cancel={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '投稿简介 TXT' }));
  expect(file).toBe('Howl-悬疑推理-test-投稿简介.txt');
  expect(await save.mock.calls[0]?.[0].text()).toBe(submissionDescription(cast));
});
