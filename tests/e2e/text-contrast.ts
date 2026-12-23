import { expect, type Page } from '@playwright/test';

/** 合成可见文字下的每一层，在渐变底面上核对各色标，保留最不利的对比度。 */
export async function checkText(page: Page, selector: string, minimum = 1) {
  const ratios = await page.locator(selector).evaluateAll((elements) => {
    const rgb = (value: string) => {
      const channels = value.match(/[\d.]+/g)?.map(Number) ?? [];
      const [r, g, b, alpha = 1] = channels;
      if (!value.startsWith('rgb') || r === undefined || g === undefined || b === undefined)
        throw Error('无法核对颜色 ' + value);
      return { r, g, b, alpha };
    };
    const channel = (value: number): number => {
      const scaled = value / 255;
      return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (r: number, g: number, b: number) =>
      0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

    const samples: number[] = [];
    for (const el of elements) {
      if (!el.textContent?.trim()) continue;
      const range = new Range();
      range.selectNodeContents(el);
      const visible = [...range.getClientRects()].some(
        (r) =>
          r.width > 0 &&
          r.height > 0 &&
          el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
      );
      if (!visible) continue;
      const text = rgb(getComputedStyle(el).color);
      const sample = (r: number, g: number, b: number) => {
        const fg = luminance(
          r + text.alpha * (text.r - r),
          g + text.alpha * (text.g - g),
          b + text.alpha * (text.b - b),
        );
        const bg = luminance(r, g, b);
        samples.push((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05));
      };
      let r = 0,
        g = 0,
        b = 0,
        remaining = 1;
      for (let node: Element | null = el; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.opacity !== '1') throw Error('文字存在额外的透明度 ' + node.className);
        if (!remaining) continue;
        if (style.backgroundImage !== 'none') {
          // 使用浏览器将 color-mix 计算出的色标转换为 sRGB，未知图片或透明色标不能当作纯色。
          const gradient = style.backgroundImage;
          const stops = gradient.match(/(?:rgba?|color)\([^)]+\)/g) ?? [];
          if (
            !/^(linear|radial)-gradient\(/.test(gradient) ||
            stops.length < 2 ||
            gradient.includes('url(')
          )
            throw Error('无法核对底面 ' + gradient);
          const ctx = document
            .createElement('canvas')
            .getContext('2d', { willReadFrequently: true });
          if (!ctx) throw Error('无法读取浏览器合成色');
          for (const stop of stops) {
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = 'transparent';
            ctx.fillStyle = stop;
            ctx.fillRect(0, 0, 1, 1);
            const pixel = ctx.getImageData(0, 0, 1, 1).data;
            if (pixel[3] !== 255) throw Error('透明色标 ' + stop);
            const [red, green, blue] = pixel;
            if (red === undefined || green === undefined || blue === undefined)
              throw Error('缺少颜色通道');
            sample(r + remaining * red, g + remaining * green, b + remaining * blue);
          }
          remaining = 0;
          continue;
        }
        const color = rgb(style.backgroundColor);
        r += remaining * color.alpha * color.r;
        g += remaining * color.alpha * color.g;
        b += remaining * color.alpha * color.b;
        remaining *= 1 - color.alpha;
        if (!remaining) sample(r, g, b);
      }
      if (remaining > 0) throw Error('未找到完整背景 ' + el.className);
    }
    return samples;
  });
  expect(ratios.length, selector + ' 可见文字不足').toBeGreaterThanOrEqual(minimum);
  for (const value of ratios) expect(value, selector).toBeGreaterThanOrEqual(4.5);
}
