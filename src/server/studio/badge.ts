import type { SeatId } from '@shared/domain';
import type { Scene } from '@shared/studio';

// 警徽只是公开线索。只用原警长的发言、公开移交和两位当事人的争论来选题。
function announcedTarget(line: string) {
  const clean = line.replace(/\s/g, '');
  const match =
    /^([1-9])号留到今晚我(?:来)?验[。！!]?$/.exec(clean) ??
    /^(?:我今晚|今晚我?)(?:会|先)?验([1-9])号[。！!]?$/.exec(clean);
  return match ? (Number(match[1]) as SeatId) : undefined;
}

export function badgeDispute(scenes: Scene[]) {
  for (const [index, transfer] of scenes.entries()) {
    if (transfer.kind !== 'event' || transfer.title !== '警徽移交' || transfer.night) continue;
    const move = /^([1-9]) 号把警徽移交给 ([1-9]) 号$/.exec(transfer.text);
    if (!move || !transfer.sheriff || Number(move[2]) !== transfer.sheriff) continue;
    const source = scenes
      .slice(0, index)
      .reverse()
      .find(
        (s) =>
          s.day === transfer.day - 1 &&
          s.kind === 'speech' &&
          !s.night &&
          s.title === '警长归票' &&
          s.seat === s.sheriff &&
          s.seat === Number(move[1]),
      );
    if (!source?.seat) continue;
    const lines = source.text
      .split(/(?<=[。？！!?])/u)
      .map((s) => s.trim())
      .filter((s) => s.includes('今晚') && s.includes('验'));
    const text = lines[0];
    const target = text && announcedTarget(text);
    if (!target || lines.length !== 1 || target === source.seat || target === transfer.sheriff)
      continue;
    const round = scenes.slice(index + 1);
    const vote = round.findIndex(
      (s) => s.day === transfer.day && s.title.startsWith('放逐') && s.board?.kind === 'vote',
    );
    if (vote < 0) continue;
    const floor = round
      .slice(0, vote)
      .filter(
        (s) => s.day === transfer.day && !s.night && s.kind === 'speech' && s.title === '轮流发言',
      );
    const i = floor.findIndex((s) => {
      const claim = s.text.replace(/\s/g, '');
      return (
        s.seat &&
        s.seat !== target &&
        claim.includes('警徽') &&
        claim.includes('我投' + target + '号') &&
        claim.includes('查杀') &&
        !/(?:不代表|不等于|不算|并非|不能当)(?:是)?查杀/u.test(claim)
      );
    });
    if (i < 0) continue;
    const claim = floor[i];
    if (!claim?.seat) continue;
    const answer = floor
      .slice(i + 1)
      .find(
        (s) =>
          s.seat === target &&
          s.text.includes('警徽') &&
          s.text.replace(/\s/g, '').includes(claim.seat + '号') &&
          /[？?]|不等于|不能/.test(s.text),
      );
    const before = round[vote];
    if (answer?.seat && before)
      return {
        claimant: claim.seat,
        target,
        claim,
        answer,
        before,
        quote: { source, text },
        to: transfer.sheriff,
      };
  }
}
