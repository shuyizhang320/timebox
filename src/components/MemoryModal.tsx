import { useState } from 'react'
import type { MemoryRecord } from '../db'

interface Props {
  memories: MemoryRecord[]
  /** 房间是深色场景，浮窗是浅色界面 */
  dark?: boolean
  onClose: () => void
  onDelete: (id: string) => void
  onAdd: (text: string) => void
}

export function MemoryModal({ memories, dark, onClose, onDelete, onAdd }: Props) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const text = draft.trim()
    if (!text) return
    onAdd(text)
    setDraft('')
  }

  return (
    <div className="room-modal-mask" onClick={onClose}>
      <div className={`memory-modal${dark ? ' dark' : ''}`} onClick={(e) => e.stopPropagation()}>
        <h3>Load 记住的事</h3>
        <p>他说“我记下来了”的事会真的留在这里，以后每次聊天都能想起来。</p>
        <div className="memory-list">
          {memories.length === 0 && (
            <div className="memory-empty">还没有记下什么。告诉他一件关于你的事，或直接在下面加一条。</div>
          )}
          {memories.map((m) => (
            <div className="memory-item" key={m.id}>
              <div className="memory-body">
                <span>{m.text}</span>
                <small>{m.date} 记下</small>
              </div>
              <button className="memory-del" title="忘掉这一条" onClick={() => onDelete(m.id)}>忘掉</button>
            </div>
          ))}
        </div>
        <div className="memory-add-row">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }}
            placeholder="例如：她喜欢把咖啡加两块糖"
          />
          <button className="btn btn-primary btn-sm" onClick={add} disabled={!draft.trim()}>记下</button>
        </div>
        <div className="room-modal-row"><button className="room-modal-btn" onClick={onClose}>关闭</button></div>
      </div>
    </div>
  )
}
