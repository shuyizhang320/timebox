import { useEffect, useMemo, useRef, useState } from 'react'
import {
  OUTFIT_LABEL,
  PLACE_ORDER,
  ROOM_PLACES,
  TOD_LABEL,
  roomBgUrl,
  roomFaceUrl,
  roomSceneText,
} from '../character'
import type { Emotion, OutfitId, PlaceId, TodId } from '../character'
import { IDLE_FOLLOWUP_MS, loadDayKey } from '../useCompanion'
import type { useCompanion } from '../useCompanion'
import { useKeyboardInset } from '../useKeyboardInset'
import { MemoryModal } from './MemoryModal'

type Companion = ReturnType<typeof useCompanion>

interface Props {
  companion: Companion
  onExit: () => void
}

const TOD_ORDER: TodId[] = ['day', 'dusk', 'night']

interface DialogueSegment {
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
function splitDialogue(raw: string): DialogueSegment[] {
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
function faceForSegment(text: string): Emotion | null {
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
function carryFace(carry: Emotion, text: string): Emotion {
  const f = faceForSegment(text)
  if (f) return f
  if (carry === 'gentle' && looksAtHer(text)) return 'smile'
  return carry
}

/** 从头重放对话，得到进入最新一轮时的表情；表情跟着话语流动，中性句不改变它 */
function faceFlowIntoLatest(chat: { role: 'user' | 'assistant'; content: string }[]): Emotion {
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

function nowTod(): TodId {
  const h = new Date().getHours()
  if (h >= 6 && h < 16) return 'day'
  if (h >= 16 && h < 19) return 'dusk'
  return 'night'
}

export function RoomView({ companion, onExit }: Props) {
  useKeyboardInset()
  const { meta, thinking, chatHistory, memories, remember, forgetMemory, roomAsk, proactive, pushRoomLine, clearRoomChat, setApiConfig, testConnection } = companion
  const [place, setPlace] = useState<PlaceId>('sofa')
  const [tod, setTod] = useState<TodId>(nowTod)
  const [outfit, setOutfit] = useState<OutfitId>(() => (
    new URLSearchParams(window.location.search).get('outfit') === 'uniform' ? 'uniform' : 'home'
  ))
  const [input, setInput] = useState('')
  const [configOpen, setConfigOpen] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [showLog, setShowLog] = useState(false)
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [logDate, setLogDate] = useState('today')
  const [key, setKey] = useState(meta.apiKey)
  const [baseUrl, setBaseUrl] = useState(meta.baseUrl)
  const [model, setModel] = useState(meta.model)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [testing, setTesting] = useState(false)
  const logRef = useRef<HTMLDivElement>(null)
  const lastActivityRef = useRef(Date.now())
  const lastProactiveRef = useRef(0)
  const markActivity = () => { lastActivityRef.current = Date.now() }

  const chat = meta.chat ?? []
  // 聊天记录：默认看今天，也能按日期翻之前的对话
  const shownChat = logDate === 'today'
    ? chat
    : (chatHistory.find((h) => h.date === logDate)?.messages ?? [])
  // 对话框逐句推进：最新一条回复拆成动作旁白 + 台词，点一下显示下一句
  const latest = [...chat].reverse().find((m) => m.role === 'assistant')
  const segments = useMemo(
    () => splitDialogue(thinking ? '……' : (latest?.content ?? '……你来了。')),
    [latest?.content, thinking],
  )
  // 表情流动：从上一轮结束的表情接续，逐句只有在情绪变化时才切换。
  // 这样上一轮末尾 smile、这一轮开头还是 smile 就保持，表白时才切成 blush_smile。
  const faces = useMemo(() => {
    let carry = faceFlowIntoLatest(chat)
    return segments.map((seg) => {
      carry = carryFace(carry, seg.text)
      return carry
    })
  }, [chat, segments])
  const [dialogueIndex, setDialogueIndex] = useState(0)
  useEffect(() => { setDialogueIndex(0) }, [latest?.content])
  const hasMore = dialogueIndex < segments.length - 1
  const idx = Math.min(dialogueIndex, segments.length - 1)
  const segment = segments[idx]
  const face = faces[idx] ?? 'smile'
  const advanceDialogue = () => {
    if (thinking || !hasMore) return
    markActivity()
    setDialogueIndex((i) => i + 1)
  }

  useEffect(() => {
    if (showLog) logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' })
  }, [shownChat.length, logDate, thinking, showLog])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onExit() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onExit])

  /** 白天聊天时她沉默几分钟，Load 主动找话；只在真·白天触发，且有冷却避免连环追问 */
  useEffect(() => {
    const id = window.setInterval(() => {
      if (thinking || nowTod() !== 'day') return
      if (Date.now() - lastActivityRef.current < IDLE_FOLLOWUP_MS) return
      if (Date.now() - lastProactiveRef.current < IDLE_FOLLOWUP_MS * 2) return
      lastActivityRef.current = Date.now()
      lastProactiveRef.current = Date.now()
      void proactive('idle', roomSceneText(place, tod, outfit))
    }, 30_000)
    return () => window.clearInterval(id)
  }, [thinking, place, tod, outfit, proactive])

  const send = () => {
    markActivity()
    const text = input.trim()
    if (!text || thinking) return
    setInput('')

    if (/^\/(帮助|help)$/i.test(text)) {
      setShowHelp(true)
      return
    }
    if (/^\/(场景|place)$/i.test(text)) {
      const next = PLACE_ORDER[(PLACE_ORDER.indexOf(place) + 1) % PLACE_ORDER.length]
      setPlace(next)
      pushRoomLine(`（你们换到了${ROOM_PLACES[next].label}。）`)
      return
    }
    if (/^\/(时间|tod)$/i.test(text)) {
      const next = TOD_ORDER[(TOD_ORDER.indexOf(tod) + 1) % TOD_ORDER.length]
      setTod(next)
      pushRoomLine(`（${TOD_LABEL[next]}。）`)
      return
    }
    if (/^\/(状态|status)$/i.test(text)) {
      pushRoomLine(`（${ROOM_PLACES[place].label}；${TOD_LABEL[tod]}；${OUTFIT_LABEL[outfit]}。）`)
      return
    }
    if (/^\/(记忆|memory)$/i.test(text)) {
      setMemoryOpen(true)
      return
    }
    if (/^\/(清除|clear)$/i.test(text)) {
      clearRoomChat()
      return
    }
    if (/^\/(设置|config)$/i.test(text)) {
      setKey(meta.apiKey); setBaseUrl(meta.baseUrl); setModel(meta.model)
      setConfigOpen(true)
      return
    }

    void roomAsk(text, roomSceneText(place, tod, outfit))
  }

  return (
    <div className="room-scene">
      <div className="room-bg" style={{ backgroundImage: `url(${roomBgUrl(place, tod)})` }} />
      <div className="room-shade" />
      {/* 开口说台词用一组表情的右边（_say），动作旁白/等待用左边（闭嘴） */}
      <img className="room-character" src={roomFaceUrl(face, outfit, !segment.aside && !thinking)} alt="Load" draggable={false} />

      <div className="room-topbar">
        <button className="room-back" onClick={onExit}>← 返回</button>
        <div className="room-title">Load 的房间<span>囚禁线之后</span></div>
        <div className="room-top-actions">
          <button
            className={`room-select room-log-toggle${showLog ? ' active' : ''}`}
            title="显示 / 隐藏聊天记录"
            aria-pressed={showLog}
            onClick={() => setShowLog((v) => !v)}
          >
            聊天记录
          </button>
          <button className="room-select" title="查看他记住的事" onClick={() => setMemoryOpen(true)}>
            记忆{memories.length ? ` ${memories.length}` : ''}
          </button>
          <select
            className="room-select"
            value={place}
            onChange={(e) => { markActivity(); setPlace(e.target.value as PlaceId); pushRoomLine(`（你们换到了${ROOM_PLACES[e.target.value as PlaceId].label}。）`) }}
          >
            {PLACE_ORDER.map((p) => <option key={p} value={p}>{ROOM_PLACES[p].label}</option>)}
          </select>
          <select
            className="room-select"
            value={tod}
            onChange={(e) => { markActivity(); setTod(e.target.value as TodId); pushRoomLine(`（${TOD_LABEL[e.target.value as TodId]}。）`) }}
          >
            {TOD_ORDER.map((t) => <option key={t} value={t}>{TOD_LABEL[t]}</option>)}
          </select>
          <button
            className="room-select"
            title="换衣服"
            onClick={() => {
              markActivity()
              const next: OutfitId = outfit === 'home' ? 'uniform' : 'home'
              setOutfit(next)
              pushRoomLine(`（他换了身${OUTFIT_LABEL[next]}。）`)
            }}
          >
            {outfit === 'home' ? '家居服' : '制服'}
          </button>
          <button className="room-icon" title="设置" onClick={() => { setKey(meta.apiKey); setBaseUrl(meta.baseUrl); setModel(meta.model); setConfigOpen(true) }}>⚙</button>
        </div>
      </div>

      {showLog && (
        <div className="room-log" ref={logRef}>
          <div className="room-log-head">
            <span>聊天记录</span>
            <select
              className="room-log-date"
              value={logDate}
              onChange={(e) => setLogDate(e.target.value)}
              title="切换日期查看历史对话"
            >
              <option value="today">今天 · {loadDayKey()}</option>
              {chatHistory.map((h) => (
                <option key={h.date} value={h.date}>{h.date}</option>
              ))}
            </select>
            <button className="room-log-close" onClick={() => setShowLog(false)}>关闭 ✕</button>
          </div>
          {shownChat.length === 0 && <div className="room-log-empty">这一天还没有对话。</div>}
          {shownChat.map((m, i) => (
            <div key={i} className={`log-line ${m.role === 'user' ? 'room-log-user' : 'room-log-load'}`}>{m.content}</div>
          ))}
          {thinking && <div className="log-line room-log-load room-typing">……</div>}
        </div>
      )}

      <div
        className="room-dialogue"
        onClick={advanceDialogue}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); advanceDialogue() }
        }}
        title={hasMore ? '点击显示下一句' : '已显示全部'}
      >
        <div className="dlg-name">{segment.aside ? '' : 'Load'}</div>
        <div className={segment.aside ? 'dlg-text dlg-aside' : 'dlg-text'}>
          {segment.text}
        </div>
        <div className="dlg-next">{hasMore ? '▼ 点击继续' : ''}</div>
      </div>

      <div className="room-inputbar">
        <input
          className="room-input"
          value={input}
          onChange={(e) => { setInput(e.target.value); markActivity() }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
          placeholder="输入想说的话…　/帮助 查看指令"
          disabled={thinking}
          autoFocus
        />
        <button className="room-send" onClick={send} disabled={thinking || !input.trim()}>发送</button>
        <button className="room-help-btn" onClick={() => setShowHelp(true)} title="指令帮助">?</button>
      </div>

      {showHelp && (
        <div className="room-modal-mask" onClick={() => setShowHelp(false)}>
          <div className="room-modal" onClick={(e) => e.stopPropagation()}>
            <h3>房间里的指令</h3>
            <p>/场景　换个位置（沙发 → 卧室 → 窗边 → 书桌 → 厨房）</p>
            <p>/时间　切换白天 / 傍晚 / 夜里</p>
            <p>/状态　查看此刻的场景</p>
            <p>/设置　填写大模型 API Key</p>
            <p>/清除　清空对话（旧记录仍按日期存档，不会丢）</p>
            <p>/帮助　显示这条帮助</p>
            <p>点击对话框可逐句推进 Load 的回复，动作旁白和台词会分开显示。</p>
            <p>顶部「聊天记录」按钮可展开 / 收起历史气泡，默认收起以免挡住人物。</p>
            <p>Load 每天凌晨 4 点刷新告白；刷新前的对话按日期存档，在「聊天记录」里切换日期查看。</p>
            <p>他知道现实里的日期、星期和时刻，可以直接问他“现在几点”。</p>
            <p>白天你很久没来，或聊天时沉默几分钟，他会主动开口找你；夜里不会打扰。</p>
            <button className="room-modal-btn" onClick={() => setShowHelp(false)}>知道了</button>
          </div>
        </div>
      )}

      {memoryOpen && (
        <MemoryModal
          memories={memories}
          dark
          onClose={() => setMemoryOpen(false)}
          onDelete={(id) => { void forgetMemory(id) }}
          onAdd={(text) => { void remember([text]) }}
        />
      )}

      {configOpen && (
        <div className="room-modal-mask" onClick={() => setConfigOpen(false)}>
          <div className="room-modal" onClick={(e) => e.stopPropagation()}>
            <h3>连接 Load</h3>
            <label>API Key</label>
            <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-..." />
            <label>接口地址</label>
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
            <label>模型</label>
            <input value={model} onChange={(e) => setModel(e.target.value)} />
            <p className="room-modal-hint">接口地址填到根地址即可，程序自动拼 /v1/messages，不要自己带 /v1。</p>
            {testResult && (
              <p className={`config-test ${testResult.ok ? 'ok' : 'fail'}`}>{testResult.message}</p>
            )}
            <div className="room-modal-row">
              <button className="room-modal-btn" onClick={() => setConfigOpen(false)}>取消</button>
              <button className="room-modal-btn" disabled={testing} onClick={async () => {
                setTesting(true); setTestResult(null)
                setTestResult(await testConnection(key, baseUrl, model))
                setTesting(false)
              }}>{testing ? '测试中…' : '测试连接'}</button>
              <button className="room-modal-btn primary" onClick={() => { setApiConfig(key, baseUrl, model); setConfigOpen(false) }}>保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
