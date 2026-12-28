import { describe, expect, it } from 'vitest';
import { dialoguePlayer, mixDialogue } from '@client/voice-audio';

describe('合录节奏', () => {
  it('只剪中间的长静音，保留句首句尾、短气口并控制峰值', () => {
    const frame = 240;
    const input = new Float32Array(100 * frame);
    input.fill(0.2, 10 * frame, 20 * frame);
    input.fill(-0.2, 70 * frame, 90 * frame);
    input[11 * frame] = 1;
    const x = mixDialogue(input.slice(), 'char-02');
    expect(x.length).toBe((100 - (50 - 16)) * frame);
    expect(x[10 * frame - 1]).toBe(0);
    expect(x[10 * frame]).toBeGreaterThan(0);
    expect(x[36 * frame]).toBeLessThan(0);
    expect(x[x.length - 10 * frame]).toBe(0);
    expect(x[11 * frame]).toBeLessThanOrEqual(29000 / 32768);
    expect(mixDialogue(input.slice(), 'char-03')).toHaveLength(82.5 * frame);
    expect(mixDialogue(input.slice(), 'char-08')).toHaveLength(input.length);
  });

  it('雪音使用原音高加速，其他角色按合成语速播放', () => {
    const yuki = dialoguePlayer('blob:sample', 'char-05');
    expect(yuki.preservesPitch).toBe(true);
    expect(yuki.playbackRate).toBe(1.06);
    expect(dialoguePlayer('blob:sample', 'char-02').playbackRate).toBe(1);
  });
});
