import { createHash } from 'node:crypto';
import { finalTakes } from '../../voice-audition/families/final.mjs';

export const dest = 'reports/productions/half-vote';
export const vault = dest + '/studio';

// 以定选首句为基准，保留语种、预置音色、音高、语速、码率和后期。单句的旧表演指导不带入新剧本。
export function casting({ cast, scenes, cues }, profiles = finalTakes) {
  return scenes
    .filter((s) => s.seat)
    .map(({ seat, text }) => {
      const { key, name } = cast[seat - 1];
      const profile = profiles.find((t) => t.key === key);
      if (!profile?.style || !cues.get(text)) throw Error('缺少定选参数或演绎要求 ' + name);
      const request = { ...profile.request, text, instruction: profile.style + cues.get(text) };
      const job = recording(key, request);
      if (profile.sha256) {
        const master = profiles.find((t) => t.key === key && t.id === job.id);
        if (!master) throw Error('Grok 定稿对应的台词或演绎已变动，请核对复选 B 的录音');
        return { ...job, seat, name, master };
      }
      return { ...job, seat, name, tuning: profile.tuning };
    });
}

// 试听和正式入片共用同一份录音。只要语音请求不变就能复用。
export function recording(key, request) {
  const digest = createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 18);
  const id = key + '-' + digest;
  return { id, path: vault + '/' + id + '.json', request };
}
