import type { Reel, Scene } from '../../src/shared/studio';
import type { Plan } from '../../src/server/studio/edition';

/** 首期人工试剪。编号只在这一份已核对的公开片源里有效，绝不拿到下一局套用。 */
export function pilot(publicGame: Reel): Plan {
  // 首版试剪单按三页规则和入座之后的镜头编号，片头改动不改变原发言的定位。
  const first = publicGame.scenes.findIndex((s) => s.kind !== 'opening');
  function at(index: number, seat: number, fragment: string): Scene {
    const source = publicGame.scenes[first + index - 4];
    if (
      !source ||
      source.kind !== 'speech' ||
      source.seat !== seat ||
      !source.text.includes(fragment)
    )
      throw new Error('公开原片不匹配，请重新核对首期试剪单 · 第 ' + (index + 1) + ' 幕');
    return source;
  }
  const line = (index: number, seat: number, text: string) => ({
    source: at(index, seat, text),
    text,
  });
  const claim = line(14, 8, '还有哪点让你信他？');
  const response = line(15, 9, '怎么不先问这票的理由？');
  const question = line(37, 5, '6号，你当时也听见了，觉得他是听岔了吗？');
  const answer = line(38, 6, '5号，我也想过他是不是听岔了。');
  return {
    title: '漏听的半句',
    hook: '警长想弄清谁听错了。她问对人了吗？',
    outro: '再坐一桌，堇雾还会先问铃兰吗？',
    faces: [5, 6],
    preview: [
      { ...question, from: 10.61, to: 13.65, seconds: 3.25 },
      { ...answer, from: 0, to: 3.48, seconds: 3.75 },
    ],
    choice: {
      before: question.source,
      title: '一句话，两种听法',
      question: '换你当警长，你会先问谁？',
    },
    omit: [at(6, 3, '不跳预言家')],
    summary: {
      title: '谁会投 7 号？',
      seconds: 5.5,
      lines: [
        line(17, 2, '救人要是真的，我今天就改投你。'),
        line(18, 3, '我现在偏投7号！'),
        line(19, 4, '现在我偏投7号。'),
      ],
    },
    details: new Map([
      [
        at(8, 8, '查杀').marker,
        { label: '刚才的说法', quotes: [line(7, 7, '昨晚验了5号，是金水。')] },
      ],
      [response.source.marker, { label: '桃奈刚才问了什么？', quotes: [claim] }],
      [at(16, 1, '投票理由').marker, { label: '原话对照', quotes: [claim, response] }],
      [
        at(32, 9, '改票').marker,
        { label: '昨天的追问', quotes: [line(27, 7, '是哪句话让你改了主意？')] },
      ],
      [question.source.marker, { label: '第一天的两句原话', quotes: [claim, response] }],
      [answer.source.marker, { label: '警长刚刚问她', quotes: [question] }],
      [
        at(40, 5, '今天归9号').marker,
        { label: '铃兰的判断', quotes: [line(38, 6, '今天我还是偏投9号。')] },
      ],
      [at(43, 9, '我是猎人').marker, { label: '警长归票', quotes: [line(40, 5, '今天归9号。')] }],
    ]),
    thoughts: [at(21, 6, '我警长票就给了8号'), answer.source],
    replay: answer.source,
    interview: [4, 5, 6, 8],
  };
}
