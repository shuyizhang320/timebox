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

/** 把当前全部数据写入授权文件夹中的 JSON 文件 */
export async function syncToFolder(): Promise<{ ok: boolean; message: string }> {
  const handle = await getHandle()
  if (!handle) return { ok: false, message: '还没有设置保存位置' }
  try {
    const permission = await handle.queryPermission({ mode: 'readwrite' })
    if (permission !== 'granted') return { ok: false, message: '需要重新授权文件夹' }
    const file = await handle.getFileHandle(DATA_FILENAME, { create: true })
    const writable = await file.createWritable()
    await writable.write(await exportAll())
    await writable.close()
    return { ok: true, message: `已同步到「${handle.name}」/${DATA_FILENAME}` }
  } catch {
    return { ok: false, message: '写入失败，请重新授权文件夹' }
  }
}

/** 从授权文件夹的 JSON 文件恢复数据 */
export async function restoreFromFolder(): Promise<{ ok: boolean; message: string }> {
  const handle = await getHandle()
  if (!handle) return { ok: false, message: '还没有设置保存位置' }
  try {
    const permission = await handle.queryPermission({ mode: 'readwrite' })
    if (permission !== 'granted') return { ok: false, message: '需要重新授权文件夹' }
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
