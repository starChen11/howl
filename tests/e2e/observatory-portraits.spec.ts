import { expect, test } from '@playwright/test';

import { CHARACTER_ROSTER, type CharacterId } from '../../src/client/characters/roster';

// 在原画 384 × 512 的坐标下取样。指定发束、袖口与腰身围住的负空间，
// 不用亮度判断透明度，以免衬衣、发饰与眼睛高光被一同抠除。
const gaps: Record<CharacterId, [number, number][]> = {
  'char-01': [[245, 412]],
  'char-02': [
    [265, 196],
    [297, 435],
  ],
  'char-03': [[266, 403]],
  'char-04': [
    [257, 392],
    [275, 188],
  ],
  'char-05': [[92, 347]],
  'char-06': [
    [154, 217],
    [248, 226],
    [53, 346],
    [247, 397],
  ],
  'char-07': [[102, 173]],
  'char-08': [
    [348, 372],
    [295, 430],
  ],
  'char-09': [[229, 246]],
};

test('观星室 · 四种表情的发丝和手臂间透景，浅色衣物与眼睛高光保留', async ({ page }) => {
  await page.goto('/');
  const portraits = CHARACTER_ROSTER.map(({ id, portrait, expressions }) => ({
    id,
    files: [portrait, ...Object.values(expressions)],
    holes: gaps[id],
  }));
  expect(portraits).toHaveLength(9);
  const errors = await page.evaluate(async (characters) => {
    function sameOutline(a: Uint8ClampedArray, b: Uint8ClampedArray) {
      if (a.length !== b.length) return false;
      for (let i = 3; i < a.length; i += 4) {
        if (a[i] !== b[i]) return false;
      }
      return true;
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw Error('无法读取立绘');
    const failures: string[] = [];
    for (const { id, files, holes } of characters) {
      if (new Set(files).size !== 4) failures.push(id + ' 缺少表情');
      let base: Uint8ClampedArray | undefined;
      for (const file of files) {
        const img = new Image();
        img.src = file;
        await img.decode();
        const w = (canvas.width = img.naturalWidth);
        const h = (canvas.height = img.naturalHeight);
        ctx.drawImage(img, 0, 0);
        const { data } = ctx.getImageData(0, 0, w, h);
        const alpha = (x: number, y: number) =>
          data[4 * (Math.floor(((y + 0.5) * h) / 512) * w + Math.floor(((x + 0.5) * w) / 384)) + 3];
        for (const [x, y] of holes) {
          if (alpha(x, y) !== 0) failures.push(file + ' 有底色 ' + x + ',' + y);
        }
        if (alpha(5, 5) !== 0 || alpha(190, 160) !== 255 || alpha(190, 360) !== 255)
          failures.push(file + ' 人物或外部透明度错误');
        if (id === 'char-06' && (alpha(148, 308) !== 255 || alpha(193, 156) !== 255))
          failures.push(file + ' 衬衫或眼睛高光缺失');
        if (w * 4 !== h * 3 || w < 576 || h < 768) failures.push(file + ' 尺寸不符');
        if (base && !sameOutline(base, data)) failures.push(file + ' 切换表情时轮廓变化');
        base ??= data;
      }
    }
    return failures;
  }, portraits);
  expect(errors).toEqual([]);
});
