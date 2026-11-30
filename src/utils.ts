export function dateKey(ts: number): string {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** yyyy-MM-dd → 当天中午时间戳（避免时区跨天问题） */
export function fromDateStr(s: string): number {
  return new Date(`${s}T12:00:00`).getTime()
}

/** 日期字符串加减天数 */
export function addDays(dateStr: string, delta: number): string {
  const d = new Date(`${dateStr}T12:00:00`)
  d.setDate(d.getDate() + delta)
  return dateKey(d.getTime())
}

/** 所在周的周一 yyyy-MM-dd */
export function mondayOf(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00`)
  const wd = (d.getDay() + 6) % 7 // 周一=0
  return addDays(dateStr, -wd)
}

/** 所在月的 1 号 */
export function firstOfMonth(dateStr: string): string {
  return `${dateStr.slice(0, 7)}-01`
}

/** 月份加减 */
export function addMonths(dateStr: string, delta: number): string {
  const d = new Date(`${dateStr.slice(0, 7)}-01T12:00:00`)
  d.setMonth(d.getMonth() + delta)
  return dateKey(d.getTime())
}

/** 某月的全部日期（yyyy-MM-dd[]） */
export function daysOfMonth(dateStr: string): string[] {
  const first = firstOfMonth(dateStr)
  const next = addMonths(first, 1)
  const out: string[] = []
  for (let s = first; s < next; s = addDays(s, 1)) out.push(s)
  return out
}

/** 周几中文，周一=一 */
export function weekdayCN(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00`)
  return ['日', '一', '二', '三', '四', '五', '六'][d.getDay()]
}

export function dayRange(ts: number): [number, number] {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  const start = d.getTime()
  d.setDate(d.getDate() + 1)
  return [start, d.getTime()]
}

export function formatClock(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function formatTimer(ms: number): string {
  const total = Math.ceil(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function formatDuration(ms: number): string {
  const mins = Math.round(ms / 60000)
  if (mins < 60) return `${mins} 分钟`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h} 小时 ${m} 分` : `${h} 小时`
}

export function formatDateLabel(ts: number): string {
  const d = new Date(ts)
  const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()]
  return `${d.getMonth() + 1}月${d.getDate()}日 周${week}`
}

export function parseLocalDateTime(dateStr: string, timeStr: string): number {
  return new Date(`${dateStr}T${timeStr}:00`).getTime()
}

/** 短提示音：专注结束/休息结束 */
export function playChime(enabled: boolean) {
  if (!enabled) return
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new AudioCtx()
    const notes = [660, 880, 990]
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18)
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.18 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.35)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(ctx.currentTime + i * 0.18)
      osc.stop(ctx.currentTime + i * 0.18 + 0.4)
    })
    window.setTimeout(() => void ctx.close(), 1500)
  } catch {
    // 音频不可用时静默
  }
}

export function notify(title: string, body: string) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  try {
    new Notification(title, { body, icon: `${import.meta.env.BASE_URL}icon-192.png` })
  } catch {
    // 忽略
  }
}

export function requestNotifyPermission() {
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    void Notification.requestPermission()
  }
}
