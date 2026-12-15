import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { CHAT_AVATAR, isDaytime } from '../character'
import type { Emotion } from '../character'
import { IDLE_FOLLOWUP_MS, loadDayKey } from '../useCompanion'
import type { useCompanion } from '../useCompanion'
import { speak, stopSpeak, useTts } from '../tts'
import { MemoryModal } from './MemoryModal'

type Companion = ReturnType<typeof useCompanion>

interface Props {
  companion: Companion
  context: string
  onEnterRoom: () => void
}

interface FloatPos { x: number; y: number }

const POS_KEY = 'timebox:companion-float-pos'

function loadFloatPos(): FloatPos | null {
  try {
    const raw = localStorage.getItem(POS_KEY)
    if (!raw) return null
    const p = JSON.parse(raw) as FloatPos
    return typeof p.x === 'number' && typeof p.y === 'number' ? p : null
  } catch {
    return null
  }
}

export function CompanionWidget({ companion, context, onEnterRoom }: Props) {
  const { state, meta, panelOpen, thinking, chatHistory, memories, remember, forgetMemory, setPanelOpen, chat, proactive, setApiConfig, testConnection, clearChat } = companion
  const [input, setInput] = useState('')
  const [logDate, setLogDate] = useState('today')
  const [configOpen, setConfigOpen] = useState(false)
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [testing, setTesting] = useState(false)
  const [key, setKey] = useState(meta.apiKey)
  const [baseUrl, setBaseUrl] = useState(meta.baseUrl)
  const [model, setModel] = useState(meta.model)
  const tts = useTts()
  const messagesRef = useRef<HTMLDivElement>(null)
  const lastActivityRef = useRef(Date.now())
  const markActivity = () => { lastActivityRef.current = Date.now() }
  const shownChat = logDate === 'today'
    ? meta.chat
    : (chatHistory.find((h) => h.date === logDate)?.messages ?? [])
  const [floatPos, setFloatPos] = useState<FloatPos | null>(loadFloatPos)
  const floatRef = useRef<HTMLDivElement>(null)
  const posRef = useRef<FloatPos | null>(floatPos)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)

  useEffect(() => {
    const onResize = () => {
      const p = posRef.current
      const el = floatRef.current
      if (!p || !el) return
      const x = Math.max(4, Math.min(p.x, window.innerWidth - el.offsetWidth - 4))
      const y = Math.max(4, Math.min(p.y, window.innerHeight - el.offsetHeight - 4))
      if (x !== p.x || y !== p.y) {
        const next = { x, y }
        posRef.current = next
        setFloatPos(next)
        try { localStorage.setItem(POS_KEY, JSON.stringify(next)) } catch { /* 忽略隐私模式 */ }
      }
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // 面板每次打开、切日期或有新消息时，都直接定位到最新一条
  useEffect(() => {
    if (!panelOpen) return
    const el = messagesRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [panelOpen, shownChat, logDate, thinking])

  /** 浮窗聊天里她沉默几分钟，白天由 Load 主动找话 */
  useEffect(() => {
    if (!panelOpen || logDate !== 'today') return
    lastActivityRef.current = Date.now()
    if (thinking) return
    const id = window.setInterval(() => {
      if (!isDaytime()) return
      if (Date.now() - lastActivityRef.current < IDLE_FOLLOWUP_MS) return
      lastActivityRef.current = Date.now()
      void proactive('idle')
    }, 30_000)
    return () => window.clearInterval(id)
  }, [panelOpen, logDate, thinking, proactive])

  const onFloatPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const origin = posRef.current ?? { x: rect.left, y: rect.top }
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: origin.x,
      originY: origin.y,
      moved: false,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onFloatPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (!d.moved && Math.hypot(dx, dy) < 6) return
    d.moved = true
    const el = floatRef.current
    if (!el) return
    const x = Math.max(4, Math.min(window.innerWidth - el.offsetWidth - 4, d.originX + dx))
    const y = Math.max(4, Math.min(window.innerHeight - el.offsetHeight - 4, d.originY + dy))
    const next = { x, y }
    posRef.current = next
    setFloatPos(next)
  }

  const onFloatPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    dragRef.current = null
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* 已释放 */ }
    if (!d.moved) {
      setPanelOpen(true)
      return
    }
    const p = posRef.current
    if (p) {
      try { localStorage.setItem(POS_KEY, JSON.stringify(p)) } catch { /* 忽略隐私模式 */ }
    }
  }

  const send = () => {
    markActivity()
    const text = input.trim()
    if (!text || thinking) return
    setInput('')
    void chat(text)
  }

  return (
    <>
      {!panelOpen && (
        <div
          ref={floatRef}
          className="companion-float"
          role="button"
          tabIndex={0}
          aria-label="打开和 Load 的对话；可拖动位置"
          style={floatPos ? { left: floatPos.x, top: floatPos.y, right: 'auto', bottom: 'auto' } : undefined}
          onPointerDown={onFloatPointerDown}
          onPointerMove={onFloatPointerMove}
          onPointerUp={onFloatPointerUp}
          onPointerCancel={() => { dragRef.current = null }}
          onKeyDown={(e: ReactKeyboardEvent<HTMLDivElement>) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPanelOpen(true) }
          }}
        >
          {state.line && (
            <div className="companion-bubble">
              <span className="bubble-name">Load</span>
              <span className="bubble-text">{state.line}</span>
              <span className="bubble-tail" />
            </div>
          )}
          <div className="companion-avatar">
            <img src={CHAT_AVATAR} alt="Load" loading="lazy" />
          </div>
        </div>
      )}

      {panelOpen && (
        <div className="chat-panel">
          <div className="chat-header">
            <div className="chat-ident">
              <img src={CHAT_AVATAR} alt="Load" />
              <div>
                <div className="chat-name">Load</div>
                <div className="chat-sub">{context}</div>
              </div>
            </div>
            <div className="chat-header-actions">
              <button className="chat-icon-btn" title="他记住的事" onClick={() => setMemoryOpen(true)}>✦</button>
              <button className="chat-icon-btn" title="进入 Load 的房间" onClick={onEnterRoom}>◆</button>
              <button className="chat-icon-btn" title="API 设置" onClick={() => setConfigOpen((v) => !v)}>⚙</button>
              <button className="chat-icon-btn" title="收起" onClick={() => setPanelOpen(false)}>×</button>
            </div>
          </div>

          {configOpen && (
            <div className="chat-config">
              <label className="field-label">API Key</label>
              <input className="input" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-..." />
              <div className="form-row">
                <div>
                  <label className="field-label">接口地址</label>
                  <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
                </div>
                <div>
                  <label className="field-label">模型</label>
                  <input className="input" value={model} onChange={(e) => setModel(e.target.value)} />
                </div>
              </div>
              <p className="config-hint">接口地址填到根地址即可，程序自动拼 /v1/messages，不要自己带 /v1。</p>
              {testResult && (
                <p className={`config-test ${testResult.ok ? 'ok' : 'fail'}`}>{testResult.message}</p>
              )}
              <div className="config-actions">
                <button className="btn btn-ghost btn-sm" disabled={testing} onClick={async () => {
                  setTesting(true); setTestResult(null)
                  setTestResult(await testConnection(key, baseUrl, model))
                  setTesting(false)
                }}>{testing ? '测试中…' : '测试连接'}</button>
                <button className="btn btn-primary btn-sm" onClick={() => { setApiConfig(key, baseUrl, model); setConfigOpen(false) }}>保存设置</button>
              </div>
            </div>
          )}

          <div className="chat-history-bar">
            <span>记录日期</span>
            <select value={logDate} onChange={(e) => setLogDate(e.target.value)}>
              <option value="today">今天 · {loadDayKey()}</option>
              {chatHistory.map((h) => (
                <option key={h.date} value={h.date}>{h.date}</option>
              ))}
            </select>
          </div>

          <div className="chat-messages" ref={messagesRef}>
            {shownChat.length === 0 && (
              <div className="chat-empty">
                <img src={CHAT_AVATAR} alt="Load" />
                <p>{logDate === 'today' ? '……你来了。' : '这一天还没有对话。'}</p>
                <p className="chat-empty-sub">想说什么，就打出来吧。这里和「Load 的房间」是同一份对话。</p>
              </div>
            )}
            {shownChat.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'msg user' : 'msg load'}>
                {m.role === 'assistant' && <img className="msg-avatar" src={CHAT_AVATAR} alt="" />}
                <div className="msg-body">
                  <div className="msg-bubble">{m.content}</div>
                  {m.role === 'assistant' && (
                    <button
                      className="tts-btn"
                      title={tts.id === `panel-${i}` ? '停止朗读' : '朗读这条回复'}
                      onClick={() => {
                        if (tts.id === `panel-${i}`) stopSpeak()
                        else void speak(`panel-${i}`, m.content, (m.face as Emotion | undefined) ?? 'smile')
                      }}
                    >
                      {tts.id === `panel-${i}` ? '■ 停止' : '🔊 朗读'}
                    </button>
                  )}
                </div>
              </div>
            ))}
            {thinking && (
              <div className="msg load">
                <img className="msg-avatar" src={CHAT_AVATAR} alt="" />
                <div className="msg-bubble typing">……</div>
              </div>
            )}
          </div>
          {tts.error && <p className="tts-error">{tts.error}</p>}

          <div className="chat-input-row">
            <input
              className="input"
              value={input}
              onChange={(e) => { setInput(e.target.value); markActivity() }}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
              placeholder={logDate === 'today' ? '和 Load 说点什么…' : '历史记录：切回今天才能继续对话'}
              disabled={thinking || logDate !== 'today'}
            />
            <button className="btn btn-primary btn-sm" onClick={send} disabled={thinking || logDate !== 'today' || !input.trim()}>发送</button>
            <button className="btn btn-ghost btn-sm" title="清空对话（旧记录按日期存档）" onClick={clearChat} disabled={logDate !== 'today'}>清</button>
          </div>
        </div>
      )}

      {memoryOpen && (
        <MemoryModal
          memories={memories}
          onClose={() => setMemoryOpen(false)}
          onDelete={(id) => { void forgetMemory(id) }}
          onAdd={(text) => { void remember([text]) }}
        />
      )}
    </>
  )
}
