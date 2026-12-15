import type { Emotion } from './character'

/** 台词拆分与表情判断：房间逐句显示和语音朗读共用 */
export interface DialogueSegment {
  text: string
  /** true = 括号里的动作/神态，显示为旁白；false = Load 亲口说的台词 */
  aside: boolean
}

/** 把一句台词再按中文标点切开，避免一段里挤好几句 */
function splitSpeech(text: string): DialogueSegment[] {
  const parts = text.match(/[^。！？!?；;]+[。！？!?；;]+|[^。！？!?；;]+$/g) ?? [text]
  return parts.map((p) => ({ text: p.trim(), aside: false })).filter((s) => s.text)
}

/** 把模型回复拆成逐句显示：动作旁白单独一句，台词按标点断句 */
export function splitDialogue(raw: string): DialogueSegment[] {
  const out: DialogueSegment[] = []
  for (const line of raw.split('\n')) {
    // 去掉模型偶尔输出的分隔线，例如 -----明天早上我做饭
    const trimmed = line.trim().replace(/^[-—=_·\s]{2,}/, '').trim()
    if (!trimmed || /^[-—=_·\s]+$/.test(trimmed)) continue
    // 模型偶尔漏写右括号（如「（他看着你。」），整行仍按动作旁白处理
    if (/^[（(]/.test(trimmed) && !/[）)]\s*$/.test(trimmed)) {
      out.push({ text: trimmed, aside: true })
      continue
    }
    // 兼容全角（）和半角()两种括号动作
    const braces = /（[^）]*）|\([^)]*\)/g
    let cursor = 0
    let m: RegExpExecArray | null
    while ((m = braces.exec(trimmed))) {
      if (m.index > cursor) out.push(...splitSpeech(trimmed.slice(cursor, m.index)))
      out.push({ text: m[0], aside: true })
      cursor = m.index + m[0].length
    }
    if (cursor < trimmed.length) {
      const rest = trimmed.slice(cursor)
      // 台词后跟着未闭合的括号时，剩余部分也当旁白，不要戴「Load」名字
      if (/^[（(]/.test(rest)) out.push({ text: rest, aside: true })
      else out.push(...splitSpeech(rest))
    }
  }
  return out.length ? out : [{ text: raw || '……', aside: false }]
}

/** 目光是否落在她身上：gentle 的前提是「没看她」，这些写法一律不算 gentle */
function looksAtHer(text: string): boolean {
  return /看着你|看着她|看你|望你|望着你|看着你的|注视你|注视着你|盯着你|凝视你|看向你|望向你|转向你|转过脸看|转过头看|抬眼看你|抬起眼看你|眼神落在你|目光落在你|目光停在你|对上你的视线|迎上你的目光/.test(text)
}

/** 明确避开视线：只有这类动作才可能是 gentle */
function looksAway(text: string): boolean {
  return /垂(下)?眼|低(下)?头|视线(移开|落下|低)|移开视线|别开(脸|头)|看向别处|望向别处|看着窗外|望着窗外|闭上眼|没(有)?看(你|她)|转过身|背对你|背过脸/.test(text)
}

/**
 * 判断单句有没有明确情绪。有就返回表情，没有就返回 null（沿用上一句的表情）。
 * 这样表情是「流动的」：话语情绪变了才换脸，中性句保持不动，不会整段一个表情，
 * 也不会每轮回复被整轮标签强行换掉。
 * 语义按立绘定义：fluster 最害羞 / blush_smile 害羞但开心 / shy 害羞愣住 /
 * cute 不好意思的请求 / sad 怕失去没安全感 / gentle 目光没落在她身上 / smile 愉悦。
 */
export function faceForSegment(text: string): Emotion | null {
  // 最高程度害羞：她说爱你、叫很亲昵的称呼之后的反应
  if (/太犯规|别这样叫|不要这样叫|你这样叫我|不敢看你|不能看你|红透|烧起来|心跳|耳根都红|耳朵烫/.test(text)) return 'fluster'
  // 怕失去 / 没安全感 / 担忧她会离开
  if (/怕你(走|离开|不要|丢下|找别人|去找别人)|不要(走|离开|丢下我)|别(走|离开)|你不会(离开|走)|你会(离开|走)(吗|吧)|会不会(离开|走)|没有安全感|找别人|去找别人|失去你|离开你|还能见到|见到你吗|难过|委屈/.test(text)) return 'sad'
  // 不好意思的请求 / 近似撒娇 / 说出来怕让她为难
  if (/能不能|可以吗|好不好|拜托|答应我|撒娇|赖着你|让你为难|让你困扰|是不是不该|我这样说|我接下来|想请你|求你/.test(text)) return 'cute'
  // 亲密行为（亲吻、拥抱、贴近…）：害羞但满足开心。必须排在 gentle 和 shy 前面，
  // 否则「他低下头吻了你」会先被「低头」判成 gentle，或被「轻声」判成 shy。
  if (/吻|亲吻|亲亲|亲一下|亲你的|亲在|抱着|拥抱|搂住|搂着|搂进|抱进|抱在|怀里|贴在你|贴近你|贴过来|贴着你|依偎|蹭|额头|嘴唇|唇上|亲密|亲昵|靠近你|凑近你|挨着你/.test(text)) return 'blush_smile'
  // 害羞：愣住，或害羞地说小情话 / 小声的请求
  if (/愣住|怔住|呆住|愣了|呆了|说不出话|一时说不出|不知道说什么|不知往哪看|不知道看哪里|小声|轻声|悄悄|小情话|有点不好意思|有点害羞|羞涩|软着声音|小声地|像撒娇一样|想求你|想要你答应/.test(text)) return 'shy'
  // 目光没落在她身上：必须明确避开视线，而且没有「看着你」这类注视动作才用
  if (!looksAtHer(text) && looksAway(text)) return 'gentle'
  // 直白表白（他说我爱你 / 我有多爱你 / 真心实意的情话）、害羞但满足开心
  if (/爱你|爱她|喜欢你|想你|只属于你|属于你|在一起|真心|真心的|发自内心|我有多|多么爱|那么爱|这一生|一辈子|脸红|耳尖红|耳朵红|耳根红|红起来|发烫|害羞|羞得/.test(text)) return 'blush_smile'
  if (/生气|恼火|发火|不满/.test(text)) return 'angry'
  if (/冷冷地|冷淡|冷声/.test(text)) return 'cold'
  if (/无奈|算了|由你|随便/.test(text)) return 'okfine'
  // 一般担心，不是怕失去
  if (/皱眉|眉头|担心|心疼/.test(text)) return 'worry'
  // 见到你就愉悦
  if (/笑|开心|高兴|欢喜|幸福|满足|愉悦|见到你|看到你|你来了|回来了|真好|太好了/.test(text)) return 'smile'
  // 这一句没有明确情绪：沿用上一句
  return null
}

/** 用当前句更新流动表情：目光回到她身上时，把「没看她」的 gentle 恢复成微笑 */
export function carryFace(carry: Emotion, text: string): Emotion {
  const f = faceForSegment(text)
  if (f) return f
  if (carry === 'gentle' && looksAtHer(text)) return 'smile'
  return carry
}

/** 从头重放对话，得到进入最新一轮时的表情；表情跟着话语流动，中性句不改变它 */
export function faceFlowIntoLatest(chat: { role: 'user' | 'assistant'; content: string }[]): Emotion {
  let carry: Emotion = 'smile'
  const assistants = chat.filter((m) => m.role === 'assistant')
  // 除最新一条外全部重放，carry 即为上一轮结束时的表情
  for (const msg of assistants.slice(0, -1)) {
    for (const seg of splitDialogue(msg.content)) {
      carry = carryFace(carry, seg.text)
    }
  }
  return carry
}
