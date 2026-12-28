import { CAST } from './cast.mjs';
import { dialogueTake } from './finals.mjs';
import { ORIGINALS } from './originals.mjs';
import { TAKES } from './sumire.mjs';
import { YUZU } from './yuzu.mjs';

export const ENSEMBLE_DIR = 'reports/voice-audition-ensemble';
export const LANGUAGES = ['zh', 'ja'];

// 只在这段虚构对话中按立绘编号排座。沿用选定的演绎和后期，雪音用 Y1 合成后再做 Y2。
const sumire = TAKES.find((v) => v.take === 'C');
const selected = [
  { ...CAST[0], label: 'T3', compact: false },
  { ...CAST[1], label: 'Y2', compact: false },
  { ...CAST[2], ...sumire, name: CAST[2].name, label: sumire.take, compact: false },
  ...YUZU.filter((v) => v.locked || v.label === 'V1').map((v) => ({
    ...v,
    portrait: ORIGINALS.find((p) => p.name === v.name).portrait,
  })),
];
export const ENSEMBLE = selected.sort((a, b) => Number(a.portrait) - Number(b.portrait));

// 席位、中文台词、日语口语、两版共用的表演提示。角色所说的查验都是席间发言。
export const TURNS = [
  [
    1,
    '先说好哦，第一个出局的，负责洗杯子！',
    'ねえ、最初に脱落した人が、コップを洗うんだよ！',
    '笑着提议一个好玩的赌注，强调洗杯子。',
  ],
  [
    3,
    '九个都洗？那我可得撑到最后啦！',
    'えっ、ここのつも？　じゃあ、最後まで生き残らなきゃ！',
    '先惊讶地反问，接着笑着给自己打气。',
  ],
  [
    9,
    '行啊。那两位预言家，谁先报结果？',
    'じゃ、占い師のお二人さん。結果はどっちから？',
    '笑着把话题拉回游戏，干脆地问两边。',
  ],
  [
    5,
    '我先吧。昨晚查验的是六号，她是好人。',
    '私から。ゆうべ六番さんを占ったよ。白だった。',
    '平静自信地报出查验结果，六号和结果要清楚。',
  ],
  [
    6,
    '听见没？我都说了我不是狼嘛！',
    'ほらね？　私、狼じゃないって言ったでしょ！',
    '得意地轻轻哼笑，尾音翘起来。',
  ],
  [
    8,
    '好巧呀，我验的也是六号。可我这边，是狼哦。',
    'あれ、同じだね。私も六番さん。でも、こっちは黒だよ。',
    '靠近一点，前半句含笑，最后故意轻轻落下。',
  ],
  [
    6,
    '哈？你就这么想让我洗杯子啊？',
    'はあ？　そんなに私にコップ洗わせたいの？',
    '先愣了一下，再气鼓鼓地反问，故作不满。',
  ],
  [
    7,
    '好啦，先听听她们为什么都选了你吧。',
    'まあまあ、二人ともどうしてあなたを選んだのか、聞いてみようよ。',
    '笑着打圆场，温柔地安抚身边的朋友。',
  ],
  [
    2,
    '啊，我记得六号问过，狼人能咬自己吗？',
    'そういえば、ろくばんさん、狼って自分をかめるのって聞いてたよね？',
    '轻声想起一个细节，像在偷偷学朋友好奇的口气。',
  ],
  [
    5,
    '嗯，她一拿到牌就问了，我才去验她的。',
    'うん。カードをもらってすぐ聞いてたから、占ったの。',
    '语气自然笃定，像是很顺口地解释理由。',
  ],
  [
    9,
    '那八号呢？你也听见了？',
    'じゃあ、はちばんさんは？　君も聞いてた？',
    '利落地转向另一边，稍带试探地追问。',
  ],
  [
    8,
    '听见啦。不过嘛，我在意的是她那两颗小虎牙。',
    '聞いたよ。でも、気になったのは、あのかわいいやえば。',
    '故作无辜，后半句藏着笑，轻声打趣。',
  ],
  [
    3,
    '小虎牙？那桃奈也有啊！',
    'えっ、やえば？　ももなにもあるよ！',
    '像发现了什么新鲜事，忍不住笑着接话。',
  ],
  [
    1,
    '我？我的小虎牙只用来咬饼干呀！',
    'えっ、私？　この歯でかむのはクッキーだけだよ！',
    '突然被点名，先惊讶，再可爱地为自己辩解。',
  ],
  [
    4,
    '等等，她问那句话的时候，我还在洗牌呢。',
    '待って。あのとき、私まだカードを切ってたよ。',
    '像突然想通了，先轻声叫停，强调当时还在洗牌。',
  ],
  [
    2,
    '那五号，她手里那张牌，是谁发的呀？',
    'じゃあ、五番さん。そのカード、誰が配ったの？',
    '轻轻挑起疑问，像发现了秘密，温柔又有一点狡黠。',
  ],
  [
    4,
    '咦？五号，你怎么连袖子都挽好了？',
    'あれ、ごばんさん、もう腕まくりしてるの？',
    '发现对方的小动作，忍着笑追问，语气忽然变亮。',
  ],
  [
    7,
    '那你洗，我帮你擦，好不好？',
    'ふふっ、じゃあ、洗うのはお願いね。私が拭くから。',
    '轻轻笑出声，温柔地凑近提出帮忙，亲切收尾。',
  ],
];

export const ensemblePath = (lang, i) => ENSEMBLE_DIR + '/' + lang + '-' + (i + 1) + '.json';

export function* ensembleRequests(clones, sample) {
  for (const [i, [seat, zh, ja, cue]] of TURNS.entries()) {
    if (sample && i >= 2) break;
    const v = ENSEMBLE[seat - 1];
    for (const language of LANGUAGES) {
      const path = ensemblePath(language, i);
      const line = language === 'zh' ? zh : ja;
      if (v.label === 'T3' || v.label === 'Y2') {
        const peach = v.label === 'T3';
        yield {
          path,
          language,
          voiceId: peach ? clones[0] : v.preset,
          ...dialogueTake(peach ? 'T3' : 'Y1', [peach ? 0 : 1, zh, line, cue], language),
        };
        continue;
      }
      const intro =
        language === 'zh'
          ? '用自然的普通话为动画游戏中的年轻成年女性配音，和朋友围桌玩狼人杀，像接朋友的话，贴近话筒的干净棚录人声。'
          : '用自然的东京标准日语为日系动画游戏中的年轻成年女性配音，和朋友当面玩人狼，贴近话筒的干净棚录人声。';
      yield {
        path,
        language,
        voiceId: 'multi_female_' + v.voice + '_v3_uranus_bigtts',
        text: (language === 'ja' ? '……' : '') + line,
        pitch: v.pitch,
        speed: v.speed,
        instruction: intro + v.acting + cue,
      };
    }
  }
}
