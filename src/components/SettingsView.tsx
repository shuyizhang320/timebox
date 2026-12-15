import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, exportAll, importAll, saveSettings } from '../db'
import type { Settings } from '../types'
import { DEFAULT_SETTINGS } from '../types'
import {
  AUTO_BACKUP_KEY,
  checkFolderPermission,
  clearFolder,
  DATA_FILENAME,
  downloadBackup,
  isFileSystemSupported,
  pickFolder,
  requestFolderPermission,
  restoreFromFolder,
  syncToFolder,
} from '../storage'
import { getTtsApiKey, playSample, saveTtsApiKey } from '../tts'

interface Props {
  settings: Settings
  onSettingsChange: (s: Settings) => void
  onFolderChange: () => void
}

export function SettingsView({ settings, onSettingsChange, onFolderChange }: Props) {
  const [msg, setMsg] = useState('')
  const [msgKind, setMsgKind] = useState<'ok' | 'fail'>('ok')
  const [saving, setSaving] = useState(false)
  const flashTimer = useRef<number | null>(null)
  const [catName, setCatName] = useState('')
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [folderInfo, setFolderInfo] = useState<{ name: string; status: PermissionState } | null>(null)
  const lastAutoBackup = useLiveQuery(() => db.meta.get(AUTO_BACKUP_KEY), [], undefined)
  const [ttsKey, setTtsKey] = useState('')
  const [ttsMsg, setTtsMsg] = useState<{ ok: boolean; message: string } | null>(null)
  const [ttsBusy, setTtsBusy] = useState(false)
  useEffect(() => { void getTtsApiKey().then(setTtsKey) }, [])

  const saveTts = async () => {
    await saveTtsApiKey(ttsKey)
    flash(ttsKey.trim() ? '阿里云 API Key 已保存' : '已清空阿里云 API Key')
  }

  const testTts = async () => {
    if (!ttsKey.trim()) { setTtsMsg({ ok: false, message: '请先填写阿里云 API Key' }); return }
    setTtsBusy(true); setTtsMsg(null)
    const r = await playSample(ttsKey.trim())
    setTtsMsg(r)
    setTtsBusy(false)
  }

  const refreshFolder = () => { void checkFolderPermission().then(setFolderInfo) }
  useEffect(() => { refreshFolder() }, [])

  const update = (p: Partial<Settings>) => {
    const next = { ...settings, ...p }
    onSettingsChange(next)
    void saveSettings(next)
  }

  const flash = (text: string, kind: 'ok' | 'fail' = 'ok') => {
    setMsg(text)
    setMsgKind(kind)
    if (flashTimer.current) window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setMsg(''), 3500)
  }

  const doExport = async () => {
    const data = await exportAll()
    downloadBackup(data)
    flash('备份文件已下载')
  }

  const doImport = async (file: File) => {
    try {
      const result = await importAll(await file.text())
      flash(`导入成功：${result.records} 条时间记录、${result.tasks} 项计划、${result.notes} 条随记、${result.chatHistory} 天聊天记录`)
      window.location.reload()
    } catch {
      flash('导入失败：文件格式不对', 'fail')
    }
  }

  const doPickFolder = async () => {
    try {
      const r = await pickFolder()
      refreshFolder()
      onFolderChange()
      if (r.granted) {
        const s = await syncToFolder()
        flash(`保存位置已设为「${r.name}」，${s.message}`)
      } else {
        flash(`已选择「${r.name}」，但没有获得写入权限`, 'fail')
      }
    } catch {
      // 用户取消选择，静默
    }
  }

  const doRequest = async () => {
    const status = await requestFolderPermission()
    refreshFolder()
    onFolderChange()
    flash(status === 'granted' ? '已重新授权，可以继续自动保存' : '仍未获得授权', status === 'granted' ? 'ok' : 'fail')
  }

  const doSync = async () => {
    setSaving(true)
    try {
      const r = await syncToFolder({ interactive: true })
      flash(r.message, r.ok ? 'ok' : 'fail')
      if (r.ok) refreshFolder()
    } finally {
      setSaving(false)
    }
  }

  const doRestore = async () => {
    setSaving(true)
    try {
      const r = await restoreFromFolder({ interactive: true })
      flash(r.ok ? `${r.message}，即将刷新` : r.message, r.ok ? 'ok' : 'fail')
      if (r.ok) window.setTimeout(() => window.location.reload(), 800)
    } finally {
      setSaving(false)
    }
  }

  const doClear = async () => {
    await clearFolder()
    setFolderInfo(null)
    onFolderChange()
    flash('已清除保存位置设置')
  }

  const supported = isFileSystemSupported()

  return (
    <div className="view settings-view">
      <div className="records-head">
        <div>
          <p className="eyebrow">设置</p>
          <h1>按你的节奏来</h1>
        </div>
      </div>

      <section className="settings-card">
        <h2>数据保存位置</h2>
        {!supported ? (
          <p className="settings-hint">当前浏览器不支持直接写入指定文件夹（手机浏览器和多数的第三方浏览器不支持）。请用下面的「导出全部数据」下载备份文件，再手动移到你想存的位置。</p>
        ) : folderInfo ? (
          <>
            <div className="folder-box">
              <div className="folder-line">
                <span className="folder-icon">📁</span>
                <div>
                  <div className="folder-name">{folderInfo.name}</div>
                  <div className="folder-file">备份文件：{DATA_FILENAME}</div>
                </div>
              </div>
              <div className={folderInfo.status === 'granted' ? 'perm granted' : 'perm denied'}>
                {folderInfo.status === 'granted' ? '✓ 自动保存已开启' : '! 需要重新授权才能保存'}
              </div>
            </div>
            <p className="settings-hint">每次记录变动后会自动把全部数据写入这个文件夹。浏览器重启或切换页面后授权可能失效，这时点「立即保存」会当场请你确认授权；也可以点「重新授权」。</p>
            <div className="backup-actions">
              {folderInfo.status !== 'granted' && <button className="btn btn-primary" onClick={() => void doRequest()}>重新授权</button>}
              <button className="btn btn-ghost" disabled={saving} onClick={() => void doSync()}>{saving ? '处理中…' : '立即保存'}</button>
              <button className="btn btn-ghost" disabled={saving} onClick={() => void doRestore()}>从文件恢复</button>
              <button className="btn btn-ghost" onClick={() => void doPickFolder()}>更换文件夹</button>
              <button className="btn btn-ghost btn-sm danger" onClick={() => void doClear()}>清除设置</button>
            </div>
          </>
        ) : (
          <>
            <p className="settings-hint">把数据自动保存到你选的文件夹，比如 F 盘新建的文件夹。选好后数据变动会自动写进去，不用再手动导出。</p>
            <button className="btn btn-primary" onClick={() => void doPickFolder()}>设置保存位置</button>
          </>
        )}
      </section>

      <section className="settings-card">
        <h2>番茄钟时长</h2>
        <p className="settings-hint">这里是默认时长。想这一次换成 25 分钟、下一次再换回 20 分钟，直接在番茄钟页面改「本轮时长」即可。</p>
        <div className="form-row">
          <div>
            <label className="field-label" htmlFor="focus-min">专注（分钟）</label>
            <input id="focus-min" type="number" min="1" max="180" className="input" value={settings.focusMinutes}
              onChange={(e) => update({ focusMinutes: Math.max(1, Number(e.target.value) || 20) })} />
          </div>
          <div>
            <label className="field-label" htmlFor="break-min">休息（分钟）</label>
            <input id="break-min" type="number" min="1" max="60" className="input" value={settings.breakMinutes}
              onChange={(e) => update({ breakMinutes: Math.max(1, Number(e.target.value) || 5) })} />
          </div>
        </div>
        <label className="toggle-row">
          <span>专注结束后自动开始休息</span>
          <input type="checkbox" checked={settings.autoStartBreak} onChange={(e) => update({ autoStartBreak: e.target.checked })} />
        </label>
        <label className="toggle-row">
          <span>休息结束后自动开始专注</span>
          <input type="checkbox" checked={settings.autoStartFocus} onChange={(e) => update({ autoStartFocus: e.target.checked })} />
        </label>
        <label className="toggle-row">
          <span>结束时播放提示音</span>
          <input type="checkbox" checked={settings.soundEnabled} onChange={(e) => update({ soundEnabled: e.target.checked })} />
        </label>
      </section>

      <section className="settings-card">
        <h2>每日总结</h2>
        <p className="settings-hint">每天到点后自动生成当天总结；若当时页面没开着，下次打开会自动补上。</p>
        <label className="toggle-row">
          <span>自动生成每日总结</span>
          <input type="checkbox" checked={settings.autoSummary} onChange={(e) => update({ autoSummary: e.target.checked })} />
        </label>
        <div className="form-row">
          <div>
            <label className="field-label" htmlFor="summary-time">生成时间</label>
            <input id="summary-time" type="time" className="input" value={settings.summaryTime}
              onChange={(e) => update({ summaryTime: e.target.value || '23:55' })} />
          </div>
        </div>
      </section>

      <section className="settings-card">
        <h2>分类</h2>
        <div className="cat-list">
          {settings.categories.map((c) => (
            <div className="cat-item" key={c.id}>
              <span className="cat-color" style={{ background: c.color }} />
              <span>{c.name}</span>
              {settings.categories.length > 1 && (
                <button className="btn btn-ghost btn-sm danger" onClick={() => update({ categories: settings.categories.filter((x) => x.id !== c.id) })}>删除</button>
              )}
            </div>
          ))}
        </div>
        <div className="cat-add">
          <input className="input" value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="新分类名称" />
          <button className="btn btn-ghost" onClick={() => {
            const name = catName.trim()
            if (!name) return
            const palette = ['#6d5efc', '#22a06b', '#e08b3b', '#e05c7e', '#3b82f6', '#a855f7']
            update({ categories: [...settings.categories, { id: `cat-${Date.now()}`, name, color: palette[settings.categories.length % palette.length] }] })
            setCatName('')
          }}>添加</button>
        </div>
      </section>

      <section className="settings-card">
        <h2>自动备份</h2>
        <p className="settings-hint">每天第一次打开网站时，会自动把一份备份文件（文件名带日期）存到手机的下载目录。还没有任何记录时不会下载。</p>
        <p className="settings-hint">
          {typeof lastAutoBackup?.value === 'number'
            ? `上次自动备份：${new Date(lastAutoBackup.value).toLocaleString('zh-CN', { hour12: false })}`
            : '还没有自动备份过'}
        </p>
      </section>

      <section className="settings-card">
        <h2>语音朗读</h2>
        <p className="settings-hint">填写阿里云百炼的 API Key，就能在聊天面板和 Load 的房间里点「朗读」听 Load 说话。朗读用的是你复刻的固定音色，只读台词，不读括号里的动作。Key 只保存在这台设备的浏览器里。</p>
        <div className="backup-actions">
          <input className="input tts-key" type="password" value={ttsKey} onChange={(e) => setTtsKey(e.target.value)} placeholder="阿里云 API Key" autoComplete="off" />
          <button className="btn btn-ghost" disabled={ttsBusy} onClick={() => void testTts()}>{ttsBusy ? '试听中…' : '试听'}</button>
          <button className="btn btn-primary" onClick={() => void saveTts()}>保存</button>
        </div>
        {ttsMsg && <p className={`config-test ${ttsMsg.ok ? 'ok' : 'fail'}`}>{ttsMsg.message}</p>}
      </section>

      <section className="settings-card">
        <h2>手动备份</h2>
        <p className="settings-hint">也可以下载一个完整的 JSON 备份文件，存到网盘或移动硬盘。手机浏览器用户请用这个方式。</p>
        <div className="backup-actions">
          <button className="btn btn-primary" onClick={() => void doExport()}>导出全部数据</button>
          <input
            ref={(el) => { fileRef.current = el }}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void doImport(f); e.target.value = '' }}
          />
          <button className="btn btn-ghost" onClick={() => fileRef.current?.click()}>导入备份</button>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => { update(DEFAULT_SETTINGS); flash('已恢复默认设置') }}>恢复默认设置</button>
      </section>
      {msg && <div className={`settings-toast ${msgKind}`} role="status">{msg}</div>}
    </div>
  )
}
