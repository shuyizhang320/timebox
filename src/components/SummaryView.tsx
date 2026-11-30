import { useMemo, useState } from 'react'
import { db } from '../db'
import type { DaySummary, Note, Settings, Task, TimeRecord } from '../types'
import type { CompanionMeta } from '../useCompanion'
import { buildStats, composeText, generateSummary, polishSummary } from '../summary'
import { dateKey, formatDateLabel, formatDuration, fromDateStr } from '../utils'

interface Props {
  summaries: DaySummary[]
  records: TimeRecord[]
  tasks: Task[]
  notes: Note[]
  settings: Settings
  companionMeta: CompanionMeta
}

export function SummaryView({ summaries, records, tasks, notes, settings, companionMeta }: Props) {
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState('')
  const [expanded, setExpanded] = useState<number | null>(null)

  const today = dateKey(Date.now())
  const todayStats = useMemo(
    () => buildStats(today, records, tasks, notes, settings),
    [today, records, tasks, notes, settings],
  )
  const sorted = useMemo(
    () => [...summaries].sort((a, b) => b.date.localeCompare(a.date)),
    [summaries],
  )
  const todaySummary = sorted.find((s) => s.date === today)

  // 本地预览文案（未生成时展示"此刻的版本"）
  const previewText = useMemo(() => composeText(today, todayStats), [today, todayStats])

  const makeToday = async () => {
    setBusy(true)
    try {
      await generateSummary(today)
      setHint('今天的总结已生成')
    } finally { setBusy(false) }
  }

  const regen = async (date: string) => {
    setBusy(true)
    try {
      await generateSummary(date)
      setHint(`${date} 的总结已重新生成`)
    } finally { setBusy(false) }
  }

  const polish = async (s: DaySummary) => {
    if (!s.id) return
    if (!companionMeta.apiKey.trim()) {
      setHint('还没有配置 API Key，先在对话窗口 ⚙ 里填一下')
      return
    }
    setBusy(true)
    try {
      const text = await polishSummary(s, {
        apiKey: companionMeta.apiKey,
        baseUrl: companionMeta.baseUrl,
        model: companionMeta.model,
        persona: companionMeta.persona,
      })
      await db.summaries.put({ ...s, text, byModel: true })
      setHint('Load 重新说了一遍')
    } catch (e) {
      setHint(`润色失败：${e instanceof Error ? e.message : '未知错误'}`)
    } finally { setBusy(false) }
  }

  const remove = async (s: DaySummary) => {
    if (s.id && window.confirm(`删除 ${s.date} 的总结？`)) await db.summaries.delete(s.id)
  }

  const renderStats = (s: DaySummary['stats']) => (
    <div className="summary-stats">
      <div className="summary-stat"><strong>{formatDuration(s.totalMs)}</strong><span>总时长</span></div>
      <div className="summary-stat"><strong>{s.cycles}</strong><span>番茄钟</span></div>
      <div className="summary-stat"><strong>{s.tasksDone}/{s.tasksTotal}</strong><span>计划完成</span></div>
      <div className="summary-stat"><strong>{s.notesCount}</strong><span>随记</span></div>
    </div>
  )

  return (
    <div className="view summary-view">
      <div className="plan-head">
        <div>
          <p className="eyebrow">每日总结</p>
          <h1>今天，也好好过完了</h1>
        </div>
        <button className="btn btn-primary" onClick={() => void makeToday()} disabled={busy}>
          {todaySummary ? '重新生成今日' : '生成今日总结'}
        </button>
      </div>

      <div className="summary-today-card">
        <div className="summary-today-head">
          <span className="summary-today-label">今日此刻 · {formatDateLabel(Date.now())}</span>
          <span className="summary-today-status">{todaySummary ? '已生成' : '自动生成将于 ' + settings.summaryTime + ' 运行'}</span>
        </div>
        {renderStats(todayStats)}
        <div className="summary-preview">
          <div className="summary-quote-mark">“</div>
          <div className="summary-text">{previewText}</div>
        </div>
        <p className="summary-tip">
          页面关闭时无法运行定时任务；第二天打开应用会自动为前一天补生成。
        </p>
      </div>

      {hint && <div className="summary-hint">{hint}</div>}

      <h2 className="summary-section-title">过往的日子</h2>
      <div className="summary-list">
        {sorted.length === 0 && (
          <div className="empty-hint">还没有总结。到点后会自动生成，也可以点右上角立即生成今天。</div>
        )}
        {sorted.map((s) => {
          const isOpen = expanded === s.id
          const d = new Date(fromDateStr(s.date))
          return (
            <div key={s.id} className={`summary-card ${isOpen ? 'open' : ''}`}>
              <button className="summary-card-head" onClick={() => setExpanded(isOpen ? null : s.id!)}>
                <span className="summary-date">{d.getMonth() + 1}月{d.getDate()}日 <small>周{['日','一','二','三','四','五','六'][d.getDay()]}</small></span>
                <span className="summary-brief">
                  {formatDuration(s.stats.totalMs)} · 完成 {s.stats.tasksDone}/{s.stats.tasksTotal} 项
                </span>
                <span className="summary-chevron">{isOpen ? '▲' : '▼'}</span>
              </button>
              {isOpen && (
                <div className="summary-card-body">
                  {renderStats(s.stats)}
                  {s.stats.categories.length > 0 && (
                    <div className="summary-cats">
                      {s.stats.categories.map((c) => (
                        <span key={c.id} className="summary-cat">
                          <i style={{ background: c.color }} />{c.name} {formatDuration(c.ms)}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="summary-text">{s.text}</div>
                  <div className="summary-card-actions">
                    <span className="summary-gen-at">
                      {s.byModel ? 'Load 亲口说的 · ' : '本地生成 · '}
                      {new Date(s.generatedAt).toLocaleString()}
                    </span>
                    <button className="btn btn-ghost btn-sm" onClick={() => void regen(s.date)} disabled={busy}>重新生成</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => void polish(s)} disabled={busy}>让 Load 亲口说</button>
                    <button className="btn btn-ghost btn-sm danger" onClick={() => void remove(s)}>删除</button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
