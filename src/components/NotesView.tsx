import { useMemo, useState } from 'react'
import { db } from '../db'
import type { Note } from '../types'
import { formatDateLabel } from '../utils'
import { VoiceInputButton } from './VoiceInputButton'

interface Props {
  notes: Note[]
}

function timeLabel(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${formatDateLabel(ts)} ${hh}:${mm}`
}

/** 速记 / 编辑弹窗，可供全局浮动按钮复用 */
export function NoteEditor({ note, onClose }: { note: Note | null; onClose: () => void }) {
  const [content, setContent] = useState(note?.content ?? '')
  const [tagText, setTagText] = useState((note?.tags ?? []).join('、'))

  const save = async () => {
    const text = content.trim()
    if (!text) return
    const tags = tagText.split(/[、,，\s]+/).map((t) => t.trim()).filter(Boolean)
    const now = Date.now()
    if (note?.id) await db.notes.put({ ...note, content: text, tags, updatedAt: now })
    else await db.notes.add({ content: text, tags, createdAt: now, updatedAt: now })
    onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal note-editor" onClick={(e) => e.stopPropagation()}>
        <h2>{note?.id ? '编辑随记' : '随手记一笔'}</h2>
        <textarea
          className="input textarea note-editor-text"
          autoFocus
          rows={7}
          value={content}
          placeholder="想到什么就写下来……"
          onChange={(e) => setContent(e.target.value)}
        />
        <div className="voice-row">
          <VoiceInputButton value={content} onChange={setContent} />
          <span className="voice-tip">点击开始说话，再点一次结束；识别结果会追加到文字后面。</span>
        </div>
        <label className="field-label">标签（用顿号或逗号分隔）</label>
        <input
          className="input"
          value={tagText}
          placeholder="例如：灵感、待查、心情"
          onChange={(e) => setTagText(e.target.value)}
        />
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={() => void save()}>保存</button>
        </div>
      </div>
    </div>
  )
}

export function NotesView({ notes }: Props) {
  const [query, setQuery] = useState('')
  const [activeTag, setActiveTag] = useState('all')
  const [editing, setEditing] = useState<Note | null | undefined>(undefined)

  const allTags = useMemo(() => {
    const s = new Set<string>()
    notes.forEach((n) => n.tags.forEach((t) => s.add(t)))
    return [...s].sort()
  }, [notes])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return notes
      .filter((n) => activeTag === 'all' || n.tags.includes(activeTag))
      .filter((n) => !q || n.content.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase().includes(q)))
      .sort((a, b) => b.createdAt - a.createdAt)
  }, [notes, query, activeTag])

  const remove = async (n: Note) => {
    if (n.id && window.confirm('删除这条随记？')) await db.notes.delete(n.id)
  }

  return (
    <div className="view notes-view">
      <div className="plan-head">
        <div>
          <p className="eyebrow">随记</p>
          <h1>一闪而过的，也留下来</h1>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing(null)}>+ 记一笔</button>
      </div>

      <div className="note-toolbar">
        <input
          className="input note-search"
          value={query}
          placeholder="搜索内容或标签"
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="filter-row note-tags">
          <button className={activeTag === 'all' ? 'chip active' : 'chip'} onClick={() => setActiveTag('all')}>全部</button>
          {allTags.map((t) => (
            <button key={t} className={activeTag === t ? 'chip active' : 'chip'} onClick={() => setActiveTag(t)}>#{t}</button>
          ))}
        </div>
      </div>

      <div className="note-list">
        {filtered.length === 0 && (
          <div className="empty-hint">还没有随记。想到什么就随手记下来吧。</div>
        )}
        {filtered.map((n) => (
          <div key={n.id} className="note-card">
            <div className="note-content">{n.content}</div>
            <div className="note-foot">
              <span className="note-time">{timeLabel(n.createdAt)}</span>
              <div className="note-tags-inline">
                {n.tags.map((t) => <span key={t} className="note-tag">#{t}</span>)}
              </div>
              <div className="note-actions">
                <button className="task-mini" title="编辑" onClick={() => setEditing(n)}>✎</button>
                <button className="task-mini danger" title="删除" onClick={() => void remove(n)}>×</button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {editing !== undefined && <NoteEditor note={editing} onClose={() => setEditing(undefined)} />}
    </div>
  )
}
