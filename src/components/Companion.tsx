import { useEffect, useRef, useState } from 'react'
import { FACES } from '../character'
import type { Emotion } from '../character'
import type { useCompanion } from '../useCompanion'
import { VoiceInputButton } from './VoiceInputButton'

type Companion = ReturnType<typeof useCompanion>

interface Props {
  companion: Companion
  context: string
  onEnterRoom: () => void
}

export function CompanionWidget({ companion, context, onEnterRoom }: Props) {
  const { state, meta, panelOpen, thinking, setPanelOpen, chat, setApiConfig, clearChat } = companion
  const [input, setInput] = useState('')
  const [configOpen, setConfigOpen] = useState(false)
  const [key, setKey] = useState(meta.apiKey)
  const [baseUrl, setBaseUrl] = useState(meta.baseUrl)
  const [model, setModel] = useState(meta.model)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [meta.chat, thinking])

  const send = () => {
    const text = input.trim()
    if (!text || thinking) return
    setInput('')
    void chat(text)
  }

  return (
    <>
      {!panelOpen && (
        <div className="companion-float" onClick={() => setPanelOpen(true)}>
          {state.line && (
            <div className="companion-bubble">
              <span className="bubble-name">Load</span>
              <span className="bubble-text">{state.line}</span>
              <span className="bubble-tail" />
            </div>
          )}
          <div className="companion-avatar">
            <img src={FACES[state.face]} alt="Load" loading="lazy" />
          </div>
        </div>
      )}

      {panelOpen && (
        <div className="chat-panel">
          <div className="chat-header">
            <div className="chat-ident">
              <img src={FACES[state.face]} alt="Load" />
              <div>
                <div className="chat-name">Load</div>
                <div className="chat-sub">{context}</div>
              </div>
            </div>
            <div className="chat-header-actions">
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
              <p className="config-hint">默认 DeepSeek 的 Anthropic 兼容接口。人设取自游戏里的 load_ai_prompt.txt。</p>
              <button className="btn btn-primary btn-sm" onClick={() => { setApiConfig(key, baseUrl, model); setConfigOpen(false) }}>保存设置</button>
            </div>
          )}

          <div className="chat-messages">
            {meta.chat.length === 0 && (
              <div className="chat-empty">
                <img src={FACES.smile} alt="Load" />
                <p>……你来了。</p>
                <p className="chat-empty-sub">想说什么，就打出来吧。这里和「Load 的房间」是同一份对话。</p>
              </div>
            )}
            {meta.chat.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'msg user' : 'msg load'}>
                {m.role === 'assistant' && <img className="msg-avatar" src={FACES[(m.face as Emotion) ?? 'normal']} alt="" />}
                <div className="msg-bubble">{m.content}</div>
              </div>
            ))}
            {thinking && (
              <div className="msg load">
                <img className="msg-avatar" src={FACES[state.face]} alt="" />
                <div className="msg-bubble typing">……</div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          <div className="chat-input-row">
            <input
              className="input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
              placeholder="和 Load 说点什么…"
              disabled={thinking}
            />
            <VoiceInputButton value={input} onChange={setInput} disabled={thinking} compact />
            <button className="btn btn-primary btn-sm" onClick={send} disabled={thinking || !input.trim()}>发送</button>
            <button className="btn btn-ghost btn-sm" title="清空对话" onClick={clearChat}>清</button>
          </div>
        </div>
      )}
    </>
  )
}
