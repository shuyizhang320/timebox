import { useCallback, useEffect, useRef, useState } from 'react'
import { db, getTimer, saveTimer } from './db'
import type { Settings, TimerState } from './types'
import { DEFAULT_TIMER } from './types'
import { dateKey, notify, playChime, requestNotifyPermission } from './utils'

export interface CompletedSession {
  id: number
  label: string
  phase: 'focus' | 'break'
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

    const run = async () => {
      let completed: CompletedSession | null = null

      if (phaseDone === 'focus') {
        const start = s.startedAt ?? finishAt - cfg.focusMinutes * 60000
        const id = await db.records.add({
          start,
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
      const duration = (nextPhase === 'focus' ? cfg.focusMinutes : cfg.breakMinutes) * 60000
      const autoStart = nextPhase === 'focus' ? cfg.autoStartFocus : cfg.autoStartBreak

      const base: TimerState = {
        ...s,
        phase: nextPhase,
        status: autoStart ? 'running' : 'idle',
        endAt: autoStart ? Date.now() + duration : null,
        remainingMs: duration,
        startedAt: autoStart ? Date.now() : null,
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
    void patch({
      status: 'running',
      endAt: Date.now() + s.remainingMs,
      startedAt: s.status === 'paused' ? s.startedAt : Date.now(),
      cycleCount: s.cycleDate === today ? s.cycleCount : 0,
      cycleDate: today,
    })
  }, [patch])

  const pause = useCallback(() => {
    const s = stateRef.current
    if (s.status !== 'running' || !s.endAt) return
    void patch({ status: 'paused', endAt: null, remainingMs: Math.max(0, s.endAt - Date.now()) })
  }, [patch])

  const reset = useCallback(() => {
    const cfg = settingsRef.current
    if (!cfg) return
    const duration = (stateRef.current.phase === 'focus' ? cfg.focusMinutes : cfg.breakMinutes) * 60000
    void patch({ status: 'idle', endAt: null, remainingMs: duration, startedAt: null })
  }, [patch])

  const skip = useCallback(() => {
    const cfg = settingsRef.current
    if (!cfg) return
    const nextPhase = stateRef.current.phase === 'focus' ? 'break' : 'focus'
    const duration = (nextPhase === 'focus' ? cfg.focusMinutes : cfg.breakMinutes) * 60000
    void patch({
      phase: nextPhase,
      status: 'idle',
      endAt: null,
      remainingMs: duration,
      startedAt: null,
    })
  }, [patch])

  const setLabel = useCallback((label: string) => void patch({ label }), [patch])
  const setCategory = useCallback((categoryId: string) => void patch({ categoryId }), [patch])
  const switchPhase = useCallback((phase: 'focus' | 'break') => {
    const cfg = settingsRef.current
    if (!cfg) return
    const duration = (phase === 'focus' ? cfg.focusMinutes : cfg.breakMinutes) * 60000
    void patch({ phase, status: 'idle', endAt: null, remainingMs: duration, startedAt: null })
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
    setLabel,
    setCategory,
    switchPhase,
  }
}
