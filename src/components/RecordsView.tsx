import { useMemo, useState } from 'react'
import { db } from '../db'
import type { Settings, TimeRecord } from '../types'
import { dateKey, dayRange, formatClock, formatDateLabel, formatDuration, parseLocalDateTime } from '../utils'

interface Props {
  records: TimeRecord[]
  settings: Settings
  initialDate?: string
}

function toDateStr(ts: number) { return dateKey(ts) }
function todayStr() { return toDateStr(Date.now()) }

export function RecordsView({ records, settings, initialDate }: Props) {
  const [dateStr, setDateStr] = useState(initialDate ?? todayStr())
  const [filterCat, setFilterCat] = useState('all')
  const [editing, setEditing] = useState<TimeRecord | null>(null)
  const [showAdd, setShowAdd] = useState(false)

  const dayTs = useMemo(() => new Date(`${dateStr}T12:00:00`).getTime(), [dateStr])
  const dayRecords = useMemo(() => {
    const [s, e] = dayRange(dayTs)
    return records
      .filter((r) => r.start >= s && r.start < e && (filterCat === 'all' || r.categoryId === filterCat))
      .sort((a, b) => a.start - b.start)
  }, [records, dayTs, filterCat])

  const total = dayRecords.reduce((sum, r) => sum + (r.end - r.start), 0)

  const catOf = (id: string) => settings.categories.find((c) => c.id === id) ?? { name: '其他', color: '#8a8f98' }

  const moveDay = (delta: number) => {
    const d = new Date(`${dateStr}T12:00:00`)
    d.setDate(d.getDate() + delta)
    setDateStr(toDateStr(d.getTime()))
  }

  return (
    <div className="view records-view">
      <div className="records-head">
        <div>
          <p className="eyebrow">时间记录</p>
          <h1>时间都花在哪儿了</h1>
        </div>
        <button className="btn btn-primary" onClick={() => { setEditing(null); setShowAdd(true) }}>+ 补录一段时间</button>
      </div>

      <div className="day-nav">
        <button className="btn btn-ghost btn-sm" onClick={() => moveDay(-1)}>←</button>
        <span className="day-title">{formatDateLabel(dayTs)}</span>
        <button className="btn btn-ghost btn-sm" onClick={() => moveDay(1)}>→</button>
        <input type="date" className="input date-input" value={dateStr} onChange={(e) => setDateStr(e.target.value)} />
        <button className="btn btn-ghost btn-sm" onClick={() => setDateStr(todayStr())}>今天</button>
      </div>

      <div className="filter-row">
        <button className={filterCat === 'all' ? 'chip active' : 'chip'} onClick={() => setFilterCat('all')}>全部</button>
        {settings.categories.map((c) => (
          <button key={c.id} className={filterCat === c.id ? 'chip active' : 'chip'} onClick={() => setFilterCat(c.id)}>
            <span className="chip-dot" style={{ background: c.color }} />{c.name}
          </button>
        ))}
        <span className="day-total">共 {formatDuration(total)}</span>
      </div>

      <div className="timeline-card">
        <div className="timeline-title">当日时间轴</div>
        <div className="timeline">
          {Array.from({ length: 24 }, (_, h) => {
            const hourStart = new Date(`${dateStr}T${String(h).padStart(2, '0')}:00:00`).getTime()
            const hourEnd = hourStart + 3600000
            const items = dayRecords.filter((r) => r.start < hourEnd && r.end > hourStart)
            return (
              <div className="timeline-row" key={h}>
                <span className="timeline-hour">{String(h).padStart(2, '0')}:00</span>
                <div className="timeline-track">
                  {items.map((r) => {
                    const left = Math.max(0, (r.start - hourStart) / 3600000) * 100
                    const width = Math.min(100, ((r.end - hourStart) / 3600000) * 100) - left
                    const cat = catOf(r.categoryId)
                    return (
                      <div
                        key={r.id}
                        className={`timeline-block ${r.source}`}
                        style={{ left: `${left}%`, width: `${Math.max(width, 1)}%`, background: cat.color }}
                        title={`${formatClock(r.start)}–${formatClock(r.end)} ${r.label}`}
                        onClick={() => { setEditing(r); setShowAdd(true) }}
                      >
                        <span>{r.label}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div className="record-list">
        {dayRecords.length === 0 && <p className="empty">这一天还没有记录。点「补录一段时间」把时间填回来。</p>}
        {dayRecords.map((r) => {
          const cat = catOf(r.categoryId)
          return (
            <div className="record-item" key={r.id}>
              <span className="record-color" style={{ background: cat.color }} />
              <div className="record-main">
                <div className="record-title">{r.label}</div>
                <div className="record-meta">
                  {formatClock(r.start)} – {formatClock(r.end)} · {formatDuration(r.end - r.start)} · {cat.name}
                  <span className={r.source === 'pomodoro' ? 'tag tag-pomo' : 'tag tag-manual'}>
                    {r.source === 'pomodoro' ? '番茄钟' : '补录'}
                  </span>
                </div>
                {r.note && <div className="record-note">{r.note}</div>}
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => { setEditing(r); setShowAdd(true) }}>编辑</button>
              <button className="btn btn-ghost btn-sm danger" onClick={() => { if (confirm('删除这条记录？')) void db.records.delete(r.id!) }}>删除</button>
            </div>
          )
        })}
      </div>

      {showAdd && (
        <RecordEditor
          record={editing}
          dateStr={dateStr}
          settings={settings}
          onClose={() => { setShowAdd(false); setEditing(null) }}
        />
      )}
    </div>
  )
}

function RecordEditor({ record, dateStr, settings, onClose }: {
  record: TimeRecord | null
  dateStr: string
  settings: Settings
  onClose: () => void
}) {
  const [label, setLabel] = useState(record?.label ?? '')
  const [startTime, setStartTime] = useState(record ? formatClock(record.start) : '09:00')
  const [endTime, setEndTime] = useState(record ? formatClock(record.end) : '10:00')
  const [categoryId, setCategoryId] = useState(record?.categoryId ?? settings.categories[0]?.id ?? 'other')
  const [note, setNote] = useState(record?.note ?? '')
  const [error, setError] = useState('')

  const save = async () => {
    if (!label.trim()) { setError('请填一下这段时间在做什么'); return }
    const start = parseLocalDateTime(dateStr, startTime)
    const end = parseLocalDateTime(dateStr, endTime)
    if (!Number.isFinite(start) || !Number.isFinite(end)) { setError('时间格式不对'); return }
    if (end <= start) { setError('结束时间要晚于开始时间'); return }
    const data = { start, end, label: label.trim(), categoryId, note: note.trim(), source: (record?.source ?? 'manual') as TimeRecord['source'], createdAt: record?.createdAt ?? Date.now() }
    if (record?.id) await db.records.update(record.id, data)
    else await db.records.add(data)
    onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{record ? '编辑记录' : '补录一段时间'}</h2>
        <label className="field-label" htmlFor="rec-label">做了什么</label>
        <input id="rec-label" className="input" autoFocus value={label} onChange={(e) => setLabel(e.target.value)} placeholder="例如：整理房间、通勤、开会…" />
        <div className="form-row">
          <div>
            <label className="field-label" htmlFor="rec-start">开始</label>
            <input id="rec-start" type="time" className="input" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor="rec-end">结束</label>
            <input id="rec-end" type="time" className="input" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </div>
        </div>
        <label className="field-label" htmlFor="rec-cat">分类</label>
        <select id="rec-cat" className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          {settings.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <label className="field-label" htmlFor="rec-note">备注（可选）</label>
        <textarea id="rec-note" className="input textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="有什么想法或心得…" />
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={() => void save()}>保存</button>
        </div>
      </div>
    </div>
  )
}
