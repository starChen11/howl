import { writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { dir, main, reserve, twins, sources, credits } from './cast.mjs';

export async function checkReferences(filenames = Object.keys(sources)) {
  for (const filename of filenames) {
    const source = sources[filename];
    const data = await readFile(resolve(dir, 'reference', filename));
    if (createHash('sha256').update(data).digest('hex') !== source.sha256)
      throw new Error('校对源图失败 ' + filename);
  }
}
export const creditLine =
  'ZipZipPipe 绘制及设计  ·  DeepSeek 原型 上善无形  ·  据 AI Girls Atlas 收录版本  ·  仅限非商业内部试镜';
export const attribution = `<details><summary>立绘出处与使用说明</summary>
<p>主阵容与备选按 <a href="${credits.original}">ZipZipPipe 人物设定集</a>原图排版。DeepSeek 的鲸鱼娘原型为上善无形创作，女仆设定为 ZipZipPipe 二创。OPUS 采用 Claude 家族设定，DOUBAO 采用带豆包头套的 Seed 版。</p>
<p>两款 GPT 同时出场时，Astra 沿用常规立绘，Sol 采用 <a href="${credits.chibi}">《大 AI 和小 AI 们》</a>中同作者的 Q 版展示帧。版本与外形的选择仅为本次试配。图像文件保持原样。各图按版面同比缩放、局部取景，未重画。</p>
<p>本机非商业试镜。<a href="${credits.catalogue}">逐图来源与许可登记</a> · <a href="${credits.creator}">作者声明</a> · DeepSeek 图按档案标明 <a href="${credits.share}">CC BY-NC-SA 4.0</a>，MiniMax 图有署名和非商用要求。其他图片按各自声明，仅供内部对照，公开发布或商用前须另核授权。模型名称属各自品牌，人物、台词与选声不代表厂商。</p></details>`;
export async function makeAlbum() {
  await checkReferences();
  const cards = (list, mode) =>
    list
      .map(
        (a, i) =>
          `<a class="card" href="reference/${a.image}" style="--c:${a.color}"><div class="bar"><span>${mode === 'primary' ? String(i + 1).padStart(2, '0') : mode === 'backup' ? '备选' : i ? '年轻版' : '成熟版'}</span><strong>${a.name}</strong></div><img src="reference/${a.image}" alt="${a.name} 社区设定原图"/><div class="caption">${a.tag}</div></a>`,
      )
      .join('');
  const html = `<!DOCTYPE html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Howl · 中文声演选角图录</title><style>
*{box-sizing:border-box}html{background:#f1efe8;color:#201f2c;font-family:"Microsoft YaHei",Arial,sans-serif}body{margin:0 auto;max-width:1800px;padding:32px 3%}header,.bar,footer{display:flex;align-items:center;justify-content:space-between}.mast{font:italic 800 42px Georgia;color:#752137;margin-right:.5em}.kicker{font-size:13px;letter-spacing:3px;color:#752137}header{border-bottom:2px solid;padding-bottom:13px}h1{font:650 30px "Microsoft YaHei";margin:0}h1 b{font:400 15px "Microsoft YaHei";color:#6b6670;margin-left:20px}.grid{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin:18px 0 12px}.card{background:white;display:block;text-decoration:none;color:var(--c);border-top:4px solid;min-width:0;padding:8px 14px 10px}.card:last-child{background:#fffaf1;border-top-style:dashed}.bar{padding:0 0 5px;gap:5px}.bar strong{font:700 clamp(18px,1.45vw,27px) Georgia,serif}.bar span,.caption{font:600 14px "Microsoft YaHei"}.caption{text-align:center;letter-spacing:3px;margin-top:4px}img{height:clamp(252px,19vw,362px);width:100%;display:block;object-fit:contain}.card:hover,.card:focus-visible{outline:2px solid}footer{font-size:13px;color:#514f5f}h2{font-size:24px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:14px}.pair .card{border-top-style:solid;background:#fff}.pair img{height:62vh}details{font-size:15px;line-height:1.9;margin:24px auto}summary,a{cursor:pointer;color:#61243b}section{margin:42px auto 20px;max-width:960px}p{line-height:1.8}
</style><header><h1><span class="mast">Howl</span>模型家族试镜<b>九席 · 一位备选</b></h1><span class="kicker">中文声演　/　立绘原设</span></header>
<div class="grid">${cards(main, 'primary')}${cards(reserve, 'backup')}</div>
<footer><span>${creditLine}</span><span>点击立绘查看原图</span></footer>
<section><h2>当两款 GPT 同桌</h2><p>只来一款时沿用上面的常规形象。两款一起试镜时，Astra 采用常规比例，Sol 采用原作者的 Q 版。这里的年龄感由选角决定。</p><div class="pair">${cards(twins, 'twin')}</div>${attribution}</section></html>`;
  await writeFile(dir + '/album.html', html);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1720, height: 1150 } });
    await page.goto(pathToFileURL(resolve(dir, 'album.html')).href);
    const end = await page.evaluate(async () => {
      await Promise.all([...document.images].map((img) => img.decode()));
      return Math.ceil(document.querySelector('footer').getBoundingClientRect().bottom) + 22;
    });
    await page.screenshot({
      path: dir + '/lineup.jpg',
      quality: 95,
      clip: { x: 0, y: 0, width: 1720, height: end },
    });
  } finally {
    await browser.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await makeAlbum();
