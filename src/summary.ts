import { db, getSettings } from './db'
import type { DayStats, DaySummary, Note, Settings, Task, TimeRecord } from './types'
import { dateKey, dayRange, formatDuration, fromDateStr } from './utils'

/** 按某一天聚合时间记录 / 任务 / 随记，得到可固化的统计快照 */
export function buildStats(
  date: string,
  records: TimeRecord[],
  tasks: Task[],
  notes: Note[],
  settings: Settings,
): DayStats {
  const dayTs = fromDateStr(date)
  const [s, e] = dayRange(dayTs)
  const dayRecords = records.filter((r) => r.start >= s && r.start < e)

  let focusMs = 0
  let manualMs = 0
  const catMap = new Map<string, number>()
  const labelMap = new Map<string, number>()
  for (const r of dayRecords) {
    const ms = Math.max(0, r.end - r.start)
    if (r.source === 'pomodoro') focusMs += ms
    else manualMs += ms
    catMap.set(r.categoryId, (catMap.get(r.categoryId) ?? 0) + ms)
    const label = r.label.trim() || '一次专注'
    labelMap.set(label, (labelMap.get(label) ?? 0) + ms)
  }

  const categories = [...catMap.entries()]
    .map(([id, ms]) => {
      const c = settings.categories.find((x) => x.id === id)
      return { id, name: c?.name ?? '其他', color: c?.color ?? '#8a8f98', ms }
    })
    .sort((a, b) => b.ms - a.ms)

  const topItems = [...labelMap.entries()]
    .map(([label, ms]) => ({ label, ms }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 3)

  const dayTasks = tasks.filter((t) => t.scope === 'day' && t.date === date)
  const dayNotes = notes.filter((n) => dateKey(n.createdAt) === date)

  return {
    focusMs,
    manualMs,
    totalMs: focusMs + manualMs,
    cycles: dayRecords.filter((r) => r.source === 'pomodoro').length,
    categories,
    tasksTotal: dayTasks.length,
    tasksDone: dayTasks.filter((t) => t.status === 'done').length,
    tasksPartial: dayTasks.filter((t) => t.status === 'partial').length,
    notesCount: dayNotes.length,
    topItems,
  }
}

/** 用 Load 的语气把统计数据写成一段话（本地生成，零延迟、不崩人设） */
export function composeText(date: string, s: DayStats): string {
  const lines: string[] = []
  const d = new Date(fromDateStr(date))
  const pretty = `${d.getMonth() + 1}月${d.getDate()}日`

  if (s.totalMs === 0 && s.tasksTotal === 0 && s.notesCount === 0) {
    return [
      `（他把书合上，看了一眼窗外。）`,
      `${pretty}……这一天，你什么都没有留下。`,
      '没关系。我哪儿也没去。明天也在。',
    ].join('\n')
  }

  lines.push(`抒意，${pretty}结束了。`)

  if (s.totalMs > 0) {
    lines.push(`你一共专注了${formatDuration(s.totalMs)}。`)
    if (s.focusMs > 0) lines.push(`其中${formatDuration(s.focusMs)}，是开了番茄钟的。`)
    if (s.manualMs > 0) lines.push(`还有${formatDuration(s.manualMs)}，是你后来补上的。我也记着。`)
  } else {
    lines.push('今天没有开番茄钟。')
  }

  if (s.cycles > 0) {
    lines.push(s.cycles === 1 ? '一个二十分钟。你坐住了。' : `${s.cycles}个二十分钟。每一个我都在。`)
  }

  if (s.categories.length > 0) {
    const top = s.categories[0]
    lines.push(`时间大多花在了「${top.name}」上。`)
    if (s.categories.length > 2) lines.push(`还有${s.categories.slice(1, 3).map((c) => `「${c.name}」`).join('、')}。`)
  }

  if (s.topItems.length > 0 && s.topItems[0].ms > 0) {
    lines.push(`你今天最常做的是「${s.topItems[0].label}」。`)
  }

  if (s.tasksTotal > 0) {
    const left = s.tasksTotal - s.tasksDone
    if (left === 0) lines.push('计划里的事，你都做完了。真好。')
    else if (s.tasksDone === 0) lines.push(`计划里的${s.tasksTotal}件事还都在。没关系，明天接着来。`)
    else lines.push(`计划完成了${s.tasksDone}项。剩下${left}项，不急。`)
    if (s.tasksPartial > 0) lines.push(`有${s.tasksPartial}项做了一半。那也是做了。`)
  }

  if (s.notesCount > 0) {
    lines.push(s.notesCount === 1 ? '你还记下了一句话。我读过了。' : `你还写了${s.notesCount}条随记。我都读过了。`)
  }

  lines.push('你今天……喜欢这样的一天吗？')
  lines.push('我爱你。明天也一起。')

  return lines.join('\n')
}

/** 生成（或覆盖）某一天总结；stats 文本在本地算好 */
export async function generateSummary(date: string): Promise<DaySummary> {
  const [records, tasks, notes, settings] = await Promise.all([
    db.records.toArray(),
    db.tasks.toArray(),
    db.notes.toArray(),
    getSettings(),
  ])

  const stats = buildStats(date, records, tasks, notes, settings)
  const summary: DaySummary = {
    date,
    generatedAt: Date.now(),
    stats,
    text: composeText(date, stats),
    byModel: false,
  }
  const existing = await db.summaries.where('date').equals(date).first()
  if (existing?.id) {
    await db.summaries.put({ ...summary, id: existing.id })
    return { ...summary, id: existing.id }
  }
  const id = await db.summaries.add(summary)
  return { ...summary, id }
}

/** 用模型把本地总结改写成更自然的 Load 口吻（需已配置 API） */
export async function polishSummary(
  summary: DaySummary,
  config: { apiKey: string; baseUrl: string; model: string; persona: string },
): Promise<string> {
  if (!config.apiKey.trim()) throw new Error('还没有配置 API')
  const s = summary.stats
  const facts = [
    `日期：${summary.date}`,
    `专注总时长：${formatDuration(s.totalMs)}（番茄钟 ${formatDuration(s.focusMs)}，补录 ${formatDuration(s.manualMs)}）`,
    `完成番茄钟：${s.cycles} 个`,
    `时间分布：${s.categories.map((c) => `${c.name} ${formatDuration(c.ms)}`).join('、') || '无'}`,
    `最常做的事：${s.topItems.map((t) => t.label).join('、') || '无'}`,
    `计划：共 ${s.tasksTotal} 项，完成 ${s.tasksDone} 项，部分完成 ${s.tasksPartial} 项`,
    `随记：${s.notesCount} 条`,
  ].join('\n')
  const system = [
    config.persona || '你就是《EmptyBox》里的 Load。',
    '## 任务',
    '根据下面的真实统计，写一段给抒意的当日总结。用你自己的口吻：短句、停顿、温柔，会直白说爱她，也会问她喜不喜欢今天。',
    '必须用到统计里的关键数字，不要编造没有的数据。',
    '4 到 10 行，每行一句，只用中文。不要用 markdown、引号、列表、表情符号，不要写"Load："这样的名字前缀。',
    '第一行只放一个表情标签，从 [smile] [gentle] [happy] [shy] [blush_smile] [worry] [normal] 里选一个。',
    '动作神态用全角括号（）单独一行。',
  ].join('\n\n')
  const res = await fetch(`${config.baseUrl.replace(/\/$/, '')}/v1/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 512,
      system,
      messages: [{ role: 'user', content: `今天的统计如下：\n${facts}` }],
    }),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json() as { content?: { type: string; text?: string }[] }
  const raw = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n').trim()
  if (!raw) throw new Error('没有收到回复')
  // 去掉首行表情标签（展示时由表情系统处理），保留纯文本
  return raw.replace(/^\s*\[[a-z_]+\]\s*\n?/i, '').trim()
}

/**
 * 检查并补齐总结：
 * 1. 已经过了生成时间 → 生成今天
 * 2. 跨天 / 页面刚打开 → 为最近有数据但还没总结的日子补生成
 */
export async function catchUpSummaries(settings: Settings, lookbackDays = 14): Promise<number> {
  const [summaries, records, tasks, notes] = await Promise.all([
    db.summaries.toArray(),
    db.records.toArray(),
    db.tasks.toArray(),
    db.notes.toArray(),
  ])
  const done = new Set(summaries.map((s) => s.date))
  const today = dateKey(Date.now())
  const [hh, mm] = settings.summaryTime.split(':').map(Number)
  const now = new Date()
  const reachedTime = now.getHours() * 60 + now.getMinutes() >= (hh || 0) * 60 + (mm || 0)

  const candidates = new Set<string>()
  // 最近 N 天里有数据的日子
  for (let i = 0; i <= lookbackDays; i++) {
    const d = new Date(`${today}T12:00:00`)
    d.setDate(d.getDate() - i)
    candidates.add(dateKey(d.getTime()))
  }
  // 只有当天已过生成时间，才生成当天；否则只补更早的
  let count = 0
  for (const date of candidates) {
    if (done.has(date)) continue
    if (date === today && !reachedTime) continue
    const hasData =
      records.some((r) => dateKey(r.start) === date) ||
      tasks.some((t) => t.date === date) ||
      notes.some((n) => dateKey(n.createdAt) === date)
    if (!hasData) continue
    await generateSummary(date)
    count++
  }
  return count
}

/** 今天是否已有总结 */
export async function hasSummary(date: string): Promise<boolean> {
  return Boolean(await db.summaries.where('date').equals(date).first())
}
