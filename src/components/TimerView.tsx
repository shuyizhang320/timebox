import { useState } from 'react'
import type { Settings } from '../types'
import type { useTimer } from '../useTimer'
import { dayRange, formatDateLabel, formatDuration, formatTimer } from '../utils'

type Timer = ReturnType<typeof useTimer>

interface Props {
  timer: Timer
  settings: Settings
  records: { start: number; end: number; source: string }[]
}

export function TimerView({ timer, settings, records }: Props) {
  const { state, remaining, start, pause, reset, skip, setLabel, setCategory, switchPhase } = timer
  const [noteLabel, setNoteLabel] = useState('')

  const total = (state.phase === 'focus' ? settings.focusMinutes : settings.breakMinutes) * 60000
  const progress = Math.min(1, Math.max(0, 1 - remaining / total))
  const R = 108
  const C = 2 * Math.PI * R
  const isFocus = state.phase === 'focus'
  const running = state.status === 'running'

  const [dayStart, dayEnd] = dayRange(Date.now())
  const todayRecords = records.filter((r) => r.start >= dayStart && r.start < dayEnd)
  const todayFocus = todayRecords.filter((r) => r.source === 'pomodoro').reduce((sum, r) => sum + (r.end - r.start), 0)
  const todayManual = todayRecords.filter((r) => r.source === 'manual').reduce((sum, r) => sum + (r.end - r.start), 0)

  return (
    <div className="view timer-view">
      <div className="timer-head">
        <div>
          <p className="eyebrow">{formatDateLabel(Date.now())}</p>
          <h1>今天，也专注一会儿吧</h1>
        </div>
        <div className="cycle-badge">
          <span className="cycle-num">{state.cycleCount}</span>
          <span>次专注</span>
        </div>
      </div>

      <div className="phase-tabs">
        <button className={isFocus ? 'phase-tab active focus' : 'phase-tab'} onClick={() => switchPhase('focus')}>专注 {settings.focusMinutes} 分钟</button>
        <button className={!isFocus ? 'phase-tab active break' : 'phase-tab'} onClick={() => switchPhase('break')}>休息 {settings.breakMinutes} 分钟</button>
      </div>

      <div className={`dial-wrap ${isFocus ? 'focus' : 'break'}`}>
        <svg className="dial" viewBox="0 0 240 240" aria-hidden="true">
          <circle className="dial-track" cx="120" cy="120" r={R} />
          <circle
            className="dial-progress"
            cx="120" cy="120" r={R}
            strokeDasharray={C}
            strokeDashoffset={C * (1 - progress)}
          />
        </svg>
        <div className="dial-center">
          <span className="dial-label">{isFocus ? '专注中' : '休息中'}</span>
          <span className="dial-time">{formatTimer(remaining)}</span>
          <span className="dial-status">{running ? '进行中' : state.status === 'paused' ? '已暂停' : '准备开始'}</span>
        </div>
      </div>

      <div className="task-input-wrap">
        <label className="field-label" htmlFor="task-label">这段时间在做什么？</label>
        <div className="task-row">
          <input
            id="task-label"
            className="input task-input"
            placeholder="例如：写项目方案、复习英语…"
            value={state.label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <select
            className="input category-select"
            value={state.categoryId}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="分类"
          >
            {settings.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      </div>

      <div className="controls">
        {running ? (
          <button className="btn btn-primary btn-lg" onClick={pause}>暂停</button>
        ) : (
          <button className="btn btn-primary btn-lg" onClick={start}>{state.status === 'paused' ? '继续' : '开始'}</button>
        )}
        <button className="btn btn-ghost" onClick={reset}>重置</button>
        <button className="btn btn-ghost" onClick={skip}>跳过</button>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <span className="stat-value">{formatDuration(todayFocus)}</span>
          <span className="stat-name">番茄钟专注</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{formatDuration(todayManual)}</span>
          <span className="stat-name">补录时间</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{formatDuration(todayFocus + todayManual)}</span>
          <span className="stat-name">今日总计</span>
        </div>
      </div>

      {timer.justCompleted && (
        <div className="modal-backdrop" onClick={timer.dismissCompleted}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            {timer.justCompleted.phase === 'focus' ? (
              <>
                <div className="modal-icon">✓</div>
                <h2>完成一轮专注！</h2>
                <p className="modal-sub">这段时间的记录已经生成，给它补个说明吧。</p>
                <label className="field-label" htmlFor="done-label">做了什么</label>
                <input
                  id="done-label"
                  className="input"
                  autoFocus
                  value={noteLabel || timer.justCompleted.label}
                  onChange={(e) => setNoteLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      void timer.updateCompletedLabel(
                        timer.justCompleted!.id,
                        noteLabel || timer.justCompleted!.label,
                        state.categoryId,
                      )
                      setNoteLabel('')
                    }
                  }}
                />
                <label className="field-label" htmlFor="done-cat">分类</label>
                <select id="done-cat" className="input" defaultValue={state.categoryId}>
                  {settings.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <div className="modal-actions">
                  <button className="btn btn-ghost" onClick={timer.dismissCompleted}>保持原样</button>
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      const sel = document.getElementById('done-cat') as HTMLSelectElement | null
                      void timer.updateCompletedLabel(
                        timer.justCompleted!.id,
                        noteLabel || timer.justCompleted!.label,
                        sel?.value ?? state.categoryId,
                      )
                      setNoteLabel('')
                    }}
                  >保存</button>
                </div>
              </>
            ) : (
              <>
                <div className="modal-icon rest">☕</div>
                <h2>休息结束</h2>
                <p className="modal-sub">准备好就开始下一轮专注吧。</p>
                <div className="modal-actions center">
                  <button className="btn btn-primary" onClick={timer.dismissCompleted}>知道啦</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
