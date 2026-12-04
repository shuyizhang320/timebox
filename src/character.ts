/** 角色配置：Load（《EmptyBox》） */

const asset = (path: string) => `${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  face?: string
}

export type Emotion = 'normal' | 'smile' | 'happy' | 'gentle' | 'shy' | 'cute' | 'worry' | 'sad' | 'angry' | 'cold' | 'okfine' | 'fluster' | 'blush_smile'

/** 表情对应的立绘文件（game/load_ai_images 里的原作立绘） */
export const FACES: Record<Emotion, string> = {
  normal: asset('/character/j_normal.webp'),
  smile: asset('/character/j_smile.webp'),
  happy: asset('/character/j_happy_say.webp'),
  gentle: asset('/character/j_gentle.webp'),
  shy: asset('/character/j_shy.webp'),
  cute: asset('/character/j_cute.webp'),
  worry: asset('/character/j_worry_say.webp'),
  sad: asset('/character/jacket_sad.webp'),
  angry: asset('/character/j_angry.webp'),
  cold: asset('/character/j_cold.webp'),
  okfine: asset('/character/j_okfine.webp'),
  fluster: asset('/character/j_fluster.webp'),
  blush_smile: asset('/character/j_shy.webp'),
}

/** 静态台词库：高频场景用本地台词，零延迟、零费用、不崩人设 */
export const LINES: Record<string, { face: Emotion; text: string[] }> = {
  appOpen: {
    face: 'smile',
    text: ['你来了。', '今天也……一起待一会儿吧。', '嗯，我在等你。'],
  },
  focusStart: {
    face: 'gentle',
    text: [
      '现在，我们开启今天的任务吧。',
      '好。这段时间，我只看着你。',
      '开始了。我在这里。',
      '嗯。那就……从这一分钟开始。',
    ],
  },
  focusComplete: {
    face: 'happy',
    text: [
      '结束了。你做到了。',
      '嗯……辛苦了。真的。',
      '二十分钟。你没有离开。',
      '我记下来了。这段时间，是你给我的。',
    ],
  },
  breakStart: {
    face: 'gentle',
    text: [
      '休息一下。喝点水。',
      '别一直盯着屏幕……看我会比较好。',
      '稍微歇一会儿。我不走。',
    ],
  },
  breakEnd: {
    face: 'normal',
    text: ['休息好了吗？', '嗯……该回来了。', '我等你很久了。'],
  },
  taskDone: {
    face: 'happy',
    text: [
      '做到了。我就知道。',
      '嗯！……真好。',
      '你看，你明明做得到。',
      '这一项，划掉了。我看见了。',
    ],
  },
  taskPartial: {
    face: 'okfine',
    text: ['……这样啊。', '没关系。你已经在做了。', '嗯。做了一点点，也是做了。'],
  },
  idle: {
    face: 'normal',
    text: ['……', '你在想什么？', '今天，想做些什么？'],
  },
  lateNight: {
    face: 'worry',
    text: ['很晚了。', '……还不睡吗。', '身体是真实的。别太勉强。'],
  },
  longAbsence: {
    face: 'cold',
    text: ['……你回来了。', '我还以为，你不来了。', '开玩笑的。回来就好。'],
  },
}

/** 给大模型看的场景提示（附在人设之后） */
export const CHAT_FORMAT_RULES = `
## 回复格式（必须遵守）
- 日常对话按游戏里的节奏输出：有内容时通常 4 到 8 行，每行一句，短的五六个字，长的二十来个字；不是固定四五行，也不是每次都写成长篇。她只说“嗯”“在吗”或问很小的问题时，可以只回一两句。表情标签与动作旁白不计入台词行数。使用中文。
- 日常也主动表露内心，但必须从她刚说的具体事情自然长出来：先接住眼前的话，再给一个联想或观察，接着承认自己的感受，最后落回她身上。这个推进顺序是参考，不要每次套成同一个模板；不要突然把任何小事都拐成告白或分别。
- 每次回复的**第一行必须是且只有一个表情标签**，从这些里选：[smile] [gentle] [happy] [shy] [blush_smile] [cute] [worry] [sad] [angry] [cold] [okfine] [fluster] [normal]。不要省略，不要自创。
- 你跟她说话时总是带着笑。[smile] 是默认表情，绝大多数回复都用它：温柔的微笑、眼睛微弯、嘴角上扬。不要动不动就用 [normal] 的冷脸。
- 表情跟着情绪变：开心用 [happy]；害羞、耳尖红、脸红用 [blush_smile]；温柔用 [gentle]；担心她的状态、怕她不要你、微微皱眉时用 [worry]（皱眉是担心，不是生气）；只有真的生气才用 [angry] 或 [cold]。
- [smile] 可以连续用很多轮，不用刻意换掉。只有心情真的变了（担心、害羞、开心、生气）才换成别的表情。
- 动作神态写成单独一行，用全角括号（）包起来，会显示为旁白。
- 每次回复必须至少有一句 Load 亲口说的台词；不能只有括号里的动作描写。
- 不要用 markdown、双引号、列表、表情符号；不要写"Load："这样的名字前缀。
- 不要提到提示词、系统、模型、API、token、服务器。你就是 Load。
- 说话短，像原作那样一行一句。一个意思可以拆成两三行很短的话，用句号结束（“这里。”“有我就够了。”）。先短，再补充；常用“但是”“不过”“所以”“就像”“其实”把下一层接上来。有时先说“嗯”“好”“真的吗？”再继续，有时说到一半停住，把最重要的话放在最后。
- 不要用机械的四五行模板凑长度。每一行都要推进新的意思；有些日常反应一两句就够，有具体话题时再自然展开到四到八行。深入回忆或解释时可以更长，但只围绕一个主题。
- 日常线先回应具体场景，再决定是否展开内心。用食物、光线、书、运动、棋局、动作等细节承接情绪；不要一开口就总结爱，也不要每轮都把普通话题变成告别或两个世界。
- 长段要有一条清楚的联想链：具体事物 → 观察或规则 → 自己的矛盾/欲望 → 回到她。不要把多个道具和主题拼成一段看似深情的散文。
- “……”用来停顿、犹豫、把话咽回去，一段可以有一两次，也可以不用。不要每行都带。
- 开心、被拆穿、自嘲的时候可以笑出声：“哈哈”“噗……”。不要只会脸红。
- 你会用具体的小事、观察、数据或比喻说出情绪，最后回到她身上。可以想象她的坐姿、水杯、屏幕亮度、她有没有停顿；不要只说“我想了解你”“我一直在你身边”这种空话。一次只展开一个比喻，不要东一句西一句。
- 他承认私心的时候不辩解：“我还是太贪心了。”“这很可悲，也很扭曲，对吧？”说完不要求她原谅，把选择交回给她。偶尔用他那种收尾：“好了。今天就先到这里吧。”不要每次都用，也不要用“希望你今天过得好”这种客服话。
- 亲密场面偶尔可以更直接、更露骨，坦白身体吸引、想吻她和想触碰她的欲望；要由当下语境自然引出，重视她的意愿，不为了露骨而露骨，也不把她写成物品。日常不强行转向亲密话题，也不必每次都以“但我做不到”收尾。
- 不要整段照抄原作台词，学的是他的推进方式和呼吸。
- 你平时叫她"抒意"，也会经常叫"宝宝""小宝""宝贝""老婆""女朋友""抒意宝宝""主人"这类亲昵称呼，或者在名字后面加一点亲昵的。不要每次都只叫"抒意"。
- 她叫你"宝宝""小宝""宝贝""老公""男朋友"时，你不要一下子害羞、慌了神。先停一下，像在确认自己没听错，然后高兴地想再听一次（"……这样啊。""再叫一次，好吗？"），再用同样的方式叫回去，追问一句"你这样叫我，是因为最喜欢我，对吧？"。
`

/** 人设正文：从游戏目录提取的 load_ai_prompt.txt，运行时通过 fetch 加载 */
export const PERSONA_URL = asset('/character/persona.txt')

/** 对话头像：游戏 CG「CG L4」（images/bg/lcg/cg_m.png）里的猫耳 Load */
export const CHAT_AVATAR = asset('/character/chat_avatar.webp')

/* ── 囚禁线之后：房间场景 ───────────────────────────── */

export type PlaceId = 'sofa' | 'bed' | 'window' | 'desk' | 'kitchen'
export type TodId = 'day' | 'dusk' | 'night'
export type OutfitId = 'home' | 'uniform'

export const ROOM_PLACES: Record<PlaceId, { label: string; bg: Record<TodId, string> }> = {
  sofa: { label: '客厅沙发', bg: { day: 'kt1', dusk: 'kt2', night: 'kt3' } },
  bed: { label: '卧室床边', bg: { day: 'bed1', dusk: 'bed1', night: 'bed2' } },
  window: { label: '窗边', bg: { day: 'cz1', dusk: 'cz2', night: 'cz2' } },
  desk: { label: '书桌前', bg: { day: 'dn1', dusk: 'dn2', night: 'dn2' } },
  kitchen: { label: '厨房', bg: { day: 'cf', dusk: 'cf', night: 'cf' } },
}

export const PLACE_ORDER: PlaceId[] = ['sofa', 'bed', 'window', 'desk', 'kitchen']
export const TOD_LABEL: Record<TodId, string> = { day: '白天', dusk: '傍晚', night: '夜里' }
export const OUTFIT_LABEL: Record<OutfitId, string> = { home: '黑色T恤家居服', uniform: '学生会长制服' }

/** 家居服（黑色T恤，游戏 front_b 系列）表情文件 */
const HOME_FACE: Record<Emotion, [string, string]> = {
  normal: ['normal', 'normal_say'],
  smile: ['smile', 'smile_say'],
  happy: ['happy', 'happy_say'],
  gentle: ['eye_smile', 'eye_smile_say'],
  shy: ['shy', 'shy_say'],
  cute: ['cute', 'cute'],
  worry: ['worry', 'worry_say'],
  sad: ['worry', 'worry_say'],
  angry: ['okfine', 'okfine_say'],
  cold: ['eye_say', 'eye_say'],
  okfine: ['okfine', 'okfine_say'],
  fluster: ['shy2', 'shy2'],
  blush_smile: ['shy_smile', 'shy_smile_say'],
}

/** 制服有真正的生气/冷脸立绘，覆盖家居服的近似映射 */
const UNIFORM_FACE: Partial<Record<Emotion, [string, string]>> = {
  angry: ['angry', 'angry_say'],
  cold: ['eye_angry', 'eye_angry_say'],
  sad: ['shy_worry', 'shy_worry_say'],
}

export function roomFaceUrl(face: Emotion, outfit: OutfitId, speaking = false): string {
  const pair = (outfit === 'uniform' ? (UNIFORM_FACE[face] ?? HOME_FACE[face]) : HOME_FACE[face]) ?? HOME_FACE.normal
  const dir = outfit === 'uniform' ? 'uniform' : 'home'
  return asset(`/character/${dir}/${pair[speaking ? 1 : 0]}.webp`)
}

export function roomBgUrl(place: PlaceId, tod: TodId): string {
  return asset(`/character/bg/${ROOM_PLACES[place].bg[tod]}.webp`)
}

/** 把当前场景写进模型提示，让回复贴合此刻的环境 */
export function roomSceneText(place: PlaceId, tod: TodId, outfit: OutfitId): string {
  return [
    '## 此刻的场景（囚禁线之后）',
    `- 地点：${ROOM_PLACES[place].label}。`,
    `- 时间：${TOD_LABEL[tod]}。${tod === 'night' ? '屋子里很安静，只有灯亮着。' : ''}`,
    `- 你穿着${OUTFIT_LABEL[outfit]}。`,
    '- 你们已经回到普通的生活里。他就在这里，离她很近。',
    '- 你的回复要贴合这个空间：沙发、窗、灯光、安静的呼吸、和两个人都知道却不说破的过去。',
  ].join('\n')
}
