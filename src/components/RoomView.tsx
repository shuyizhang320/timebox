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
import { loadDayKey } from '../useCompanion'
import type { useCompanion } from '../useCompanion'
import { useKeyboardInset } from '../useKeyboardInset'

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
    // 兼容全角（）和半角()两种括号动作
    const braces = /（[^）]*）|\([^)]*\)/g
    let cursor = 0
    let m: RegExpExecArray | null
    while ((m = braces.exec(trimmed))) {
      if (m.index > cursor) out.push(...splitSpeech(trimmed.slice(cursor, m.index)))
      out.push({ text: m[0], aside: true })
      cursor = m.index + m[0].length
    }
    if (cursor < trimmed.length) out.push(...splitSpeech(trimmed.slice(cursor)))
  }
  return out.length ? out : [{ text: raw || '……', aside: false }]
}

/** 表情跟着当前显示的这一句走：旁白写耳朵红，立绘就要脸红 */
function faceForSegment(text: string, fallback: Emotion): Emotion {
  if (/生气|恼火|冷冷地|不满|发火/.test(text)) return 'angry'
  if (/脸红|耳尖红|耳朵红|耳根红|红透|红起来|脸颊|发烫|害羞|羞得/.test(text)) return 'blush_smile'
  // 皱眉归到担心，不要误判成生气
  if (/皱眉|眉头|担心|不安|难过|委屈|害怕|怕你不要|怕你离开|不要走|会不会离开|不要丢下|还能见到|见到你吗|你会后悔|你后悔吗/.test(text)) return 'worry'
  if (/笑|开心|高兴|欢喜/.test(text)) return 'happy'
  if (/轻轻|温柔|小心|慢慢/.test(text)) return 'gentle'
  return fallback
}

function nowTod(): TodId {
  const h = new Date().getHours()
  if (h >= 6 && h < 16) return 'day'
  if (h >= 16 && h < 19) return 'dusk'
  return 'night'
}

export function RoomView({ companion, onExit }: Props) {
  useKeyboardInset()
  const { meta, thinking, chatHistory, roomAsk, pushRoomLine, clearRoomChat, setApiConfig, testConnection } = companion
  const [place, setPlace] = useState<PlaceId>('sofa')
  const [tod, setTod] = useState<TodId>(nowTod)
  const [outfit, setOutfit] = useState<OutfitId>(() => (
    new URLSearchParams(window.location.search).get('outfit') === 'uniform' ? 'uniform' : 'home'
  ))
  const [input, setInput] = useState('')
  const [configOpen, setConfigOpen] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [showLog, setShowLog] = useState(false)
  const [logDate, setLogDate] = useState('today')
  const [key, setKey] = useState(meta.apiKey)
  const [baseUrl, setBaseUrl] = useState(meta.baseUrl)
  const [model, setModel] = useState(meta.model)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [testing, setTesting] = useState(false)
  const logRef = useRef<HTMLDivElement>(null)

  const chat = meta.chat ?? []
  // 聊天记录：默认看今天，也能按日期翻之前的对话
  const shownChat = logDate === 'today'
    ? chat
    : (chatHistory.find((h) => h.date === logDate)?.messages ?? [])
  // 对话框逐句推进：最新一条回复拆成动作旁白 + 台词，点一下显示下一句
  const latest = [...chat].reverse().find((m) => m.role === 'assistant')
  const baseFace = ((latest?.face as Emotion) || 'blush_smile') as Emotion
  const segments = useMemo(
    () => splitDialogue(thinking ? '……' : (latest?.content ?? '……你来了。')),
    [latest?.content, thinking],
  )
  const [dialogueIndex, setDialogueIndex] = useState(0)
  useEffect(() => { setDialogueIndex(0) }, [latest?.content])
  const hasMore = dialogueIndex < segments.length - 1
  const segment = segments[Math.min(dialogueIndex, segments.length - 1)]
  const face = faceForSegment(segment.text, baseFace)
  const advanceDialogue = () => {
    if (thinking || !hasMore) return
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

  const send = () => {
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
      <img className="room-character" src={roomFaceUrl(face, outfit, thinking)} alt="Load" draggable={false} />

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
          <select
            className="room-select"
            value={place}
            onChange={(e) => { setPlace(e.target.value as PlaceId); pushRoomLine(`（你们换到了${ROOM_PLACES[e.target.value as PlaceId].label}。）`) }}
          >
            {PLACE_ORDER.map((p) => <option key={p} value={p}>{ROOM_PLACES[p].label}</option>)}
          </select>
          <select
            className="room-select"
            value={tod}
            onChange={(e) => { setTod(e.target.value as TodId); pushRoomLine(`（${TOD_LABEL[e.target.value as TodId]}。）`) }}
          >
            {TOD_ORDER.map((t) => <option key={t} value={t}>{TOD_LABEL[t]}</option>)}
          </select>
          <button
            className="room-select"
            title="换衣服"
            onClick={() => {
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
          onChange={(e) => setInput(e.target.value)}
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
            <button className="room-modal-btn" onClick={() => setShowHelp(false)}>知道了</button>
          </div>
        </div>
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
