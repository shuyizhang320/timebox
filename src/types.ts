export type Phase = 'focus' | 'break'
export type TimerStatus = 'idle' | 'running' | 'paused'
export type RecordSource = 'pomodoro' | 'manual'

/** 任务归属的计划尺度：日 / 周 / 月 */
export type PlanScope = 'day' | 'week' | 'month'
/** 完成情况：待办 / 完成 / 部分完成 / 放弃 */
export type TaskStatus = 'todo' | 'done' | 'partial' | 'dropped'

export interface Task {
  id?: number
  title: string
  /** 归属日期 yyyy-MM-dd（周/月计划取该周/月的代表日） */
  date: string
  scope: PlanScope
  status: TaskStatus
  /** 完成度 0-100 */
  progress: number
  /** 想法 / 心得备注 */
  note: string
  createdAt: number
  updatedAt: number
}

export interface Note {
  id?: number
  content: string
  tags: string[]
  createdAt: number
  updatedAt: number
}

/** 某一天的统计数据快照（总结生成时固化，不受后续改动影响） */
export interface DayStats {
  /** 番茄钟专注时长 ms */
  focusMs: number
  /** 手动补录时长 ms */
  manualMs: number
  totalMs: number
  /** 完成的专注轮数 */
  cycles: number
  /** 分类时长分布 */
  categories: { id: string; name: string; color: string; ms: number }[]
  tasksTotal: number
  tasksDone: number
  tasksPartial: number
  notesCount: number
  /** 花时间最多的几件事 */
  topItems: { label: string; ms: number }[]
}

/** 每日总结 */
export interface DaySummary {
  id?: number
  /** yyyy-MM-dd */
  date: string
  generatedAt: number
  stats: DayStats
  /** Load 语气的总结文字 */
  text: string
  /** 是否经过模型润色 */
  byModel: boolean
}

export interface Category {
  id: string
  name: string
  color: string
}

export interface TimeRecord {
  id?: number
  start: number
  end: number
  label: string
  categoryId: string
  source: RecordSource
  note: string
  createdAt: number
}

export interface Settings {
  key: string
  focusMinutes: number
  breakMinutes: number
  autoStartBreak: boolean
  autoStartFocus: boolean
  soundEnabled: boolean
  categories: Category[]
  /** 是否在每天固定时间自动生成当日总结 */
  autoSummary: boolean
  /** 自动生成时间 HH:mm，默认 23:55 */
  summaryTime: string
}

export interface TimerState {
  key: string
  phase: Phase
  status: TimerStatus
  /** 当前阶段结束的绝对时间戳；running 时有效 */
  endAt: number | null
  /** 暂停/空闲时剩余的毫秒数 */
  remainingMs: number
  /** 当前专注任务 */
  label: string
  categoryId: string
  /** 当前运行段开始的时间戳；暂停后继续会重置 */
  startedAt: number | null
  /** 当前阶段累计实际运行毫秒，暂停时间不计入 */
  elapsedMs?: number
  /** 本轮自定义专注分钟数，未设置时走全局设置 */
  focusMinutes?: number
  /** 本轮自定义休息分钟数，未设置时走全局设置 */
  breakMinutes?: number
  /** 今日已完成的专注次数 */
  cycleCount: number
  /** cycleCount 对应的日期 yyyy-MM-dd */
  cycleDate: string
}

export const DEFAULT_SETTINGS: Settings = {
  key: 'settings',
  focusMinutes: 20,
  breakMinutes: 5,
  autoStartBreak: true,
  autoStartFocus: false,
  soundEnabled: true,
  autoSummary: true,
  summaryTime: '23:55',
  categories: [
    { id: 'work', name: '工作', color: '#6d5efc' },
    { id: 'study', name: '学习', color: '#22a06b' },
    { id: 'reading', name: '阅读', color: '#e08b3b' },
    { id: 'life', name: '生活', color: '#e05c7e' },
    { id: 'other', name: '其他', color: '#8a8f98' },
  ],
}

export const DEFAULT_TIMER: TimerState = {
  key: 'timer',
  phase: 'focus',
  status: 'idle',
  endAt: null,
  remainingMs: DEFAULT_SETTINGS.focusMinutes * 60 * 1000,
  label: '',
  categoryId: 'work',
  startedAt: null,
  elapsedMs: 0,
  cycleCount: 0,
  cycleDate: '',
}
