import { useEffect, useMemo, useRef, useState } from 'react'
import {
  OUTFIT_LABEL,
  PLACE_ORDER,
  ROOM_PLACES,
  TOD_LABEL,
  autoPlace,
  roomBgUrl,
  roomFaceUrl,
  roomSceneText,
} from '../character'
import type { Emotion, OutfitId, PlaceId, TodId } from '../character'
import { IDLE_FOLLOWUP_MS, loadDayKey } from '../useCompanion'
import type { useCompanion } from '../useCompanion'
import { useKeyboardInset } from '../useKeyboardInset'
import { carryFace, faceFlowIntoLatest, splitDialogue } from '../dialogue'
import { speak, stopSpeak, useTts } from '../tts'
import { MemoryModal } from './MemoryModal'

type Companion = ReturnType<typeof useCompanion>

interface Props {
  companion: Companion
  onExit: () => void
}

const TOD_ORDER: TodId[] = ['day', 'dusk', 'night']


function nowTod(): TodId {
  const h = new Date().getHours()
  if (h >= 6 && h < 16) return 'day'
  if (h >= 16 && h < 19) return 'dusk'
  return 'night'
}

export function RoomView({ companion, onExit }: Props) {
  useKeyboardInset()
  const { meta, thinking, chatHistory, memories, remember, forgetMemory, roomAsk, proactive, pushRoomLine, clearRoomChat, setApiConfig, testConnection } = companion
  const [place, setPlace] = useState<PlaceId>(autoPlace)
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
  // 朗读最新一条回复：只读台词，按顺序逐句读
  const tts = useTts()
  const speaking = tts.id === 'room'
  const toggleSpeak = () => {
    markActivity()
    if (speaking) stopSpeak()
    else if (latest) void speak('room', latest.content, (latest.face as Emotion | undefined) ?? 'smile')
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
        <button
          className={`room-tts${speaking ? ' speaking' : ''}`}
          title={speaking ? '停止朗读' : '朗读这条回复（只读台词）'}
          aria-pressed={speaking}
          disabled={thinking}
          onClick={(e) => { e.stopPropagation(); toggleSpeak() }}
        >
          {speaking ? '■ 停止' : '🔊 朗读'}
        </button>
        <div className={segment.aside ? 'dlg-text dlg-aside' : 'dlg-text'}>
          {segment.text}
        </div>
        {tts.error && <div className="dlg-error">{tts.error}</div>}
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
            <p>点对话框右上角的「朗读」，Load 会把这条回复里的台词按顺序读出来（括号里的动作不读）。阿里云 API Key 在「设置」页的「语音朗读」里填写。</p>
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
