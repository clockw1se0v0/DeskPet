import { formatLocalDate, formatLocalTime, getWeekdayZh } from '@shared/date'
import type { AppSettings } from '@shared/types'
import type { JournalService } from '../services/journal-service'
import type { PromptsService } from '../services/prompts-service'
import type { TodosService } from '../services/todos-service'

export function stripAssetUrlsForAi(text: string): string {
  return text.replace(/!\[([^\]]*)\]\(pet-asset:\/\/[^)]+\)/g, (_, alt: string) =>
    alt ? `[图片: ${alt}]` : '[图片]'
  )
}

export function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? `{{${key}}}`)
}

export function buildRuntimeContext(
  settings: AppSettings,
  journalService: JournalService,
  todosService: TodosService
): { vars: Record<string, string>; summaryText: string } {
  const now = new Date()
  const today = formatLocalDate(now)
  const time = formatLocalTime(now)
  const weekday = getWeekdayZh(now)

  const todayTodos = todosService.list('today', { excludePrivate: true }).filter((t) => !t.parent_id)
  const upcomingCount = todosService.list('upcoming', { excludePrivate: true }).filter((t) => !t.parent_id).length
  const inboxCount = todosService.list('inbox', { excludePrivate: true }).filter((t) => !t.parent_id).length
  const overdueCount = todayTodos.filter((t) => t.due_date && t.due_date < today).length

  const types = journalService.listTypes(false)
  const todayEntries = journalService.listEntriesByDate(today, { excludePrivate: true })
  const writtenTypeNames = [
    ...new Set(
      todayEntries
        .map((e) => types.find((t) => t.id === e.type_id)?.name)
        .filter((n): n is string => Boolean(n))
    )
  ]

  const vars: Record<string, string> = {
    date: today,
    weekday,
    time,
    user_name: settings.user_name || '你',
    pet_name: settings.pet_name || 'Mochi'
  }

  const summaryText = [
    `当前时间：${today} ${weekday} ${time}`,
    `今日待办：${todayTodos.length} 条（其中逾期 ${overdueCount} 条），未来待办 ${upcomingCount} 条，收件箱 ${inboxCount} 条`,
    `今日已写记录分类：${writtenTypeNames.length > 0 ? writtenTypeNames.join('、') : '暂无'}`
  ].join('\n')

  return { vars, summaryText }
}

export function assembleSystemPrompt(options: {
  scene: string
  customSceneContent?: string
  settings: AppSettings
  promptsService: PromptsService
  journalService: JournalService
  todosService: TodosService
  extraVars?: Record<string, string>
  browserContext?: string
  petCustomActions?: string[]
  memoryProfile?: string
}): string {
  const { vars, summaryText } = buildRuntimeContext(
    options.settings,
    options.journalService,
    options.todosService
  )
  const allVars = { ...vars, ...(options.extraVars ?? {}) }

  const persona =
    options.promptsService.getById(options.settings.active_persona_id) ??
    options.promptsService.list().find((p) => p.kind === 'persona')
  const scenePrompt = options.promptsService.getByScene(options.scene)

  const personaText = persona
    ? renderTemplate(persona.content, allVars)
    : `你是用户的桌面小助手 ${allVars.pet_name}。`
  const sceneText = renderTemplate(
    options.customSceneContent ?? scenePrompt?.content ?? '',
    allVars
  )

  const capabilityGuide =
    options.scene === 'free_chat'
      ? '# 工具操作说明\n1. 你可以直接调用工具帮用户查询或新增「待办」「定时任务」「每日记录」「随手记」（新增会立即生效）；涉及修改或删除时，先查出对应 ID 再调用 update_*/delete_* 工具，系统会向用户展示二次确认卡片，确认后才会执行。\n2. 仅当用户明确要求「记住…」或表达了长期稳定的个人偏好/重要项目时，可调用 save_memory 更新用户的核心档案；一次性琐事或临时待办不要写入核心档案。\n3. 如果用户连接了 Chrome/Edge 浏览器插件，你还可以调用 browser_* 工具帮用户查看标签页、读取网页内容、打开网页、点击按钮、填写输入框、滚动页面，以及创建/管理网页变化或关键词监控任务（操作页面元素前先调用 browser_get_page 获取最新元素编号）。'
      : ''

  const runtimeParts = [summaryText]
  if (options.memoryProfile?.trim()) {
    runtimeParts.push(`关于用户的核心档案：\n${options.memoryProfile.trim()}`)
  }
  if (options.browserContext) runtimeParts.push(options.browserContext)
  if (options.scene === 'free_chat' && options.petCustomActions && options.petCustomActions.length > 0) {
    runtimeParts.push(
      `桌宠当前皮肤支持的自定义表演动作：[${options.petCustomActions.join('、')}]。如果本轮回复情绪或话题很契合某个动作，可在回复最末尾附带 [[action:动作名]] 触发桌宠当场表演（不契合就不带）。`
    )
  }

  return [
    `# 角色人设\n${personaText}`,
    sceneText ? `# 当前任务要求\n${sceneText}` : '',
    capabilityGuide,
    `# 运行时上下文\n${runtimeParts.join('\n')}`
  ]
    .filter(Boolean)
    .join('\n\n')
}
