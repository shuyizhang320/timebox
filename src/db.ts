import Dexie, { type EntityTable } from 'dexie'
import type { ChatMessage } from './character'
import type { DaySummary, Note, Settings, Task, TimeRecord, TimerState } from './types'
import { DEFAULT_SETTINGS, DEFAULT_TIMER } from './types'

export interface MetaRecord {
  key: string
  value: unknown
}

/** 按“Load 的一天”（凌晨 4 点分界）归档的聊天记录 */
export interface ChatHistoryRecord {
  /** yyyy-MM-dd */
  date: string
  messages: ChatMessage[]
}

/** Load 长期记住的、关于她的事；跨天、跨对话一直带在提示词里 */
export interface MemoryRecord {
  id: string
  text: string
  createdAt: number
  /** yyyy-MM-dd，记下的那天 */
  date: string
}

class FocusDB extends Dexie {
  records!: EntityTable<TimeRecord, 'id'>
  settings!: EntityTable<Settings, 'key'>
  timer!: EntityTable<TimerState, 'key'>
  meta!: EntityTable<MetaRecord, 'key'>
  tasks!: EntityTable<Task, 'id'>
  notes!: EntityTable<Note, 'id'>
  summaries!: EntityTable<DaySummary, 'id'>
  chatHistory!: EntityTable<ChatHistoryRecord, 'date'>
  memories!: EntityTable<MemoryRecord, 'id'>

  constructor() {
    super('focus-companion')
    this.version(1).stores({
      records: '++id, start, end, source, categoryId, createdAt',
      settings: 'key',
      timer: 'key',
    })
    this.version(2).stores({
      meta: 'key',
    })
    this.version(3).stores({
      tasks: '++id, date, scope, status, createdAt',
      notes: '++id, createdAt',
    })
    this.version(4).stores({
      summaries: '++id, date, generatedAt',
    })
    this.version(5).stores({
      chatHistory: 'date',
    })
    this.version(6).stores({
      memories: 'id, createdAt',
    })
  }
}

export const db = new FocusDB()

export async function getSettings(): Promise<Settings> {
  const s = await db.settings.get('settings')
  if (s) return { ...DEFAULT_SETTINGS, ...s, categories: s.categories ?? DEFAULT_SETTINGS.categories }
  await db.settings.put(DEFAULT_SETTINGS)
  return DEFAULT_SETTINGS
}

export async function saveSettings(s: Settings): Promise<void> {
  await db.settings.put(s)
}

export async function getTimer(): Promise<TimerState> {
  const t = await db.timer.get('timer')
  return t ?? DEFAULT_TIMER
}

export async function saveTimer(t: TimerState): Promise<void> {
  await db.timer.put(t)
}

/** 导出全部数据为 JSON */
export async function exportAll(): Promise<string> {
  const [records, settings, timer, tasks, notes, summaries, chatHistory, memories] = await Promise.all([
    db.records.toArray(),
    getSettings(),
    getTimer(),
    db.tasks.toArray(),
    db.notes.toArray(),
    db.summaries.toArray(),
    db.chatHistory.toArray(),
    db.memories.toArray(),
  ])
  return JSON.stringify({
    version: 5,
    exportedAt: new Date().toISOString(),
    records, settings, timer, tasks, notes, summaries, chatHistory, memories,
  }, null, 2)
}

/** 从 JSON 导入（合并，按 id 去重） */
export async function importAll(json: string): Promise<{
  records: number; tasks: number; notes: number; summaries: number; chatHistory: number; memories: number
}> {
  const data = JSON.parse(json) as {
    records?: TimeRecord[]; settings?: Settings; tasks?: Task[]; notes?: Note[]
    summaries?: DaySummary[]; chatHistory?: ChatHistoryRecord[]; memories?: MemoryRecord[]
  }
  if (!Array.isArray(data.records) && !Array.isArray(data.tasks) &&
      !Array.isArray(data.notes) && !Array.isArray(data.summaries) &&
      !Array.isArray(data.chatHistory) && !Array.isArray(data.memories)) {
    throw new Error('文件中没有找到可导入的数据')
  }
  if (Array.isArray(data.records)) await db.records.bulkPut(data.records)
  if (Array.isArray(data.tasks)) await db.tasks.bulkPut(data.tasks)
  if (Array.isArray(data.notes)) await db.notes.bulkPut(data.notes)
  if (Array.isArray(data.summaries)) await db.summaries.bulkPut(data.summaries)
  if (Array.isArray(data.chatHistory)) await db.chatHistory.bulkPut(data.chatHistory)
  if (Array.isArray(data.memories)) await db.memories.bulkPut(data.memories)
  if (data.settings) {
    await saveSettings({ ...DEFAULT_SETTINGS, ...data.settings })
  }
  return {
    records: data.records?.length ?? 0,
    tasks: data.tasks?.length ?? 0,
    notes: data.notes?.length ?? 0,
    summaries: data.summaries?.length ?? 0,
    chatHistory: data.chatHistory?.length ?? 0,
    memories: data.memories?.length ?? 0,
  }
}
