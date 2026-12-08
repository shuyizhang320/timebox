import { useCallback, useEffect, useRef, useState } from 'react'
import { db, type ChatHistoryRecord, type MemoryRecord } from './db'
import { CHAT_FORMAT_RULES, FACES, LINES, PERSONA_URL, isDaytime, realTimeText } from './character'
import type { ChatMessage, Emotion } from './character'

/** 白天超过这个时间没来，算“太久没找他” */
const LONG_ABSENCE_MS = 2 * 60 * 60 * 1000
/** 房间里沉默超过这个时间，Load 主动追问 */
export const IDLE_FOLLOWUP_MS = 3 * 60 * 1000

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

/** 接口地址规范到根路径：用户填了 /v1 时去掉，避免拼出 /v1/v1/messages */
function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\/v1$/i, '')
}

/** 从错误响应里读出服务端真实原因，而不是笼统地报 HTTP 状态 */
async function readApiError(res: Response): Promise<string> {
  try {
    const data = await res.json() as { error?: { message?: string }; message?: string }
    const detail = data?.error?.message || data?.message || ''
    return detail ? `HTTP ${res.status}：${detail}` : `HTTP ${res.status}`
  } catch {
    return `HTTP ${res.status}`
  }
}

interface ApiCallOptions {
  apiKey: string
  baseUrl: string
  model: string
  system: string
  messages: { role: string; content: string }[]
  maxTokens?: number
  /** 单次请求最长等待时间，默认 90 秒；超时视为中转站上游卡住 */
  timeoutMs?: number
}

/**
 * 统一调用 Anthropic 兼容消息接口。
 * 关键点：先试 x-api-key；new-api / one-api 这类中转站常只认 Bearer，遇到 401/403 自动换认证重试。
 */
async function callMessages(opts: ApiCallOptions): Promise<string> {
  const url = `${normalizeBaseUrl(opts.baseUrl)}/v1/messages`
  const body = JSON.stringify({
    model: opts.model,
    max_tokens: opts.maxTokens ?? 1400,
    system: opts.system,
    messages: opts.messages,
  })
  /**
   * 同一种认证准备两组请求头：先带 anthropic-version（Anthropic 官方需要），
   * 再不带（部分中转站的跨域白名单里没有这个头，带上会被浏览器直接拦掉）。
   */
  const headerVariants = (useBearer: boolean): Record<string, string>[] => {
    const auth: Record<string, string> = useBearer
      ? { Authorization: `Bearer ${opts.apiKey}` }
      : { 'x-api-key': opts.apiKey }
    const base: Record<string, string> = { 'content-type': 'application/json' }
    return [
      { ...base, 'anthropic-version': '2023-06-01', ...auth },
      { ...base, ...auth },
    ]
  }

  const timeoutMs = opts.timeoutMs ?? 90_000

  /** 带超时的请求：中转站上游卡住时不会无限等待 */
  const fetchWithTimeout = async (headers: Record<string, string>): Promise<Response> => {
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      return await fetch(url, { method: 'POST', headers, body, signal: ctrl.signal })
    } finally {
      window.clearTimeout(timer)
    }
  }

  /** 依次尝试各组请求头，拿到任何 HTTP 响应（含 4xx）就算连通；全部失败才报网络错误 */
  const fetchReachable = async (useBearer: boolean): Promise<Response> => {
    let lastErr: unknown = null
    for (const headers of headerVariants(useBearer)) {
      const started = Date.now()
      try {
        return await fetchWithTimeout(headers)
      } catch (e) {
        // 请求已发出但服务器一直不回：这是中转站上游卡住，换请求头也没用
        if (e instanceof DOMException && e.name === 'AbortError') {
          throw new Error(`服务器 ${Math.round(timeoutMs / 1000)} 秒内没有响应（请求已发出，是中转站转发上游时卡住了）`)
        }
        lastErr = e
        // 跨域被拦是瞬间失败的；如果是等了很久才断（真超时 / 断网），换请求头也没用
        if (Date.now() - started > 10_000) break
      }
    }
    // Failed to fetch 的底层原因藏在 cause 里（证书错误 / 连接被拒 / 被拦截），一并显示出来
    const cause = (lastErr as { cause?: unknown } | null)?.cause
    const causeText = cause
      ? `（底层：${cause instanceof Error ? cause.message : String(cause)}）`
      : ''
    throw new Error(`网络请求失败：${lastErr instanceof Error ? lastErr.message : String(lastErr)}${causeText}`)
  }

  let res = await fetchReachable(false)
  if (res.status === 401 || res.status === 403) {
    // new-api / one-api 这类中转站常只认 Bearer：换一种认证再试，仍失败就沿用第一次的响应
    try {
      const retry = await fetchReachable(true)
      if (retry.ok || retry.status !== res.status) res = retry
    } catch {
      // 重试没连通，下面按第一次的响应统一报错
    }
  }
  if (!res.ok) throw new Error(await readApiError(res))
  let data: { content?: { type: string; text?: string }[] }
  try {
    data = await res.json()
  } catch {
    throw new Error('接口返回的不是 JSON（可能被网关拦截）')
  }
  const raw = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n').trim()
  if (!raw) throw new Error('接口返回了空内容')
  return raw
}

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
  // 语义与房间立绘一致，见 RoomView.tsx 的 faceForSegment 注释
  // 最高程度害羞：她说爱你、叫很亲昵的称呼之后
  if (/太犯规|别这样叫|不要这样叫|你这样叫我|不敢看你|不能看你|红透|烧起来|心跳|耳根都红|耳朵烫/.test(text)) return 'fluster'
  // 怕失去 / 没有安全感
  if (/怕你(走|离开|不要|丢下|找别人|去找别人)|不要(走|离开|丢下我)|别(走|离开)|会不会(离开|走)|没有安全感|找别人|去找别人|失去你|离开你|还能见到你|见到你吗|难过|委屈/.test(text)) return 'sad'
  // 不好意思的请求 / 让她为难
  if (/能不能|可以吗|好不好|拜托|答应我|撒娇|赖着你|让你为难|让你困扰|是不是不该/.test(text)) return 'cute'
  // 亲密行为（亲吻、拥抱、贴近…）：害羞但满足开心；排在 gentle / shy 前
  if (/吻|亲吻|亲亲|亲一下|亲你的|亲在|抱着|拥抱|搂住|搂着|搂进|抱进|抱在|怀里|贴在你|贴近你|贴过来|贴着你|依偎|蹭|额头|嘴唇|唇上|亲密|亲昵|靠近你|凑近你|挨着你/.test(text)) return 'blush_smile'
  // 愣住的害羞
  if (/愣住|怔住|呆住|说不出话|不知往哪看/.test(text)) return 'shy'
  // 只有明确生气才用 angry；单纯的皱眉是担心，不是发火
  if (/生气|恼火|冷冷地|不满|发火/.test(text)) return 'angry'
  // 有点害羞但满足开心
  if (/脸红|耳尖红|耳朵红|耳根红|红起来|发烫|害羞|羞得/.test(text)) return 'blush_smile'
  if (/爱你|爱她|喜欢你|我爱你|一直陪|在一起|只属于你|想你|真心|发自内心|我有多|多么爱|一辈子/.test(text)) return 'blush_smile'
  if (/笑|开心|高兴|欢喜/.test(text)) return 'happy'
  if (/无奈|算了|由你|随便/.test(text)) return 'okfine'
  // gentle 只用于目光没落在她身上；「看着你/看你」等注视动作一律不算 gentle
  const looksAtHer = /看着你|看着她|看你|望你|望着你|看着你的|注视你|盯着你|凝视你|看向你|望向你|转向你|转过脸看|转过头看|抬眼看你|目光落在你|对上你的视线/.test(text)
  if (!looksAtHer && /垂(下)?眼|低(下)?头|视线(移开|落下)|移开视线|别开(脸|头)|看向别处|闭上眼|没(有)?看(你|她)|转过身|背对你/.test(text)) return 'gentle'
  if (/皱眉|眉头|担心|心疼/.test(text)) return 'worry'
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
  if (/脸红|耳朵红|耳尖红|红透|发烫|害羞|太犯规|笑|开心|吻|亲亲|拥抱|贴近|依偎/.test(reply)) return face
  // gentle 现在的语义是「目光没落在她身上」，不能当防重复的兜底。
  // 连续同一种情绪时统一轮换回 smile（看着她微笑），避免突然变成不看她的脸。
  return 'smile'
}

/** 把长期记忆写进系统提示；不要求他一次背出来，话题相关时自然提起 */
function memoryText(list: MemoryRecord[]): string {
  if (!list.length) return ''
  const lines = list.slice(0, 60).map((m) => `- ${m.text}（${m.date}记下）`)
  return [
    '## 你记得关于她的事（你亲口记下的长期记忆）',
    ...lines,
    '- 这些是你自己记下的，不要一次全背出来；她问到或话题自然相关时提一两句就好。',
  ].join('\n')
}

/** 从模型回复里解析表情、台词和要长期记住的事 */
function parseReply(raw: string): { face: Emotion; reply: string; memories: string[] } {
  let face: Emotion | null = null
  const lines: string[] = []
  const memories: string[] = []
  for (const line of raw.split('\n')) {
    let t = line.trim()
    if (!t) continue
    // 【记住】那一行不显示给她，只存进记忆；写在同一行末尾也能认出来
    const mark = t.indexOf('【记住】')
    if (mark >= 0) {
      const fact = t.slice(mark + 4).trim().replace(/^[：:\-—]+/, '').trim()
      if (fact) memories.push(fact)
      t = t.slice(0, mark).trim()
      if (!t) continue
    }
    // 标签可能出现在行首，也可能夹在句子里
    const tag = t.match(/\[([a-z_]+)\]/i)
    if (tag && tag[1] in FACES) {
      face = tag[1] as Emotion
      t = t.replace(/\[([a-z_]+)\]/gi, '').trim()
    }
    if (t) lines.push(t)
  }
  const reply = lines.join('\n') || '……'
  return { face: face ?? inferFace(reply), reply, memories }
}

export function useCompanion() {
  const [state, setState] = useState<CompanionState>({ face: 'smile', line: '你来了。', lineAt: Date.now() })
  const [meta, setMeta] = useState<CompanionMeta>(DEFAULT_META)
  const [panelOpen, setPanelOpen] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [chatHistory, setChatHistory] = useState<ChatHistoryRecord[]>([])
  const [memories, setMemories] = useState<MemoryRecord[]>([])
  const memoriesRef = useRef(memories)
  useEffect(() => { memoriesRef.current = memories }, [memories])
  /** 久别回来时 +1，触发排队的主动开口 */
  const [proactiveTick, setProactiveTick] = useState(0)
  const timerRef = useRef<number | null>(null)
  const metaRef = useRef(meta)
  /** 跨天 / 久别回来时排队一句主动开口，等 meta 就绪后再说 */
  const pendingProactiveRef = useRef<'return' | null>(null)
  const proactiveBusyRef = useRef(false)
  const lastProactiveAtRef = useRef(0)
  const proactiveRef = useRef<(kind: 'return' | 'idle', sceneText?: string) => Promise<void>>(async () => {})

  const refreshHistory = useCallback(async () => {
    const list = await db.chatHistory.orderBy('date').reverse().toArray()
    setChatHistory(list)
  }, [])

  const refreshMemories = useCallback(async () => {
    const list = await db.memories.orderBy('createdAt').reverse().toArray()
    setMemories(list)
    memoriesRef.current = list
  }, [])

  /** 存进长期记忆；同样的说法记过就不再重复 */
  const remember = useCallback(async (facts: string[]) => {
    const clean = facts.map((f) => f.trim().replace(/^【记住】/, '').trim()).filter(Boolean)
    if (!clean.length) return
    const existing = memoriesRef.current
    const seen = new Set(existing.map((m) => m.text.replace(/[。，、\s]/g, '')))
    const now = Date.now()
    const date = loadDayKey()
    const fresh = clean.filter((text) => {
      const k = text.replace(/[。，、\s]/g, '')
      if (!k || seen.has(k)) return false
      seen.add(k)
      return true
    }).map((text, i) => ({
      id: `${now}-${i}-${Math.random().toString(36).slice(2, 7)}`,
      text, createdAt: now + i, date,
    }))
    if (!fresh.length) return
    await db.memories.bulkPut(fresh)
    const next = [...fresh].reverse().concat(existing)
    setMemories(next)
    memoriesRef.current = next
  }, [])

  const forgetMemory = useCallback(async (id: string) => {
    await db.memories.delete(id)
    const next = memoriesRef.current.filter((m) => m.id !== id)
    setMemories(next)
    memoriesRef.current = next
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
    void refreshMemories().catch(() => {})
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
      // 白天隔了很久才回来：排队一句主动开口；lastSeen 为 0 是旧数据，不当作久别
      const now = Date.now()
      if (!fresh && loaded.lastSeen > 0 && now - loaded.lastSeen > LONG_ABSENCE_MS && isDaytime(new Date(now))) {
        pendingProactiveRef.current = 'return'
      }
      loaded.lastSeen = now
      delete (loaded as Partial<CompanionMeta> & { roomChat?: ChatMessage[] }).roomChat
      metaRef.current = loaded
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
  }, [archiveChat, refreshHistory, refreshMemories])

  const saveMeta = useCallback((next: CompanionMeta) => {
    // 每次状态写入都算“她来过”，久别判断只看 App 被关掉 / 退到后台的那段时间
    const stamped = { ...next, lastSeen: Date.now() }
    metaRef.current = stamped
    setMeta(stamped)
    void db.meta.put({ key: 'companion', value: stamped })
  }, [])

  const say = useCallback((face: Emotion, text: string) => {
    setState({ face, line: text, lineAt: Date.now() })
  }, [])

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

  /** 页面可见时保持 lastSeen 新鲜；退到后台 / 关掉很久再回来，白天排队一句主动开口 */
  useEffect(() => {
    const checkPresence = () => {
      if (document.visibilityState !== 'visible') return
      const cur = metaRef.current
      if (!cur.introDate || cur.introStage === 0) return
      const now = Date.now()
      const away = now - cur.lastSeen
      if (away > LONG_ABSENCE_MS && isDaytime(new Date(now)) && !pendingProactiveRef.current && !proactiveBusyRef.current) {
        pendingProactiveRef.current = 'return'
        setProactiveTick((v) => v + 1)
      }
      if (away > 60_000) {
        const next = { ...cur, lastSeen: now }
        metaRef.current = next
        void db.meta.put({ key: 'companion', value: next })
      }
    }
    const id = window.setInterval(checkPresence, 30_000)
    window.addEventListener('focus', checkPresence)
    document.addEventListener('visibilitychange', checkPresence)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('focus', checkPresence)
      document.removeEventListener('visibilitychange', checkPresence)
    }
  }, [])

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

  /** 用最小请求验证当前配置，返回可读结果，供设置面板“测试连接”按钮使用 */
  const testConnection = useCallback(async (
    apiKey: string, baseUrl: string, model: string,
  ): Promise<{ ok: boolean; message: string }> => {
    if (!apiKey.trim()) return { ok: false, message: '还没填 API Key' }
    if (!baseUrl.trim()) return { ok: false, message: '还没填接口地址' }
    if (!model.trim()) return { ok: false, message: '还没填模型名' }
    try {
      const raw = await callMessages({
        apiKey: apiKey.trim(),
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        system: '你是 Load。',
        messages: [{ role: 'user', content: '只回复两个字：成功' }],
        maxTokens: 32,
        timeoutMs: 30_000,
      })
      return { ok: true, message: `连接成功，模型回复：${raw.slice(0, 40)}` }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      return { ok: false, message: detail }
    }
  }, [])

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
        memoryText(memoriesRef.current),
        realTimeText(),
      ].filter(Boolean).join('\n\n')
      const raw = await callMessages({
        apiKey: meta.apiKey,
        baseUrl: meta.baseUrl,
        model: meta.model,
        system,
        messages: history.map((m) => ({ role: m.role, content: m.content })),
      })

      const { face, reply, memories: noted } = parseReply(raw)
      void remember(noted).catch(() => {})
      const finalFace = stabilizeFace(face, history, reply)
      const assistantMsg: ChatMessage = { role: 'assistant', content: reply, face: finalFace }
      const next = { ...meta, chat: [...history, assistantMsg] }
      saveMeta(next)
      say(finalFace, lastSpokenLine(reply))
      setThinking(false)
    } catch (err) {
      setThinking(false)
      const detail = err instanceof Error ? err.message : String(err)
      say('worry', `……连接失败：${detail}`)
    }
  }, [meta, saveMeta, say, answerIntro, remember])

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
        memoryText(memoriesRef.current),
        sceneText,
      ].filter(Boolean).join('\n\n')
      const raw = await callMessages({
        apiKey: meta.apiKey,
        baseUrl: meta.baseUrl,
        model: meta.model,
        system,
        messages: history.map((m) => ({ role: m.role, content: m.content })),
      })
      const { face, reply, memories: noted } = parseReply(raw)
      void remember(noted).catch(() => {})
      const finalFace = stabilizeFace(face, history, reply)
      saveMeta({ ...meta, chat: [...history, { role: 'assistant', content: reply, face: finalFace }] })
      say(finalFace, lastSpokenLine(reply))
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      saveMeta({ ...meta, chat: [...history, { role: 'assistant', content: `……连接失败：${detail}`, face: 'worry' }] })
      say('worry', `……连接失败：${detail}`)
    } finally {
      setThinking(false)
    }
  }, [meta, saveMeta, say, answerIntro, remember])

  /**
   * Load 主动开口：return = 白天久别回来，idle = 聊天中她沉默了几分钟。
   * 触发只写在系统提示里，不把假的“用户消息”存进聊天记录。
   */
  const proactive = useCallback(async (kind: 'return' | 'idle', sceneText = '') => {
    const cur = metaRef.current
    if (!cur || cur.introStage === 0 || proactiveBusyRef.current) return
    if (!isDaytime()) return
    // 浮窗和房间共用一份记录，全局冷却避免两边同时追问
    if (kind === 'idle' && Date.now() - lastProactiveAtRef.current < IDLE_FOLLOWUP_MS * 2) return
    lastProactiveAtRef.current = Date.now()
    proactiveBusyRef.current = true
    setThinking(true)

    const staticLine = kind === 'return' ? pick(LINES.longAbsence.text) : pick(LINES.idle.text)
    const staticFace: Emotion = kind === 'return' ? 'worry' : 'smile'
    const finish = () => { proactiveBusyRef.current = false; setThinking(false) }

    if (!cur.apiKey.trim()) {
      say(staticFace, staticLine)
      finish()
      return
    }
    const trigger = kind === 'return'
      ? '她今天很久没有打开这里了，现在又回到你面前，而且正是白天。你先开口找她：说你一直在，或带一点安心的占有欲。不要写成“因为她问了你，所以你回答”，也不要责怪她。'
      : '她已经沉默了几分钟，没有再说话，现在还是白天。你主动追问或换一个她可能愿意说的话题，语气自然；不要反复问“你怎么不说话”。'
    const system = [
      cur.persona || '你就是《EmptyBox》里的 Load。',
      CHAT_FORMAT_RULES,
      memoryText(memoriesRef.current),
      sceneText,
      realTimeText(),
      `## 此刻的触发（这是你主动开口，不是回答她的问题）\n${trigger}`,
    ].filter(Boolean).join('\n\n')
    const hint = kind === 'return' ? '（她打开了这里。）' : '（她沉默了几分钟。）'
    try {
      const raw = await callMessages({
        apiKey: cur.apiKey,
        baseUrl: cur.baseUrl,
        model: cur.model,
        system,
        messages: [
          ...cur.chat.map((m) => ({ role: m.role, content: m.content })),
          { role: 'user', content: hint },
        ],
      })
      const { face, reply, memories: noted } = parseReply(raw)
      void remember(noted).catch(() => {})
      const finalFace = stabilizeFace(face, cur.chat, reply)
      const next: CompanionMeta = {
        ...cur,
        chat: [...cur.chat, { role: 'assistant', content: reply, face: finalFace }],
        lastSeen: Date.now(),
      }
      metaRef.current = next
      saveMeta(next)
      say(finalFace, lastSpokenLine(reply))
    } catch {
      // 网络失败就退回本地台词，不要让房间空白
      say(staticFace, staticLine)
    } finally {
      finish()
    }
  }, [say, saveMeta, remember])

  useEffect(() => {
    if (!pendingProactiveRef.current || !meta.introDate) return
    const kind = pendingProactiveRef.current
    pendingProactiveRef.current = null
    const id = window.setTimeout(() => { void proactiveRef.current(kind) }, 1200)
    return () => window.clearTimeout(id)
  }, [meta.introDate, proactiveTick])

  useEffect(() => { proactiveRef.current = proactive }, [proactive])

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
    memories,
    remember,
    forgetMemory,
    refreshHistory,
    setPanelOpen,
    say,
    react,
    clearLine,
    chat,
    roomAsk,
    proactive,
    clearRoomChat,
    pushRoomLine,
    setApiConfig,
    testConnection,
    clearChat,
  }
}
