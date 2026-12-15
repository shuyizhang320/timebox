/**
 * Load 的语音朗读：调用阿里云百炼的语音合成接口，使用复刻的固定音色。
 * 音色和模型写死在这里，网页上不提供切换；只有阿里云 API Key 需要用户在设置页填写。
 */
import { useSyncExternalStore } from 'react'
import { db } from './db'
import { carryFace, splitDialogue } from './dialogue'
import type { Emotion } from './character'

const TTS_MODEL = 'cosyvoice-v3.5-flash'
const TTS_VOICE = 'cosyvoice-v3.5-flash-bailian-151e2e2f583c43869735ec08fb7e31ad'
/** 阿里云百炼的业务空间 ID：这个模型的接口地址必须带上它 */
const TTS_WORKSPACE_ID = 'ws-ytk2w4shmy5yttzu'
const TTS_URL = TTS_WORKSPACE_ID
  ? `https://${TTS_WORKSPACE_ID}.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer`
  : ''
const CONFIG_KEY = 'ttsApiKey'

export const TTS_SAMPLE = '抒意，你来了。今天也辛苦了。'

export async function getTtsApiKey(): Promise<string> {
  const m = await db.meta.get(CONFIG_KEY)
  return typeof m?.value === 'string' ? m.value : ''
}

export async function saveTtsApiKey(apiKey: string): Promise<void> {
  await db.meta.put({ key: CONFIG_KEY, value: apiKey.trim() })
}

/**
 * 不加语气、语速、音调调整：实测加上这些调整后，读出来的声音会明显偏离复刻的音色。
 * 句与句之间的停顿仍由程序控制（见 PAUSE）。
 */

/** 句间停顿（毫秒）：由程序控制，不交给语音引擎 */
const PAUSE = { base: 380, question: 480, exclaim: 400, ellipsis: 750, aside: 350 }

function pauseAfter(text: string): number {
  if (/(……|\.\.\.|…)\s*[”」』"]*$/.test(text)) return PAUSE.ellipsis
  if (/[？?]\s*[”」』"]*$/.test(text)) return PAUSE.question
  if (/[！!]\s*[”」』"]*$/.test(text)) return PAUSE.exclaim
  return PAUSE.base
}

/** 去掉不该读出来的符号：Markdown 标记、英文情绪标签、首尾引号 */
function cleanSpeech(text: string): string {
  return text
    .replace(/\[[a-z][a-z ,']*\]/gi, '')
    .replace(/[*#`~_]+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'“”'‘’「」『』]+|[\s"'“”'‘’「」『』]+$/g, '')
    .trim()
}

export interface SpokenLine {
  text: string
  emotion: Emotion
  /** 读完后停顿多久再读下一句 */
  pauseAfterMs: number
}

/** 从一条回复里取出要读的台词：括号动作不读，但会让停顿稍长 */
export function spokenLines(content: string, startFace: Emotion = 'smile'): SpokenLine[] {
  const out: SpokenLine[] = []
  let carry: Emotion = startFace
  let afterAside = false
  for (const seg of splitDialogue(content)) {
    carry = carryFace(carry, seg.text)
    if (seg.aside) { afterAside = true; continue }
    const text = cleanSpeech(seg.text)
    if (!text) continue
    out.push({ text, emotion: carry, pauseAfterMs: pauseAfter(text) + (afterAside ? PAUSE.aside : 0) })
    afterAside = false
  }
  return out
}

function describeError(e: unknown): string {
  if (e instanceof TtsHttpError) return e.message
  if (e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError')) return '语音生成超时，请稍后再试'
  return '连不上阿里云语音接口，请检查网络'
}

class TtsHttpError extends Error {}

async function synthesize(text: string, _emotion: Emotion, apiKey: string, signal: AbortSignal): Promise<string> {
  const ctrl = new AbortController()
  const onAbort = () => ctrl.abort()
  signal.addEventListener('abort', onAbort)
  const timer = window.setTimeout(() => ctrl.abort(), 45_000)
  try {
    if (!TTS_URL) throw new TtsHttpError('语音朗读还没有配置完成，请联系开发者')
    const res = await fetch(TTS_URL, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: TTS_MODEL,
        input: { text, voice: TTS_VOICE, format: 'mp3' },
      }),
    })
    let data: { output?: { audio?: { url?: string } }; message?: string } | null = null
    try {
      data = await res.json()
    } catch {
      data = null
    }
    const message = data?.message ?? ''
    if (!res.ok) {
      if (res.status === 401) throw new TtsHttpError('阿里云 API Key 不正确，请到「设置」里检查')
      if (res.status === 403) throw new TtsHttpError(`这个阿里云 API Key 没有语音接口权限${message ? `：${message}` : ''}`)
      if (res.status === 429) throw new TtsHttpError('请求太频繁，请稍后再试')
      throw new TtsHttpError(`语音接口报错（HTTP ${res.status}）${message ? `：${message}` : ''}`)
    }
    const url = data?.output?.audio?.url
    if (!url) throw new TtsHttpError(`语音接口没有返回音频（HTTP ${res.status}）${message ? `：${message}` : ''}`)
    return url
  } finally {
    window.clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
  }
}

interface TtsState {
  /** 正在朗读的消息 id；没有在朗读时为 null */
  id: string | null
  /** 最近一次朗读失败的原因，空串表示没有错误 */
  error: string
}

let state: TtsState = { id: null, error: '' }
const listeners = new Set<() => void>()
let job: AbortController | null = null
let audio: HTMLAudioElement | null = null

function setState(next: Partial<TtsState>) {
  state = { ...state, ...next }
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => { signal.removeEventListener('abort', done); window.clearTimeout(id); resolve() }
    const id = window.setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })
}

/** 播放一段音频，直到播完、出错或被打断 */
function play(url: string): Promise<void> {
  return new Promise((resolve) => {
    const a = new Audio(url)
    audio = a
    const done = () => { if (audio === a) audio = null; resolve() }
    a.onended = done
    a.onerror = () => done()
    a.onpause = () => done()
    a.play().catch(() => done())
  })
}

/** 停止当前朗读 */
export function stopSpeak() {
  job?.abort()
  job = null
  audio?.pause()
  setState({ id: null })
}

/**
 * 朗读一条回复：只读台词，逐句合成、按顺序播放。
 * 播放当前句时提前生成下一句，句与句之间按标点留出停顿。
 */
export async function speak(id: string, content: string, startFace: Emotion = 'smile'): Promise<void> {
  stopSpeak()
  const apiKey = await getTtsApiKey()
  if (!apiKey) {
    setState({ error: '还没有填写阿里云 API Key，请到「设置」里的「语音朗读」填写' })
    return
  }
  const lines = spokenLines(content, startFace)
  if (!lines.length) {
    setState({ error: '这条回复里只有动作描写，没有台词' })
    return
  }
  const ctrl = new AbortController()
  job = ctrl
  setState({ id, error: '' })
  try {
    let next = synthesize(lines[0].text, lines[0].emotion, apiKey, ctrl.signal)
    for (let i = 0; i < lines.length; i++) {
      const url = await next
      if (i + 1 < lines.length) {
        next = synthesize(lines[i + 1].text, lines[i + 1].emotion, apiKey, ctrl.signal)
        // 这一句的音频留到下一轮才取用；如果这一句先播完被停止，避免它成为未处理的报错
        next.catch(() => {})
      }
      await play(url)
      if (ctrl.signal.aborted) return
      if (i + 1 < lines.length) await sleep(lines[i].pauseAfterMs, ctrl.signal)
    }
  } catch (e) {
    if (!ctrl.signal.aborted) setState({ error: describeError(e) })
  } finally {
    if (job === ctrl) {
      job = null
      setState({ id: null })
    }
  }
}

/** 设置页的试听：用固定音色读一句 Load 的台词 */
export async function playSample(apiKey: string): Promise<{ ok: boolean; message: string }> {
  stopSpeak()
  try {
    const url = await synthesize(TTS_SAMPLE, 'smile', apiKey, new AbortController().signal)
    await play(url)
    return { ok: true, message: '试听结束' }
  } catch (e) {
    return { ok: false, message: describeError(e) }
  }
}

export function useTts(): TtsState {
  return useSyncExternalStore(subscribe, () => state, () => state)
}
