import type { Delivery } from '../delivery';

const emotions: Record<Delivery['emotion'], string> = {
  natural: '自然接话',
  delighted: '轻快欣喜',
  curious: '带着疑问试探',
  defending: '急着澄清后稳住',
  firm: '笃定强调',
  gentle: '温和宽慰',
  teasing: '含笑打趣',
  regret: '懊恼后轻轻释然',
};
const levels = { 1: '情绪轻轻带过', 2: '自然起伏', 3: '情绪鲜明但不喊' };

export function deliveryCue(delivery?: Delivery): string {
  return delivery ? emotions[delivery.emotion] + '，' + levels[delivery.intensity] + '。' : '';
}
