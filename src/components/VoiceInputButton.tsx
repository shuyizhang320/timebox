import { useEffect, useMemo, useRef, useState } from 'react'

interface SpeechAlternative {
  transcript: string
}

interface SpeechResult {
  isFinal: boolean
  0: SpeechAlternative
  length: number
}

interface SpeechRecognitionEventLike {
  resultIndex: number
  results: ArrayLike<SpeechResult>
}

interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onstart: (() => void) | null
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: { error?: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike

function getRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

function errorText(code?: string): string {
  if (code === 'not-allowed' || code === 'service-not-allowed') return '需要允许麦克风权限'
  if (code === 'network') return '语音识别需要网络连接'
  if (code === 'no-speech') return '没有听清，再说一次'
  if (code === 'audio-capture') return '没有找到可用的麦克风'
  if (code === 'aborted') return ''
  return '语音识别失败，请重试'
}

interface Props {
  value: string
  onChange: (text: string) => void
  disabled?: boolean
  compact?: boolean
  dark?: boolean
}

/** 语音转文字按钮：识别结果追加到当前文本末尾，再点一次结束。 */
export function VoiceInputButton({ value, onChange, disabled = false, compact = false, dark = false }: Props) {
  const ctor = useMemo(getRecognitionCtor, [])
  const [listening, setListening] = useState(false)
  const [error, setError] = useState('')
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const baseRef = useRef(value)
  const finalRef = useRef('')
  const interimRef = useRef('')
  const onChangeRef = useRef(onChange)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    const recognition = recognitionRef.current
    recognitionRef.current = null
    if (recognition) {
      recognition.onend = null
      recognition.onresult = null
      recognition.onerror = null
      try { recognition.abort() } catch { /* ignore */ }
    }
  }, [])

  const emit = (includeInterim: boolean) => {
    const recognized = finalRef.current + (includeInterim ? interimRef.current : '')
    onChangeRef.current(baseRef.current + recognized)
  }

  const start = () => {
    if (!ctor || listening) return
    setError('')
    baseRef.current = value
    finalRef.current = ''
    interimRef.current = ''

    try {
      const recognition = new ctor()
      recognition.lang = 'zh-CN'
      recognition.continuous = true
      recognition.interimResults = true
      recognition.maxAlternatives = 1

      recognition.onstart = () => setListening(true)
      recognition.onresult = (event) => {
        let interim = ''
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i]
          const transcript = result[0]?.transcript ?? ''
          if (result.isFinal) finalRef.current += transcript
          else interim += transcript
        }
        interimRef.current = interim
        emit(true)
      }
      recognition.onerror = (event) => {
        const message = errorText(event.error)
        if (message) setError(message)
        emit(false)
      }
      recognition.onend = () => {
        setListening(false)
        emit(false)
        recognitionRef.current = null
      }

      recognitionRef.current = recognition
      recognition.start()
    } catch {
      setError('无法启动语音识别')
      setListening(false)
    }
  }

  const stop = () => {
    const recognition = recognitionRef.current
    if (!recognition) return
    try { recognition.stop() } catch { setListening(false) }
  }

  useEffect(() => {
    if (disabled && listening) stop()
  }, [disabled, listening])

  const classes = [
    'voice-btn',
    compact ? 'voice-btn-compact' : '',
    dark ? 'voice-btn-dark' : '',
    listening ? 'listening' : '',
  ].filter(Boolean).join(' ')

  return (
    <span className="voice-wrap">
      <button
        type="button"
        className={classes}
        onClick={() => (listening ? stop() : start())}
        disabled={!ctor || disabled}
        title={ctor ? (listening ? '停止语音识别' : '点击开始语音输入，再点一次结束') : '当前浏览器不支持语音输入，建议使用 Chrome'}
      >
        <span className="voice-dot" />
        {listening ? '停止' : (compact ? '语音' : '语音输入')}
      </button>
      {error && <span className={dark ? 'voice-error voice-error-dark' : 'voice-error'} role="alert">{error}</span>}
    </span>
  )
}
