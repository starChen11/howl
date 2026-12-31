import type { StudioActor } from './studio';
import { FAMILY_IDS } from './studio-families.ts';

/** 可整段复制到投稿框，标题、置顶留言和制作备忘另存。 */
export const FAMILY_DESCRIPTION = `【角色形象及素材声明】

本视频为个人非商业 AI 趣味对战二次创作。

角色形象参考 ZipZipPipe 创作的 AI 娘系列设定，由 AI 辅助重新绘制角色立绘、头像及表情，并针对本视频进行适配与后期制作。

其中 DeepSeek 鲸鱼娘「溟月」原作者为 @上善无形，DeepSeek 女仆形象由 @ZipZipPipe 二次设计。相关形象及本作对该形象的二次创作沿用 CC BY-NC-SA 4.0 协议共享。

原始人物设定（ZipZipPipe 人物设定集）
https://www.pixiv.net/artworks/148186519

素材整理来源（AI Girls Atlas）
https://github.com/HABAI182/ai-girls-atlas

许可协议（CC BY-NC-SA 4.0）
https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans

本视频中的 AI 拟人形象、性格及对局表现仅供娱乐，不代表相关模型厂商的官方形象及立场。
`;

export function submissionDescription(cast: readonly Pick<StudioActor, 'family'>[]) {
  const used = new Set(cast.map((actor) => actor.family));
  return FAMILY_IDS.every((family) => used.has(family)) ? FAMILY_DESCRIPTION : undefined;
}
