import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getSettings } from './db'
import type { Settings, TaskStatus } from './types'
import { DEFAULT_SETTINGS } from './types'
import { useTimer } from './useTimer'
import { useCompanion } from './useCompanion'
import { TimerView } from './components/TimerView'
import { RecordsView } from './components/RecordsView'
import { PlanView } from './components/PlanView'
import { NotesView, NoteEditor } from './components/NotesView'
import { SummaryView } from './components/SummaryView'
import { SettingsView } from './components/SettingsView'
import { CompanionWidget } from './components/Companion'
import { RoomView } from './components/RoomView'
import { autoBackup, hasFolder, syncToFolder } from './storage'
import { catchUpSummaries } from './summary'

type Tab = 'timer' | 'records' | 'plan' | 'notes' | 'summary' | 'room' | 'settings'

export default function App() {
  const [tab, setTab] = useState<Tab>(() => {
    const h = window.location.hash.replace('#', '')
    return (['timer', 'records', 'plan', 'notes', 'summary', 'room', 'settings'].includes(h) ? h : 'timer') as Tab
  })
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [ready, setReady] = useState(false)
  const [folderVersion, setFolderVersion] = useState(0)
  const [syncStatus, setSyncStatus] = useState('')
  const [quickNoteOpen, setQuickNoteOpen] = useState(false)
  const firstSync = useRef(true)

  useEffect(() => {
    const target = tab === 'timer' ? '' : `#${tab}`
    if (window.location.hash !== target) window.history.replaceState(null, '', target || window.location.pathname)
  }, [tab])

  const records = useLiveQuery(() => db.records.orderBy('start').toArray(), [], [])
  const tasks = useLiveQuery(() => db.tasks.toArray(), [], [])
  const notes = useLiveQuery(() => db.notes.toArray(), [], [])
  const summaries = useLiveQuery(() => db.summaries.toArray(), [], [])
  const timer = useTimer(settings)
  const companion = useCompanion()

  const prevPhase = useRef(timer.state.phase)
  const prevStatus = useRef(timer.state.status)

  useEffect(() => {
    void getSettings().then((s) => { setSettings(s); setReady(true) })
    void hasFolder().then((h) => { if (h) void syncToFolder() })
  }, [])

  // 每天第一次打开时自动下载备份；从后台回到前台时也检查一次
  useEffect(() => {
    if (!ready) return
    void autoBackup().catch(() => {})
    const onVisible = () => { if (document.visibilityState === 'visible') void autoBackup().catch(() => {}) }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [ready])

  // 番茄钟状态变化 → 角色反应
  useEffect(() => {
    const { phase, status } = timer.state
    if (status === 'running' && prevStatus.current !== 'running') {
      companion.react(phase === 'focus' ? 'focusStart' : 'breakStart')
    }
    if (prevPhase.current !== phase && status !== 'running') {
      companion.react(phase === 'focus' ? 'breakEnd' : 'focusComplete')
    }
    prevPhase.current = phase
    prevStatus.current = status
  }, [timer.state.phase, timer.state.status])

  /** 勾选任务 → Load 鼓励 */
  const cheerTask = (status: TaskStatus) => {
    companion.react(status === 'done' ? 'taskDone' : 'taskPartial')
  }

  // 每日总结自动调度：到点生成 + 跨天补生成 + 页面重新可见时补生成
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const runSummaryCheck = useRef(() => {
    const s = settingsRef.current
    if (!s.autoSummary) return
    void catchUpSummaries(s)
  })
  useEffect(() => {
    if (!ready || !settings.autoSummary) return
    runSummaryCheck.current()
    const id = window.setInterval(() => runSummaryCheck.current(), 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') runSummaryCheck.current() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [ready, settings.autoSummary])

  // 数据变化后自动同步到用户指定的文件夹（防抖 1 秒）
  useEffect(() => {
    if (!ready || firstSync.current) { firstSync.current = false; return }
    void hasFolder().then((has) => {
      if (!has) return
      const id = window.setTimeout(() => {
        void syncToFolder().then((r) => {
          if (r.ok) setSyncStatus(`已自动保存 ${new Date().toLocaleTimeString()}`)
          else setSyncStatus(r.message)
        })
      }, 1000)
      return () => window.clearTimeout(id)
    })
  }, [records, tasks, notes, summaries, settings, ready, folderVersion])

  const context = timer.state.status === 'running'
    ? (timer.state.phase === 'focus' ? `正在专注：${timer.state.label || '一次任务'}` : '正在休息')
    : '今天，还没有开始'

  if (!ready) return <div className="loading">正在打开…</div>

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <img src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" className="brand-avatar" />
          <span>timebox</span>
        </div>
        <nav className="nav">
          <button className={tab === 'timer' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('timer')}>
            <span className="nav-icon">◎</span>番茄钟
          </button>
          <button className={tab === 'records' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('records')}>
            <span className="nav-icon">▤</span>时间记录
          </button>
          <button className={tab === 'plan' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('plan')}>
            <span className="nav-icon">▦</span>计划日历
          </button>
          <button className={tab === 'notes' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('notes')}>
            <span className="nav-icon">✎</span>随记
          </button>
          <button className={tab === 'summary' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('summary')}>
            <span className="nav-icon">◷</span>每日总结
          </button>
          <button className={tab === 'room' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('room')}>
            <span className="nav-icon">◆</span>Load 的房间
          </button>
          <button className={tab === 'settings' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('settings')}>
            <span className="nav-icon">⚙</span>设置
          </button>
        </nav>
        <div className="sidebar-foot">Load 在这里陪你<br />数据记得定期备份</div>
      </aside>

      <main className="main">
        {tab === 'timer' && <TimerView timer={timer} settings={settings} records={records} />}
        {tab === 'records' && <RecordsView records={records} settings={settings} />}
        {tab === 'plan' && <PlanView tasks={tasks} onCheer={cheerTask} />}
        {tab === 'notes' && <NotesView notes={notes} />}
        {tab === 'summary' && (
          <SummaryView
            summaries={summaries}
            records={records}
            tasks={tasks}
            notes={notes}
            settings={settings}
            companionMeta={companion.meta}
          />
        )}
        {tab === 'settings' && (
          <SettingsView
            settings={settings}
            onSettingsChange={setSettings}
            onFolderChange={() => setFolderVersion((v) => v + 1)}
          />
        )}
        {syncStatus && tab !== 'settings' && tab !== 'room' && <div className="sync-toast">{syncStatus}</div>}
      </main>

      <nav className="bottom-nav">
        <button className={tab === 'timer' ? 'bottom-item active' : 'bottom-item'} onClick={() => setTab('timer')}><span>◎</span>番茄钟</button>
        <button className={tab === 'records' ? 'bottom-item active' : 'bottom-item'} onClick={() => setTab('records')}><span>▤</span>记录</button>
        <button className={tab === 'plan' ? 'bottom-item active' : 'bottom-item'} onClick={() => setTab('plan')}><span>▦</span>计划</button>
        <button className={tab === 'notes' ? 'bottom-item active' : 'bottom-item'} onClick={() => setTab('notes')}><span>✎</span>随记</button>
        <button className={tab === 'summary' ? 'bottom-item active' : 'bottom-item'} onClick={() => setTab('summary')}><span>◷</span>总结</button>
        <button className={tab === 'room' ? 'bottom-item active' : 'bottom-item'} onClick={() => setTab('room')}><span>◆</span>房间</button>
        <button className={tab === 'settings' ? 'bottom-item active' : 'bottom-item'} onClick={() => setTab('settings')}><span>⚙</span>设置</button>
      </nav>

      {tab !== 'room' && (
        <>
          <button className="quick-note-fab" title="随手记一笔" onClick={() => setQuickNoteOpen(true)}>✎</button>
          <CompanionWidget companion={companion} context={context} onEnterRoom={() => setTab('room')} />
        </>
      )}
      {tab === 'room' && <RoomView companion={companion} onExit={() => setTab('timer')} />}
      {quickNoteOpen && <NoteEditor note={null} onClose={() => setQuickNoteOpen(false)} />}
    </div>
  )
}
