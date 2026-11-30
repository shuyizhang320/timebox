import { useMemo, useState } from 'react'
import { db } from '../db'
import type { PlanScope, Task, TaskStatus } from '../types'
import {
  addDays, addMonths, dateKey, firstOfMonth,
  formatDateLabel, fromDateStr, mondayOf, weekdayCN,
} from '../utils'

interface Props {
  tasks: Task[]
  /** 勾选任务时通知角色作出反应 */
  onCheer: (status: TaskStatus, title: string) => void
}

type View = 'day' | 'week' | 'month'

const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: '待办', done: '已完成', partial: '部分完成', dropped: '已放弃',
}
const SCOPE_LABEL: Record<PlanScope, string> = { day: '日计划', week: '周计划', month: '月计划' }

function todayStr() { return dateKey(Date.now()) }

function blankTask(anchor: string, scope: PlanScope): Task {
  let date = anchor
  if (scope === 'week') date = mondayOf(anchor)
  if (scope === 'month') date = firstOfMonth(anchor)
  return {
    title: '', date, scope, status: 'todo', progress: 0, note: '',
    createdAt: Date.now(), updatedAt: Date.now(),
  }
}

/** 未完成的排前面，完成的沉底 */
function sortTasks(list: Task[]): Task[] {
  const rank: Record<TaskStatus, number> = { todo: 0, partial: 1, dropped: 2, done: 3 }
  return [...list].sort((a, b) => rank[a.status] - rank[b.status] || b.updatedAt - a.updatedAt)
}

export function PlanView({ tasks, onCheer }: Props) {
  const [view, setView] = useState<View>(() => {
    const v = new URLSearchParams(window.location.search).get('view')
    return v === 'week' || v === 'month' ? v : 'day'
  })
  const [anchor, setAnchor] = useState(todayStr())
  const [editing, setEditing] = useState<Task | null>(null)
  const [showEditor, setShowEditor] = useState(false)

  const shift = (delta: number) => {
    if (view === 'day') setAnchor(addDays(anchor, delta))
    else if (view === 'week') setAnchor(addDays(anchor, delta * 7))
    else setAnchor(addMonths(anchor, delta))
  }

  const periodLabel = useMemo(() => {
    if (view === 'day') return formatDateLabel(fromDateStr(anchor))
    if (view === 'week') {
      const mon = mondayOf(anchor)
      return `${formatDateLabel(fromDateStr(mon))} — ${formatDateLabel(fromDateStr(addDays(mon, 6)))}`
    }
    const y = anchor.slice(0, 4), m = Number(anchor.slice(5, 7))
    return `${y} 年 ${m} 月`
  }, [anchor, view])

  const scopeForView: PlanScope = view === 'week' ? 'week' : view === 'month' ? 'month' : 'day'

  // ── 日视图数据 ────────────────────────────────
  const dayTasks = useMemo(
    () => sortTasks(tasks.filter((t) => t.scope === 'day' && t.date === anchor)),
    [tasks, anchor],
  )
  const dayGoals = useMemo(() => {
    const mon = mondayOf(anchor)
    return tasks.filter((t) => (
      (t.scope === 'week' && mondayOf(t.date) === mon) ||
      (t.scope === 'month' && t.date.slice(0, 7) === anchor.slice(0, 7))
    ))
  }, [tasks, anchor])

  // ── 周视图数据 ────────────────────────────────
  const weekDays = useMemo(() => {
    const mon = mondayOf(anchor)
    return Array.from({ length: 7 }, (_, i) => addDays(mon, i))
  }, [anchor])
  const weekTasks = useMemo(
    () => tasks.filter((t) => t.scope === 'day' && weekDays.includes(t.date)),
    [tasks, weekDays],
  )
  const weekGoals = useMemo(
    () => sortTasks(tasks.filter((t) => t.scope === 'week' && mondayOf(t.date) === mondayOf(anchor))),
    [tasks, anchor],
  )

  // ── 月视图数据 ────────────────────────────────
  const monthCells = useMemo(() => {
    const start = mondayOf(firstOfMonth(anchor))
    return Array.from({ length: 42 }, (_, i) => addDays(start, i))
  }, [anchor])
  const monthGoals = useMemo(
    () => sortTasks(tasks.filter((t) => t.scope === 'month' && t.date.slice(0, 7) === anchor.slice(0, 7))),
    [tasks, anchor],
  )
  const monthTasks = useMemo(
    () => tasks.filter((t) => t.scope === 'day' && t.date.slice(0, 7) === anchor.slice(0, 7)),
    [tasks, anchor],
  )

  const openNew = () => { setEditing(blankTask(anchor, scopeForView)); setShowEditor(true) }
  const openEdit = (t: Task) => { setEditing({ ...t }); setShowEditor(true) }

  const changeStatus = async (task: Task, status: TaskStatus) => {
    if (task.status === status) return
    const progress = status === 'done' ? 100 : status === 'todo' ? 0 : task.progress
    await db.tasks.put({ ...task, status, progress, updatedAt: Date.now() })
    if (status === 'done' || status === 'partial') onCheer(status, task.title)
  }

  const toggleCheck = (task: Task) => {
    void changeStatus(task, task.status === 'done' ? 'todo' : 'done')
  }

  const saveTask = async () => {
    if (!editing) return
    const title = editing.title.trim()
    if (!title) return
    const { id, ...rest } = editing
    const data = { ...rest, title, updatedAt: Date.now() }
    if (id) await db.tasks.put({ ...data, id })
    else await db.tasks.add(data)
    setShowEditor(false)
    setEditing(null)
  }

  const deleteTask = async (task: Task) => {
    if (task.id && window.confirm(`删除「${task.title}」？`)) await db.tasks.delete(task.id)
    setShowEditor(false)
    setEditing(null)
  }

  const renderTaskRow = (t: Task) => (
    <div key={t.id} className={`task-item ${t.status}`}>
      <button
        className="task-check"
        title={t.status === 'done' ? '标记为待办' : '标记为完成'}
        onClick={() => toggleCheck(t)}
      >{t.status === 'done' ? '✓' : t.status === 'partial' ? '◐' : ''}</button>
      <div className="task-main">
        <div className="task-title">{t.title}</div>
        {t.progress > 0 && t.progress < 100 && (
          <div className="task-progress">
            <div className="task-progress-bar" style={{ width: `${t.progress}%` }} />
          </div>
        )}
        {t.note && <div className="task-note">{t.note}</div>}
      </div>
      <span className={`task-status s-${t.status}`}>{STATUS_LABEL[t.status]}</span>
      <div className="task-actions">
        {t.status !== 'partial' && t.status !== 'done' && (
          <button className="task-mini" title="部分完成" onClick={() => void changeStatus(t, 'partial')}>◐</button>
        )}
        <button className="task-mini" title="编辑" onClick={() => openEdit(t)}>✎</button>
        <button className="task-mini danger" title="删除" onClick={() => void deleteTask(t)}>×</button>
      </div>
    </div>
  )

  const renderGoalBar = (goals: Task[], label: string) => goals.length === 0 ? null : (
    <div className="goal-bar">
      <span className="goal-label">{label}</span>
      {goals.map((g) => (
        <button key={g.id} className={`goal-chip ${g.status}`} onClick={() => openEdit(g)}>
          <span>{g.status === 'done' ? '✓ ' : g.status === 'partial' ? '◐ ' : ''}{g.title}</span>
        </button>
      ))}
    </div>
  )

  const dayDone = dayTasks.filter((t) => t.status === 'done').length

  return (
    <div className="view plan-view">
      <div className="plan-head">
        <div>
          <p className="eyebrow">计划日历</p>
          <h1>想做的事，一件件来</h1>
        </div>
        <button className="btn btn-primary" onClick={openNew}>+ 新建{SCOPE_LABEL[scopeForView]}</button>
      </div>

      <div className="view-switch">
        {(['day', 'week', 'month'] as View[]).map((v) => (
          <button key={v} className={view === v ? 'view-switch-item active' : 'view-switch-item'} onClick={() => setView(v)}>
            {v === 'day' ? '日计划' : v === 'week' ? '周计划' : '月计划'}
          </button>
        ))}
      </div>

      <div className="day-nav">
        <button className="btn btn-ghost btn-sm" onClick={() => shift(-1)}>←</button>
        <span className="day-title">{periodLabel}</span>
        <button className="btn btn-ghost btn-sm" onClick={() => shift(1)}>→</button>
        <button className="btn btn-ghost btn-sm" onClick={() => setAnchor(todayStr())}>今天</button>
      </div>

      {/* ── 日视图 ── */}
      {view === 'day' && (
        <>
          {renderGoalBar(dayGoals, '阶段目标')}
          <div className="plan-summary">
            <span>今日 {dayTasks.length} 项 · 完成 {dayDone} 项</span>
            {dayTasks.length > 0 && (
              <span className="plan-rate">完成率 {Math.round(dayDone / dayTasks.length * 100)}%</span>
            )}
          </div>
          <div className="task-list">
            {dayTasks.length === 0 && <div className="empty-hint">这一天还没有安排。点右上角加一件事吧。</div>}
            {dayTasks.map(renderTaskRow)}
          </div>
          <div className="plan-add-inline">
            <button className="btn btn-ghost" onClick={openNew}>+ 添加一项今日待办</button>
          </div>
        </>
      )}

      {/* ── 周视图 ── */}
      {view === 'week' && (
        <>
          {renderGoalBar(weekGoals, '本周目标')}
          <div className="plan-summary">
            <span>本周 {weekTasks.length} 项 · 完成 {weekTasks.filter((t) => t.status === 'done').length} 项</span>
          </div>
          <div className="week-grid">
            {weekDays.map((d) => {
              const list = sortTasks(tasks.filter((t) => t.scope === 'day' && t.date === d))
              const isToday = d === todayStr()
              return (
                <div key={d} className={`week-col ${isToday ? 'today' : ''}`}>
                  <button className="week-col-head" onClick={() => { setAnchor(d); setView('day') }}>
                    <span>周{weekdayCN(d)}</span>
                    <strong>{Number(d.slice(8))}</strong>
                  </button>
                  <div className="week-col-body">
                    {list.map((t) => (
                      <button
                        key={t.id}
                        className={`week-task ${t.status}`}
                        title={t.title}
                        onClick={() => setAnchor(d)}
                      >{t.status === 'done' ? '✓ ' : ''}{t.title}</button>
                    ))}
                    <button className="week-add" title="加一项" onClick={() => { setAnchor(d); setEditing(blankTask(d, 'day')); setShowEditor(true) }}>+</button>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {/* ── 月视图 ── */}
      {view === 'month' && (
        <>
          {renderGoalBar(monthGoals, '本月目标')}
          <div className="plan-summary">
            <span>本月 {monthTasks.length} 项 · 完成 {monthTasks.filter((t) => t.status === 'done').length} 项</span>
          </div>
          <div className="month-grid">
            {['一', '二', '三', '四', '五', '六', '日'].map((w) => (
              <div key={w} className="month-weekday">周{w}</div>
            ))}
            {monthCells.map((d) => {
              const inMonth = d.slice(0, 7) === anchor.slice(0, 7)
              const list = tasks.filter((t) => t.scope === 'day' && t.date === d)
              const done = list.filter((t) => t.status === 'done').length
              return (
                <button
                  key={d}
                  className={`month-cell ${inMonth ? '' : 'other'} ${d === todayStr() ? 'today' : ''}`}
                  onClick={() => { setAnchor(d); setView('day') }}
                >
                  <span className="month-cell-num">{Number(d.slice(8))}</span>
                  <span className="month-dots">
                    {list.slice(0, 4).map((t) => (
                      <i key={t.id} className={`month-dot ${t.status}`} />
                    ))}
                  </span>
                  {list.length > 0 && <span className="month-count">{done}/{list.length}</span>}
                </button>
              )
            })}
          </div>
          <div className="month-legend">
            <span><i className="month-dot todo" /> 待办</span>
            <span><i className="month-dot partial" /> 部分</span>
            <span><i className="month-dot done" /> 完成</span>
          </div>
        </>
      )}

      {/* ── 任务编辑弹窗 ── */}
      {showEditor && editing && (
        <div className="modal-backdrop" onClick={() => setShowEditor(false)}>
          <div className="modal task-editor" onClick={(e) => e.stopPropagation()}>
            <h2>{editing.id ? '编辑计划' : '新建计划'}</h2>
            <label className="field-label">要做什么</label>
            <input
              className="input"
              autoFocus
              value={editing.title}
              placeholder="写下一件想做的事"
              onChange={(e) => setEditing({ ...editing, title: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') void saveTask() }}
            />
            <div className="editor-row">
              <div>
                <label className="field-label">归属</label>
                <select
                  className="input"
                  value={editing.scope}
                  onChange={(e) => {
                    const scope = e.target.value as PlanScope
                    const d = scope === 'week' ? mondayOf(anchor) : scope === 'month' ? firstOfMonth(anchor) : anchor
                    setEditing({ ...editing, scope, date: d })
                  }}
                >
                  <option value="day">日计划</option>
                  <option value="week">周计划</option>
                  <option value="month">月计划</option>
                </select>
              </div>
              <div>
                <label className="field-label">日期</label>
                <input
                  type="date"
                  className="input"
                  value={editing.date}
                  onChange={(e) => setEditing({ ...editing, date: e.target.value })}
                />
              </div>
            </div>
            <div className="editor-row">
              <div>
                <label className="field-label">完成情况</label>
                <select
                  className="input"
                  value={editing.status}
                  onChange={(e) => {
                    const status = e.target.value as TaskStatus
                    const progress = status === 'done' ? 100 : status === 'todo' ? 0 : editing.progress
                    setEditing({ ...editing, status, progress })
                  }}
                >
                  <option value="todo">待办</option>
                  <option value="partial">部分完成</option>
                  <option value="done">已完成</option>
                  <option value="dropped">已放弃</option>
                </select>
              </div>
              <div>
                <label className="field-label">完成度 {editing.progress}%</label>
                <input
                  type="range" min="0" max="100" className="editor-range"
                  value={editing.progress}
                  onChange={(e) => setEditing({ ...editing, progress: Number(e.target.value) })}
                />
              </div>
            </div>
            <label className="field-label">想法 / 心得</label>
            <textarea
              className="input textarea"
              rows={3}
              value={editing.note}
              placeholder="做这件事的时候，想到了什么？"
              onChange={(e) => setEditing({ ...editing, note: e.target.value })}
            />
            <div className="modal-actions">
              {editing.id && <button className="btn btn-danger" onClick={() => void deleteTask(editing)}>删除</button>}
              <button className="btn" onClick={() => setShowEditor(false)}>取消</button>
              <button className="btn btn-primary" onClick={() => void saveTask()}>保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
