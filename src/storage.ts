import { db, exportAll, importAll } from './db'

export const DATA_FILENAME = 'timebox数据.json'
const LEGACY_DATA_FILENAME = '专注伙伴数据.json'
const HANDLE_KEY = 'dataFolderHandle'

export function isFileSystemSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

export async function hasFolder(): Promise<boolean> {
  const m = await db.meta.get(HANDLE_KEY)
  return Boolean(m?.value)
}

/** 弹出系统文件夹选择器，让用户挑一个文件夹（比如 F 盘的文件夹） */
export async function pickFolder(): Promise<{ name: string; granted: boolean }> {
  const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'focus-companion' })
  const permission = await handle.requestPermission({ mode: 'readwrite' })
  await db.meta.put({ key: HANDLE_KEY, value: handle })
  return { name: handle.name, granted: permission === 'granted' }
}

async function getHandle(): Promise<FileSystemDirectoryHandle | null> {
  const m = await db.meta.get(HANDLE_KEY)
  if (!m?.value) return null
  return m.value as FileSystemDirectoryHandle
}

/** 检查之前授权的文件夹是否仍可写（浏览器重启后可能需要重新授权） */
export async function checkFolderPermission(): Promise<{ name: string; status: PermissionState } | null> {
  const handle = await getHandle()
  if (!handle) return null
  try {
    const status = await handle.queryPermission({ mode: 'readwrite' })
    return { name: handle.name, status }
  } catch {
    return { name: handle.name, status: 'denied' }
  }
}

export async function requestFolderPermission(): Promise<PermissionState> {
  const handle = await getHandle()
  if (!handle) return 'denied'
  return handle.requestPermission({ mode: 'readwrite' })
}

/** 当前有没有写入权限；interactive 为 true 且没有权限时，会当场弹出授权确认（必须在用户的点击操作里调用） */
async function ensureWritable(handle: FileSystemDirectoryHandle, interactive: boolean): Promise<boolean> {
  const options = { mode: 'readwrite' as const }
  if ((await handle.queryPermission(options)) === 'granted') return true
  if (!interactive) return false
  return (await handle.requestPermission(options)) === 'granted'
}

/** 把当前全部数据写入授权文件夹中的 JSON 文件。interactive 为 true 时，授权失效会当场请求授权 */
export async function syncToFolder(options: { interactive?: boolean } = {}): Promise<{ ok: boolean; message: string }> {
  const handle = await getHandle()
  if (!handle) return { ok: false, message: '还没有设置保存位置' }
  try {
    if (!(await ensureWritable(handle, Boolean(options.interactive)))) return { ok: false, message: '没有获得文件夹的写入授权，数据仍保存在浏览器里' }
    const file = await handle.getFileHandle(DATA_FILENAME, { create: true })
    const writable = await file.createWritable()
    await writable.write(await exportAll())
    await writable.close()
    return { ok: true, message: `已同步到「${handle.name}」/${DATA_FILENAME}` }
  } catch {
    return { ok: false, message: '写入失败，请重新授权文件夹' }
  }
}

/** 从授权文件夹的 JSON 文件恢复数据。interactive 为 true 时，授权失效会当场请求授权 */
export async function restoreFromFolder(options: { interactive?: boolean } = {}): Promise<{ ok: boolean; message: string }> {
  const handle = await getHandle()
  if (!handle) return { ok: false, message: '还没有设置保存位置' }
  try {
    if (!(await ensureWritable(handle, Boolean(options.interactive)))) return { ok: false, message: '没有获得文件夹的读取授权' }
    let text: string | null = null
    for (const name of [DATA_FILENAME, LEGACY_DATA_FILENAME]) {
      try {
        const file = await handle.getFileHandle(name)
        text = await (await file.getFile()).text()
        break
      } catch {
        // 继续尝试旧文件名
      }
    }
    if (text === null) throw new Error('没有找到备份文件')
    const result = await importAll(text)
    return { ok: true, message: `已恢复 ${result.records} 条记录、${result.tasks} 项计划、${result.notes} 条随记、${result.chatHistory} 天聊天记录` }
  } catch {
    return { ok: false, message: '读取失败：文件夹里还没有备份文件' }
  }
}

export async function clearFolder(): Promise<void> {
  await db.meta.delete(HANDLE_KEY)
}

/** 上次自动备份的时间戳 */
export const AUTO_BACKUP_KEY = 'autoBackupAt'

/** 本地日期 yyyy-MM-dd */
function localDate(d: Date): string {
  const m = `${d.getMonth() + 1}`.padStart(2, '0')
  const day = `${d.getDate()}`.padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** 下载一份备份文件，文件名带当天日期 */
export function downloadBackup(json: string, now = new Date()): string {
  const name = `timebox备份 ${localDate(now)}.json`
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  // 过一会儿再释放，避免下载还没开始链接就失效
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return name
}

/**
 * 每天第一次打开网站时，自动下载一份备份到手机的下载目录。
 * 还没有任何数据时不下载。返回下载的文件名；当天已经备份过或没有数据时返回 null。
 */
export async function autoBackup(now = new Date()): Promise<string | null> {
  const last = await db.meta.get(AUTO_BACKUP_KEY)
  if (typeof last?.value === 'number' && localDate(new Date(last.value)) === localDate(now)) return null
  const [records, tasks, notes, summaries, chatHistory, memories] = await Promise.all([
    db.records.count(), db.tasks.count(), db.notes.count(),
    db.summaries.count(), db.chatHistory.count(), db.memories.count(),
  ])
  if (!(records || tasks || notes || summaries || chatHistory || memories)) return null
  await db.meta.put({ key: AUTO_BACKUP_KEY, value: now.getTime() })
  return downloadBackup(await exportAll(), now)
}
