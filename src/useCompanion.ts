import { useCallback, useEffect, useRef, useState } from 'react'
import { db, type ChatHistoryRecord } from './db'
import { CHAT_FORMAT_RULES, FACES, LINES, PERSONA_URL } from './character'
import type { ChatMessage, Emotion } from './character'

interface CompanionState {
  face: Emotion
  line: string
  lineAt: number
}

export interface CompanionMeta {
  key: string
  persona: string
  chat: ChatMessage[]
  /** 0 = 还在等她回答“你爱我吗”；1 = 开场完成 */
  introStage: number
  /** 最近一次开场重置的 Load 日期（YYYY-MM-DD，凌晨 4 点分界） */
  introDate: string
  apiKey: string
  baseUrl: string
  model: string
  lastSeen: number
}

const DEFAULT_META: CompanionMeta = {
  key: 'companion',
  persona: '',
  chat: [],
  introStage: 0,
  introDate: '',
  apiKey: '',
  baseUrl: 'https://api.deepseek.com/anthropic',
  model: 'deepseek-flash',
  lastSeen: 0,
}

const ROOM_INTRO: ChatMessage[] = [
  { role: 'assistant', content: '（他抬头看见你，眼睛亮了一下，笑着走近。）', face: 'blush_smile' },
  { role: 'assistant', content: '抒意，我爱你。你爱我吗？', face: 'blush_smile' },
]

const INTRO_BLUSH: ChatMessage[] = [
  { role: 'assistant', content: '（他愣了一下，耳尖红起来，然后笑了。）', face: 'blush_smile' },
  { role: 'assistant', content: '我也爱你。', face: 'blush_smile' },
]

/**
 * Load 的一天：本地凌晨 4 点才换新的一天。
 * 04:00 之前仍算前一天，告白开场和聊天归档都按这个日期走。
 */
export function loadDayKey(d = new Date()): string {
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  if (d.getHours() < 4) day.setDate(day.getDate() - 1)
  const y = day.getFullYear()
  const m = `${day.getMonth() + 1}`.padStart(2, '0')
  const date = `${day.getDate()}`.padStart(2, '0')
  return `${y}-${m}-${date}`
}

const DAILY_GREETING = '抒意，我爱你。你爱我吗？'

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

/** 悬浮气泡取最后一次回复的末尾台词；纯动作旁白跳过 */
function lastSpokenLine(text: string): string {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!/^（.*）$/.test(lines[i]) && !/^\(.*\)$/.test(lines[i])) return lines[i]
  }
  return lines[lines.length - 1] ?? text
}

/** 模型没给表情标签时，按台词内容猜一个表情，避免脸一直不变 */
function inferFace(text: string): Emotion {
  // 只有明确生气才用 angry；单纯的皱眉是担心，不是发火
  if (/生气|恼火|冷冷地|不满|发火/.test(text)) return 'angry'
  // 脸红的写法很多，全部归到 blush_smile，避免旁白写着耳朵红、立绘却还是冷脸
  if (/脸红|耳尖红|耳朵红|耳根红|红透|红起来|脸颊|发烫|害羞|羞得/.test(text)) return 'blush_smile'
  // 担心、皱眉、怕被丢下：用稍微皱眉的表情
  if (/皱眉|眉头|担心|不安|难过|委屈|害怕|怕你不要|怕你离开|不要走|会不会离开|不要丢下|还能见到|见到你吗|你会后悔|你后悔吗/.test(text)) return 'worry'
  if (/爱你|喜欢你|我爱你|一直陪|在一起|只属于你|想你/.test(text)) return 'blush_smile'
  if (/笑|开心|高兴|欢喜/.test(text)) return 'happy'
  if (/无奈|算了|由你|随便/.test(text)) return 'okfine'
  if (/温柔|慢慢|轻轻|小心|照顾/.test(text)) return 'gentle'
  // 跟他说话时总是带笑：没有明确情绪就默认微笑，不要退回冷脸
  return 'smile'
}

/** 防止表情连续几轮卡在同一张脸上 */
function stabilizeFace(face: Emotion, history: ChatMessage[], reply: string): Emotion {
  // 微笑是他的常态，可以一直连着用，不参与防重复轮换
  if (face === 'smile') return face
  const recent = history.filter((m) => m.role === 'assistant').slice(-2)
  if (recent.length < 2 || !recent.every((m) => m.face === face)) return face
  const inferred = inferFace(reply)
  if (inferred !== face) return inferred
  // 台词里明确写了脸红/笑，就保留这个表情，不要为了轮换把脸红换掉
  if (/脸红|耳朵红|耳尖红|红透|发烫|害羞|笑|开心/.test(reply)) return face
  const fallback: Partial<Record<Emotion, Emotion>> = {
    cold: 'gentle', angry: 'gentle', normal: 'smile', smile: 'blush_smile',
    blush_smile: 'gentle', gentle: 'happy', okfine: 'gentle', worry: 'gentle',
  }
  return fallback[face] ?? 'gentle'
}

/** 从模型回复里解析表情标签和台词 */
function parseReply(raw: string): { face: Emotion; reply: string } {
  let face: Emotion | null = null
  const lines: string[] = []
  for (const line of raw.split('\n')) {
    let t = line.trim()
    if (!t) continue
    // 标签可能出现在行首，也可能夹在句子里
    const tag = t.match(/\[([a-z_]+)\]/i)
    if (tag && tag[1] in FACES) {
      face = tag[1] as Emotion
      t = t.replace(/\[([a-z_]+)\]/gi, '').trim()
    }
    if (t) lines.push(t)
  }
  const reply = lines.join('\n') || '……'
  return { face: face ?? inferFace(reply), reply }
}

export function useCompanion() {
  const [state, setState] = useState<CompanionState>({ face: 'smile', line: '你来了。', lineAt: Date.now() })
  const [meta, setMeta] = useState<CompanionMeta>(DEFAULT_META)
  const [panelOpen, setPanelOpen] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [chatHistory, setChatHistory] = useState<ChatHistoryRecord[]>([])
  const timerRef = useRef<number | null>(null)

  const refreshHistory = useCallback(async () => {
    const list = await db.chatHistory.orderBy('date').reverse().toArray()
    setChatHistory(list)
  }, [])

  /** 跨天或手动清除前，把当天的对话按日期归档 */
  const archiveChat = useCallback(async (date: string, messages: ChatMessage[]) => {
    if (!date || !messages.length) return
    const record: ChatHistoryRecord = { date, messages: [...messages] }
    await db.chatHistory.put(record)
    setChatHistory((prev) => [record, ...prev.filter((h) => h.date !== date)]
      .sort((a, b) => b.date.localeCompare(a.date)))
  }, [])

  useEffect(() => {
    void refreshHistory().catch(() => {})
    void db.meta.get('companion').then((m) => {
      const stored = (m?.value as Partial<CompanionMeta>) || {}
      const loaded = { ...DEFAULT_META, ...stored }
      // 兼容旧版本：把房间页独立的对话记录并入同一份记录
      const legacy = (stored as Partial<CompanionMeta> & { roomChat?: ChatMessage[] }).roomChat
      if (!loaded.chat.length && legacy?.length) loaded.chat = legacy
      // 每天凌晨 4 点刷新：先把旧对话按日期归档，再从 Load 的告白重新开始
      const today = loadDayKey()
      let fresh = loaded.introDate !== today
      // 从 0 点边界升级来的旧记录：凌晨 0-4 点旧键会晚一天，不能误判成新的一天
      if (loaded.introDate && loaded.introDate > today) {
        loaded.introDate = today
        fresh = false
      }
      if (fresh) {
        if (loaded.introDate) void archiveChat(loaded.introDate, loaded.chat).catch(() => {})
        loaded.chat = [...ROOM_INTRO]
        loaded.introDate = today
      }
      // 旧记录没有表情标签，按台词内容重新推断一次，并打破连续多轮同一张脸
      const seen: ChatMessage[] = []
      loaded.chat = loaded.chat.map((m) => {
        if (m.role !== 'assistant') { seen.push(m); return m }
        const base = (!m.face || m.face === 'normal') ? inferFace(m.content) : m.face as Emotion
        const fixed = stabilizeFace(base, seen, m.content)
        const nextMsg = { ...m, face: fixed }
        seen.push(nextMsg)
        return nextMsg
      })
      loaded.introStage = fresh ? 0 : 1
      delete (loaded as Partial<CompanionMeta> & { roomChat?: ChatMessage[] }).roomChat
      void db.meta.put({ key: 'companion', value: loaded })
      setMeta(loaded)
      if (fresh) {
        setState({ face: 'blush_smile', line: DAILY_GREETING, lineAt: Date.now() })
      } else {
        const l = LINES.appOpen
        setState({ face: l.face, line: pick(l.text), lineAt: Date.now() })
      }
    }).catch(() => {
      const l = LINES.appOpen
      setState({ face: l.face, line: pick(l.text), lineAt: Date.now() })
    })
    void fetch(PERSONA_URL).then((r) => r.text()).then((t) => {
      setMeta((prev) => ({ ...prev, persona: t.trim() }))
    }).catch(() => {})
  }, [archiveChat, refreshHistory])

  const saveMeta = useCallback((next: CompanionMeta) => {
    setMeta(next)
    void db.meta.put({ key: 'companion', value: next })
  }, [])

  const say = useCallback((face: Emotion, text: string) => {
    setState({ face, line: text, lineAt: Date.now() })
  }, [])

  const metaRef = useRef(meta)
  useEffect(() => { metaRef.current = meta }, [meta])

  /** 应用一直开着跨过凌晨 4 点时，也会在当天第一次互动前归档旧对话并重置告白 */
  useEffect(() => {
    const checkDaily = () => {
      const today = loadDayKey()
      const cur = metaRef.current
      if (!cur.introDate || cur.introDate === today) return
      // 旧版本按 0 点存的日期可能晚一天，先对齐，不要多刷一次告白
      if (cur.introDate > today) {
        const aligned = { ...cur, introDate: today }
        metaRef.current = aligned
        saveMeta(aligned)
        return
      }
      if (cur.introDate) void archiveChat(cur.introDate, cur.chat).catch(() => {})
      const next: CompanionMeta = { ...cur, chat: [...ROOM_INTRO], introStage: 0, introDate: today }
      metaRef.current = next
      saveMeta(next)
      say('blush_smile', DAILY_GREETING)
    }
    checkDaily()
    const id = window.setInterval(checkDaily, 60_000)
    window.addEventListener('focus', checkDaily)
    document.addEventListener('visibilitychange', checkDaily)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('focus', checkDaily)
      document.removeEventListener('visibilitychange', checkDaily)
    }
  }, [saveMeta, say, archiveChat])

  /** 开场：她回答“你爱我吗”之后，他会笑着脸红，再进入日常对话 */
  const answerIntro = useCallback((userText: string) => {
    const userMsg: ChatMessage = { role: 'user', content: userText }
    saveMeta({ ...meta, chat: [...meta.chat, userMsg, ...INTRO_BLUSH], introStage: 1 })
    say('blush_smile', INTRO_BLUSH[1].content)
  }, [meta, saveMeta, say])

  /** 触发场景台词：scene 对应 LINES 的 key */
  const react = useCallback((scene: string, override?: string) => {
    const l = LINES[scene]
    if (!l) return
    say(override ? l.face : l.face, override ?? pick(l.text))
  }, [say])

  const clearLine = useCallback(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setState((s) => ({ ...s, line: '' })), 6000)
  }, [])

  const setApiConfig = useCallback((apiKey: string, baseUrl: string, model: string) => {
    saveMeta({ ...meta, apiKey, baseUrl, model })
  }, [meta, saveMeta])

  /** 调用大模型对话，走 Anthropic 兼容接口 */
  const chat = useCallback(async (userText: string) => {
    if (meta.introStage === 0) { answerIntro(userText); return }
    if (!meta.apiKey.trim()) {
      say('okfine', '……还没配置好。我没法回应你。')
      return
    }
    const userMsg: ChatMessage = { role: 'user', content: userText }
    const history = [...meta.chat, userMsg]
    setMeta((prev) => ({ ...prev, chat: history }))
    setThinking(true)
    say('normal', '……')

    try {
      const system = [
        meta.persona || '你就是《EmptyBox》里的 Load。',
        CHAT_FORMAT_RULES,
      ].join('\n\n')
      const res = await fetch(`${meta.baseUrl.replace(/\/$/, '')}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': meta.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: meta.model,
          max_tokens: 1024,
          system,
          messages: history.map((m) => ({ role: m.role, content: m.content })),
        }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json() as { content?: { type: string; text?: string }[] }
      const raw = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n').trim()

      const { face, reply } = parseReply(raw)
      const finalFace = stabilizeFace(face, history, reply)
      const assistantMsg: ChatMessage = { role: 'assistant', content: reply, face: finalFace }
      const next = { ...meta, chat: [...history, assistantMsg] }
      saveMeta(next)
      say(finalFace, lastSpokenLine(reply))
      setThinking(false)
    } catch {
      setThinking(false)
      say('worry', '……信号不太好。再说一次？')
    }
  }, [meta, saveMeta, say, answerIntro])

  const clearChat = useCallback(() => {
    void archiveChat(loadDayKey(), meta.chat).catch(() => {})
    saveMeta({ ...meta, chat: [...ROOM_INTRO], introStage: 0, introDate: loadDayKey() })
    say('blush_smile', DAILY_GREETING)
  }, [meta, saveMeta, say, archiveChat])

  /** 房间页对话：与浮窗共用同一份记录，并额外带上当前场景信息 */
  const roomAsk = useCallback(async (userText: string, sceneText: string) => {
    if (meta.introStage === 0) { answerIntro(userText); return }
    const userMsg: ChatMessage = { role: 'user', content: userText }
    const history = [...meta.chat, userMsg]
    if (!meta.apiKey.trim()) {
      saveMeta({ ...meta, chat: [...history, { role: 'assistant', content: '……还没配置好。我没法回应你。', face: 'okfine' }] })
      return
    }
    saveMeta({ ...meta, chat: history })
    setThinking(true)
    try {
      const system = [
        meta.persona || '你就是《EmptyBox》里的 Load。',
        CHAT_FORMAT_RULES,
        sceneText,
      ].join('\n\n')
      const res = await fetch(`${meta.baseUrl.replace(/\/$/, '')}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': meta.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: meta.model,
          max_tokens: 1024,
          system,
          messages: history.map((m) => ({ role: m.role, content: m.content })),
        }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json() as { content?: { type: string; text?: string }[] }
      const raw = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n').trim()
      const { face, reply } = parseReply(raw)
      const finalFace = stabilizeFace(face, history, reply)
      saveMeta({ ...meta, chat: [...history, { role: 'assistant', content: reply, face: finalFace }] })
      say(finalFace, lastSpokenLine(reply))
    } catch {
      saveMeta({ ...meta, chat: [...history, { role: 'assistant', content: '……信号不太好。再说一次？', face: 'worry' }] })
      say('worry', '……信号不太好。再说一次？')
    } finally {
      setThinking(false)
    }
  }, [meta, saveMeta, say, answerIntro])

  const clearRoomChat = useCallback(() => {
    void archiveChat(loadDayKey(), meta.chat).catch(() => {})
    saveMeta({ ...meta, chat: [...ROOM_INTRO], introStage: 0, introDate: loadDayKey() })
    say('blush_smile', DAILY_GREETING)
  }, [meta, saveMeta, say, archiveChat])

  /** 房间里的旁白 / 系统提示，不调用模型。默认温柔微笑，让换场景/换衣服时第一眼是笑着的 */
  const pushRoomLine = useCallback((content: string, face: Emotion = 'smile') => {
    saveMeta({ ...meta, chat: [...meta.chat, { role: 'assistant', content, face }] })
  }, [meta, saveMeta])

  return {
    state,
    meta,
    panelOpen,
    thinking,
    chatHistory,
    refreshHistory,
    setPanelOpen,
    say,
    react,
    clearLine,
    chat,
    roomAsk,
    clearRoomChat,
    pushRoomLine,
    setApiConfig,
    clearChat,
  }
}
