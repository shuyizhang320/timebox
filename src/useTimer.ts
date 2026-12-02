import { useCallback, useEffect, useRef, useState } from 'react'
import { db, getTimer, saveTimer } from './db'
import type { Phase, Settings, TimerState } from './types'
import { DEFAULT_SETTINGS, DEFAULT_TIMER } from './types'
import { dateKey, notify, playChime, requestNotifyPermission } from './utils'

export interface CompletedSession {
  id: number
  label: string
  phase: 'focus' | 'break'
  /** 是否提前结束（正常到点为 false） */
  early?: boolean
}

/** 当前阶段的有效时长：本轮自定义优先，否则用全局设置 */
function phaseMinutes(s: TimerState, cfg: Settings, phase: Phase): number {
  const custom = phase === 'focus' ? s.focusMinutes : s.breakMinutes
  const fallback = phase === 'focus' ? cfg.focusMinutes : cfg.breakMinutes
  const n = Number(custom)
  return Number.isFinite(n) && n >= 1 ? Math.min(180, n) : Math.max(1, fallback)
}

/** 当前阶段已经真实运行的毫秒数，暂停时间不计入 */
function elapsedOf(s: TimerState, at: number): number {
  const accumulated = s.elapsedMs ?? 0
  if (s.status !== 'running' || !s.startedAt) return accumulated
  return accumulated + Math.max(0, at - s.startedAt)
}

export function useTimer(settings: Settings | null) {
  const [state, setState] = useState<TimerState>(DEFAULT_TIMER)
  const [now, setNow] = useState(() => Date.now())
  const [justCompleted, setJustCompleted] = useState<CompletedSession | null>(null)
  const stateRef = useRef(state)
  const settingsRef = useRef(settings)
  const busyRef = useRef(false)

  useEffect(() => { stateRef.current = state }, [state])
  useEffect(() => { settingsRef.current = settings }, [settings])

  useEffect(() => {
    void getTimer().then((t) => {
      // 跨天重置今日计数
      const today = dateKey(Date.now())
      if (t.cycleDate !== today) {
        t = { ...t, cycleCount: 0, cycleDate: today }
      }
      // 若关闭页面期间计时已到点，按到点处理（见下方 effect）
      setState(t)
      stateRef.current = t
    })
  }, [])

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(id)
  }, [])

  const patch = useCallback(async (p: Partial<TimerState>) => {
    const next = { ...stateRef.current, ...p }
    stateRef.current = next
    setState(next)
    await saveTimer(next)
  }, [])

  const remaining = state.status === 'running' && state.endAt
    ? Math.max(0, state.endAt - now)
    : state.remainingMs

  // 到点处理：只跑一次，页面在后台/关闭期间错过的时间也能正确结算
  useEffect(() => {
    if (busyRef.current) return
    if (state.status !== 'running' || !state.endAt) return
    if (now < state.endAt) return
    busyRef.current = true

    const s = stateRef.current
    const cfg = settingsRef.current
    if (!cfg || !s.endAt) { busyRef.current = false; return }

    const finishAt: number = s.endAt
    const phaseDone = s.phase
    const today = dateKey(finishAt)
    const elapsed = elapsedOf(s, finishAt)

    const run = async () => {
      let completed: CompletedSession | null = null

      if (phaseDone === 'focus') {
        const id = await db.records.add({
          start: finishAt - elapsed,
          end: finishAt,
          label: s.label.trim() || '一次专注',
          categoryId: s.categoryId,
          source: 'pomodoro',
          note: '',
          createdAt: Date.now(),
        })
        completed = { id: id ?? 0, label: s.label.trim() || '一次专注', phase: 'focus' }
      } else {
        completed = { id: 0, label: '休息结束', phase: 'break' }
      }

      const nextPhase = phaseDone === 'focus' ? 'break' : 'focus'
      const duration = phaseMinutes(s, cfg, nextPhase) * 60000
      const autoStart = nextPhase === 'focus' ? cfg.autoStartFocus : cfg.autoStartBreak
      const at = Date.now()
      const startedAt = autoStart ? at : null

      const base: TimerState = {
        ...s,
        phase: nextPhase,
        status: autoStart ? 'running' : 'idle',
        endAt: autoStart ? at + duration : null,
        remainingMs: duration,
        startedAt,
        elapsedMs: 0,
        cycleCount: phaseDone === 'focus' ? (s.cycleDate === today ? s.cycleCount + 1 : 1) : s.cycleCount,
        cycleDate: today,
      }
      stateRef.current = base
      setState(base)
      await saveTimer(base)

      playChime(cfg.soundEnabled)
      notify(
        phaseDone === 'focus' ? '专注完成，休息一下' : '休息结束，继续加油',
        phaseDone === 'focus' ? '这段时间记录好了，起来活动活动吧' : '准备好了就开始下一轮专注',
      )
      setJustCompleted(completed)
      busyRef.current = false
    }

    void run().catch(() => { busyRef.current = false })
  }, [now, state.status, state.endAt])

  const start = useCallback(() => {
    requestNotifyPermission()
    const s = stateRef.current
    const cfg = settingsRef.current
    if (!cfg || s.status === 'running') return
    const today = dateKey(Date.now())
    const at = Date.now()
    void patch({
      status: 'running',
      endAt: at + s.remainingMs,
      // 每次开始都重置本段起点，暂停时间已经累计进 elapsedMs
      startedAt: at,
      elapsedMs: s.elapsedMs ?? 0,
      cycleCount: s.cycleDate === today ? s.cycleCount : 0,
      cycleDate: today,
    })
  }, [patch])

  const pause = useCallback(() => {
    const s = stateRef.current
    if (s.status !== 'running' || !s.endAt) return
    const at = Date.now()
    void patch({
      status: 'paused',
      endAt: null,
      remainingMs: Math.max(0, s.endAt - at),
      elapsedMs: elapsedOf(s, at),
    })
  }, [patch])

  const reset = useCallback(() => {
    const cfg = settingsRef.current
    if (!cfg) return
    const s = stateRef.current
    const duration = phaseMinutes(s, cfg, s.phase) * 60000
    void patch({ status: 'idle', endAt: null, remainingMs: duration, startedAt: null, elapsedMs: 0 })
  }, [patch])

  /** 跳过：不产生记录，直接切到下一阶段 */
  const skip = useCallback(() => {
    const cfg = settingsRef.current
    if (!cfg) return
    const s = stateRef.current
    const nextPhase = s.phase === 'focus' ? 'break' : 'focus'
    const duration = phaseMinutes(s, cfg, nextPhase) * 60000
    void patch({
      phase: nextPhase,
      status: 'idle',
      endAt: null,
      remainingMs: duration,
      startedAt: null,
      elapsedMs: 0,
    })
  }, [patch])

  /** 提前结束：专注按实际时长写记录；休息直接切回下一阶段 */
  const finishEarly = useCallback(async () => {
    const s = stateRef.current
    const cfg = settingsRef.current
    if (!cfg || busyRef.current) return
    if (s.status !== 'running' && s.status !== 'paused') return
    busyRef.current = true
    try {
      const at = Date.now()
      const elapsed = elapsedOf(s, at)
      const phaseDone = s.phase
      let completed: CompletedSession | null = null

      if (phaseDone === 'focus') {
        if (elapsed > 0) {
          const id = await db.records.add({
            start: at - elapsed,
            end: at,
            label: s.label.trim() || '一次专注',
            categoryId: s.categoryId,
            source: 'pomodoro',
            note: '提前结束',
            createdAt: at,
          })
          completed = { id: id ?? 0, label: s.label.trim() || '一次专注', phase: 'focus', early: true }
        }
      } else {
        completed = { id: 0, label: '休息结束', phase: 'break', early: true }
      }

      const nextPhase = phaseDone === 'focus' ? 'break' : 'focus'
      const duration = phaseMinutes(s, cfg, nextPhase) * 60000
      const today = dateKey(at)
      const next: TimerState = {
        ...s,
        phase: nextPhase,
        status: 'idle',
        endAt: null,
        remainingMs: duration,
        startedAt: null,
        elapsedMs: 0,
        cycleCount: phaseDone === 'focus' ? (s.cycleDate === today ? s.cycleCount + 1 : 1) : s.cycleCount,
        cycleDate: today,
      }
      stateRef.current = next
      setState(next)
      await saveTimer(next)

      playChime(cfg.soundEnabled)
      notify(
        phaseDone === 'focus' ? '专注已提前结束' : '休息已提前结束',
        phaseDone === 'focus' ? `已按实际时长记录 ${Math.round(elapsed / 60000)} 分钟` : '可以继续下一轮专注了',
      )
      setJustCompleted(completed)
    } finally {
      busyRef.current = false
    }
  }, [])

  /** 修改本轮及之后的专注/休息时长；空闲时立即同步剩余时间 */
  const setDurations = useCallback((focusMinutes: number, breakMinutes: number) => {
    const s = stateRef.current
    const cfg = settingsRef.current ?? DEFAULT_SETTINGS
    const f = Math.min(180, Math.max(1, Math.round(Number(focusMinutes) || phaseMinutes(s, cfg, 'focus'))))
    const b = Math.min(60, Math.max(1, Math.round(Number(breakMinutes) || phaseMinutes(s, cfg, 'break'))))
    const next: TimerState = { ...s, focusMinutes: f, breakMinutes: b }
    if (s.status === 'idle') next.remainingMs = phaseMinutes(next, cfg, s.phase) * 60000
    void patch(next)
  }, [patch])

  const setLabel = useCallback((label: string) => void patch({ label }), [patch])
  const setCategory = useCallback((categoryId: string) => void patch({ categoryId }), [patch])
  const switchPhase = useCallback((phase: 'focus' | 'break') => {
    const cfg = settingsRef.current
    if (!cfg) return
    const s = stateRef.current
    const duration = phaseMinutes(s, cfg, phase) * 60000
    void patch({ phase, status: 'idle', endAt: null, remainingMs: duration, startedAt: null, elapsedMs: 0 })
  }, [patch])

  const dismissCompleted = useCallback(() => setJustCompleted(null), [])

  const updateCompletedLabel = useCallback(async (id: number, label: string, categoryId: string) => {
    if (id) await db.records.update(id, { label, categoryId })
    setJustCompleted(null)
  }, [])

  return {
    state,
    remaining,
    justCompleted,
    dismissCompleted,
    updateCompletedLabel,
    start,
    pause,
    reset,
    skip,
    finishEarly,
    setDurations,
    setLabel,
    setCategory,
    switchPhase,
  }
}
