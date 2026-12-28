import crypto from 'node:crypto'
import type OpenAI from 'openai'
import { formatLocalDate } from '@shared/date'
import type { DataSourceSummary, PendingConfirmation, UndoAction } from '@shared/types'
import type { AppDatabase } from '../db'
import type { JournalService } from '../services/journal-service'
import type { NotesService } from '../services/notes-service'
import type { TodosService } from '../services/todos-service'
import type { SearchService } from '../services/search-service'
import type { RemindersService } from '../services/reminders-service'
import type { SettingsService } from '../services/settings-service'
import type { MemoriesService } from '../services/memories-service'
import type { FocusService } from '../services/focus-service'
import type { BrowserBridge } from '../browser/browser-bridge'
import { stripAssetUrlsForAi } from './prompts'

const MAX_TOOL_CHARS = 12000
const MAX_TOOL_ITEMS = 30

export type ChatToolDef = OpenAI.Chat.Completions.ChatCompletionTool

export const ALL_AI_TOOLS: ChatToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'get_overview',
      description: '获取今日概况：当前日期、各视图待办数量、今日已写的记录分类',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_entries',
      description: '按日期范围和可选分类读取每日记录（自动排除私密记录）',
      parameters: {
        type: 'object',
        properties: {
          start_date: { type: 'string', description: '起始日期 YYYY-MM-DD' },
          end_date: { type: 'string', description: '结束日期 YYYY-MM-DD' },
          type_name: { type: 'string', description: '可选分类名，如 日常、学习、工作' },
          offset: { type: 'number', description: '分页偏移量，默认 0' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_notes',
      description: '按关键词、标签或日期范围查询随手记（自动排除私密记录）',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string' },
          tag: { type: 'string', description: '不含 # 号的标签名' },
          start_date: { type: 'string', description: 'YYYY-MM-DD' },
          end_date: { type: 'string', description: 'YYYY-MM-DD' },
          offset: { type: 'number' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_todos',
      description: '按状态与截止日期范围列出待办（自动排除私密待办）',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['pending', 'completed'] },
          start_date: { type: 'string', description: 'YYYY-MM-DD' },
          end_date: { type: 'string', description: 'YYYY-MM-DD' },
          offset: { type: 'number' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_all',
      description: '跨每日记录、随手记、待办执行关键词搜索（自动排除私密内容）',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: '搜索关键词' }
        },
        required: ['keyword']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_stats',
      description: '统计指定日期范围内各分类记录天数及待办完成数',
      parameters: {
        type: 'object',
        properties: {
          start_date: { type: 'string', description: 'YYYY-MM-DD' },
          end_date: { type: 'string', description: 'YYYY-MM-DD' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_note',
      description: '新建一条随手记（直接执行，用户可撤销）',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: 'Markdown 内容，可含 #标签' }
        },
        required: ['content']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_todo',
      description: '新建一条待办或子任务（直接执行，用户可撤销）',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          detail: { type: 'string' },
          priority: { type: 'string', enum: ['none', 'low', 'medium', 'high'] },
          due_date: { type: 'string', description: 'YYYY-MM-DD' },
          due_time: { type: 'string', description: 'HH:mm' },
          parent_id: { type: 'string' }
        },
        required: ['title']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_entry',
      description: '新建一篇每日记录（直接执行，用户可撤销）',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD，默认今天' },
          type_name: { type: 'string', description: '分类名称，如 日常、学习、工作' },
          title: { type: 'string' },
          content: { type: 'string' }
        },
        required: ['content']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_todo',
      description: '申请修改一条待办（会向用户弹出确认卡片，确认后才生效）',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'completed'] },
          due_date: { type: 'string' },
          due_time: { type: 'string' }
        },
        required: ['id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_note',
      description: '申请修改一条随手记正文（需用户确认后生效）',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          content: { type: 'string' }
        },
        required: ['id', 'content']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_entry',
      description: '申请修改一篇每日记录正文（需用户确认后生效）',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          content: { type: 'string' }
        },
        required: ['id', 'content']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_reminders',
      description: '列出用户的全部定时任务（每天定时或间隔提醒）',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_reminder',
      description: '直接新建一条定时任务（每天定时或每隔 N 分钟提醒），立即可生效并支持一键撤销',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '定时任务名称，如：喝水提醒、下班复盘' },
          schedule_type: { type: 'string', enum: ['daily', 'interval'], description: 'daily=每天定时，interval=每隔 N 分钟' },
          time_of_day: { type: 'string', description: '每天定时触发时间 HH:mm（schedule_type=daily 时必填）' },
          interval_minutes: { type: 'number', description: '间隔分钟数 5~720（schedule_type=interval 时必填）' },
          mode: { type: 'string', enum: ['static', 'ai'], description: 'static=固定文案，ai=AI 动态生成，默认 static' },
          message_template: { type: 'string', description: '提醒内容文案或 AI 生成要求' }
        },
        required: ['name', 'schedule_type']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_reminder',
      description: '申请修改一条定时任务（需用户确认后生效）',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          enabled: { type: 'boolean' },
          schedule_type: { type: 'string', enum: ['daily', 'interval'] },
          time_of_day: { type: 'string' },
          interval_minutes: { type: 'number' },
          mode: { type: 'string', enum: ['static', 'ai'] },
          message_template: { type: 'string' }
        },
        required: ['id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_todo',
      description: '申请删除一条待办事项（删除操作必须由用户二次确认后才会执行）',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '待办 ID（可先调用 list_todos 查询）' }
        },
        required: ['id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_note',
      description: '申请删除一条随手记（删除操作必须由用户二次确认后才会执行）',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '随手记 ID（可先调用 search_notes 查询）' }
        },
        required: ['id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_entry',
      description: '申请删除一篇每日记录（删除操作必须由用户二次确认后才会执行）',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '记录 ID（可先调用 list_entries 查询）' }
        },
        required: ['id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_reminder',
      description: '申请删除一条定时任务（删除操作必须由用户二次确认后才会执行）',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '定时任务 ID（可先调用 list_reminders 查询）' }
        },
        required: ['id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_list_tabs',
      description: '查看已连接的 Chrome/Edge 浏览器及当前打开的所有标签页（含 tabId、标题、URL）',
      parameters: {
        type: 'object',
        properties: {
          browser: {
            type: 'string',
            enum: ['chrome', 'edge'],
            description: '可选，指定查询 Chrome 或 Edge；不填则默认使用最近活跃的浏览器'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_get_page',
      description:
        '读取浏览器当前标签页（或指定 tab_id）的标题、URL、正文内容及带编号的可交互元素列表（点击或输入前应先调用此工具获取编号）',
      parameters: {
        type: 'object',
        properties: {
          tab_id: { type: 'number', description: '可选标签页 ID，不填则读取当前活跃标签页' },
          browser: { type: 'string', enum: ['chrome', 'edge'], description: '可选，指定 Chrome 或 Edge' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_open_url',
      description: '在用户的 Chrome 或 Edge 浏览器中打开指定网址',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '完整网址，需以 http:// 或 https:// 开头' },
          current_tab: { type: 'boolean', description: '是否在当前标签页打开，默认 false（新开标签页）' },
          browser: { type: 'string', enum: ['chrome', 'edge'], description: '可选，指定 Chrome 或 Edge' }
        },
        required: ['url']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_switch_tab',
      description: '切换到指定的浏览器标签页',
      parameters: {
        type: 'object',
        properties: {
          tab_id: { type: 'number', description: '目标标签页 ID（来自 browser_list_tabs）' },
          browser: { type: 'string', enum: ['chrome', 'edge'] }
        },
        required: ['tab_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_click',
      description: '点击网页上指定编号的可交互元素（编号来自 browser_get_page 返回的 elements）',
      parameters: {
        type: 'object',
        properties: {
          index: { type: 'number', description: '元素编号（从 1 开始）' },
          tab_id: { type: 'number', description: '可选标签页 ID，默认当前活跃页' },
          browser: { type: 'string', enum: ['chrome', 'edge'] }
        },
        required: ['index']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_type',
      description: '在网页上指定编号的输入框中输入文字或选择下拉框选项（编号来自 browser_get_page），可选按回车提交',
      parameters: {
        type: 'object',
        properties: {
          index: { type: 'number', description: '输入框编号（从 1 开始）' },
          text: { type: 'string', description: '要输入的文本' },
          press_enter: { type: 'boolean', description: '输入后是否按回车提交，默认 false' },
          tab_id: { type: 'number', description: '可选标签页 ID，默认当前活跃页' },
          browser: { type: 'string', enum: ['chrome', 'edge'] }
        },
        required: ['index', 'text']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_scroll',
      description: '滚动当前网页',
      parameters: {
        type: 'object',
        properties: {
          direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'], description: '滚动方向' },
          tab_id: { type: 'number', description: '可选标签页 ID' },
          browser: { type: 'string', enum: ['chrome', 'edge'] }
        },
        required: ['direction']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_navigate',
      description: '对当前或指定浏览器标签页执行后退、前进或刷新操作',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['back', 'forward', 'reload'], description: '导航动作' },
          tab_id: { type: 'number', description: '可选标签页 ID' },
          browser: { type: 'string', enum: ['chrome', 'edge'] }
        },
        required: ['action']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_press_key',
      description: '向当前网页发送按键事件（如 Escape 关闭弹窗、Enter 确认、Tab 切换焦点）',
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', enum: ['Enter', 'Escape', 'Tab', 'ArrowDown', 'ArrowUp'], description: '按键名' },
          tab_id: { type: 'number', description: '可选标签页 ID' },
          browser: { type: 'string', enum: ['chrome', 'edge'] }
        },
        required: ['key']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_close_tab',
      description: '关闭指定浏览器标签页（若开启了操作确认会先请用户确认）',
      parameters: {
        type: 'object',
        properties: {
          tab_id: { type: 'number', description: '要关闭的标签页 ID（来自 browser_list_tabs）' },
          browser: { type: 'string', enum: ['chrome', 'edge'] }
        },
        required: ['tab_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_list_watches',
      description: '查看当前配置的所有网页监控任务及其最新检测状态',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_create_watch',
      description: '新建一个网页监控任务：按固定间隔检测网页是否出现指定关键词或内容发生变化，触发时通过桌宠气泡提醒用户',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '监控任务名称，如「盯着某商品补货」「监控公告更新」' },
          url: { type: 'string', description: '要监控的完整网址（http:// 或 https://）' },
          mode: {
            type: 'string',
            enum: ['keyword', 'change', 'ai'],
            description: 'keyword=出现指定关键词时提醒，change=页面内容变化时提醒，ai=按自然语言条件让 AI 判断是否提醒'
          },
          keyword: { type: 'string', description: 'mode=keyword 时为关键词；mode=ai 时为自然语言判断条件或指令' },
          interval_sec: { type: 'number', description: '检测间隔秒数（15~3600），默认 60' },
          auto_reload: { type: 'boolean', description: '如果对应网页已在标签页打开，检测时是否自动刷新该标签页，默认 false（不打扰正在浏览的页面）' },
          pause_on_trigger: { type: 'boolean', description: '触发一次提醒后是否自动暂停该监控任务，默认 false' },
          browser: {
            type: 'string',
            enum: ['builtin', 'chrome', 'edge'],
            description: '可选，builtin=内置后台静默渲染（免装扩展、免开浏览器），chrome/edge=使用外部浏览器扩展；留空自动选择'
          }
        },
        required: ['name', 'url']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'save_memory',
      description: '更新用户的核心个人档案（MEMORY.md）：用于记录用户明确要求记住的长期偏好、背景或重要阶段性项目，勿记录临时琐事',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: '要记入核心档案的一句精炼信息' }
        },
        required: ['content']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'start_focus_timer',
      description: '启动一个桌宠专注番茄钟倒计时（1~180 分钟），可附带专注主题或关联待办 ID',
      parameters: {
        type: 'object',
        properties: {
          minutes: { type: 'number', description: '专注时长（分钟），未指定时使用用户默认专注时长' },
          label: { type: 'string', description: '专注主题或事项名称（可选）' },
          todo_id: { type: 'string', description: '关联的待办 ID（可选）' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_focus_summary',
      description: '查询今日专注番茄钟完成次数、累计专注分钟数以及当前倒计时状态',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_delete_watch',
      description: '申请删除一个网页监控任务（删除操作需用户二次确认）',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '网页监控任务 ID（来自 browser_list_watches）' }
        },
        required: ['id']
      }
    }
  }
]

function truncateToolOutput(text: string): string {
  if (text.length <= MAX_TOOL_CHARS) return text
  return `${text.slice(0, MAX_TOOL_CHARS)}\n\n[结果过长已截断至 ${MAX_TOOL_CHARS} 字，请缩小日期范围或使用 offset 分页]`
}

export interface ToolExecContext {
  messageId: string
  sources: DataSourceSummary
  undoActions: UndoAction[]
  pendingConfirmations: PendingConfirmation[]
  forcedParentTodoId?: string
}

export class AiToolExecutor {
  constructor(
    private readonly database: AppDatabase,
    private readonly journalService: JournalService,
    private readonly notesService: NotesService,
    private readonly todosService: TodosService,
    private readonly searchService: SearchService,
    private readonly remindersService?: RemindersService,
    private readonly browserBridge?: BrowserBridge,
    private readonly settingsService?: SettingsService,
    private readonly memoriesService?: MemoriesService,
    private readonly focusService?: FocusService
  ) {}

  private checkBrowserPolicy(mode: 'read' | 'action' | 'watch'): {
    error?: string
    requireConfirm?: boolean
  } {
    if (!this.browserBridge) {
      return { error: '浏览器桥接服务不可用' }
    }
    const s = this.settingsService?.get()
    if (s && !s.browser_bridge_enabled) {
      return { error: '用户已关闭「启用本地浏览器桥接」，请在「设置 → 浏览器控制」中开启后再试。' }
    }
    if (mode === 'action' && s && !s.browser_allow_actions) {
      return { error: '用户已关闭「允许 AI 主动操作浏览器」，当前仅允许查看网页内容，不能执行点击/输入/打开网页操作。' }
    }
    return { requireConfirm: Boolean(mode === 'action' && s?.browser_confirm_actions) }
  }

  public async execute(name: string, rawArgs: string, ctx: ToolExecContext): Promise<string> {
    let args: Record<string, unknown> = {}
    try {
      args = rawArgs ? (JSON.parse(rawArgs) as Record<string, unknown>) : {}
    } catch {
      return JSON.stringify({ error: '参数 JSON 解析失败' })
    }

    let output = ''
    let confirmed: number | null = null

    try {
      switch (name) {
        case 'get_overview': {
          const today = formatLocalDate(new Date())
          const todayTodos = this.todosService.list('today', { excludePrivate: true }).filter((t) => !t.parent_id)
          const upcoming = this.todosService.list('upcoming', { excludePrivate: true }).filter((t) => !t.parent_id)
          const inbox = this.todosService.list('inbox', { excludePrivate: true }).filter((t) => !t.parent_id)
          const types = this.journalService.listTypes(false)
          const entries = this.journalService.listEntriesByDate(today, { excludePrivate: true })
          output = JSON.stringify({
            date: today,
            todos: {
              today_and_overdue: todayTodos.length,
              upcoming: upcoming.length,
              inbox: inbox.length
            },
            written_types_today: entries.map((e) => types.find((t) => t.id === e.type_id)?.name ?? '记录')
          })
          break
        }

        case 'list_entries': {
          const types = this.journalService.listTypes(true)
          const rawTypeName = typeof args.type_name === 'string' ? args.type_name.trim() : ''
          const matchedType = rawTypeName
            ? types.find((t) => t.name === rawTypeName)
            : undefined
          if (rawTypeName && !matchedType) {
            output = JSON.stringify({
              total: 0,
              returned: 0,
              remaining: 0,
              available_types: types.filter((t) => !t.archived).map((t) => t.name),
              items: []
            })
            break
          }
          const offset = Number(args.offset ?? 0) || 0
          const res = this.journalService.listEntriesByRange({
            startDate: typeof args.start_date === 'string' ? args.start_date : undefined,
            endDate: typeof args.end_date === 'string' ? args.end_date : undefined,
            typeId: matchedType?.id,
            excludePrivate: true,
            limit: MAX_TOOL_ITEMS,
            offset
          })
          ctx.sources.entries += res.entries.length
          ctx.sources.skippedPrivate += res.skippedPrivate
          if (res.entries.length > 0) {
            ctx.sources.details.push(`读取了 ${res.entries.length} 篇每日记录`)
          }
          const remaining = Math.max(0, res.total - offset - res.entries.length)
          output = JSON.stringify({
            total: res.total,
            remaining,
            skipped_private: res.skippedPrivate,
            entries: res.entries.map((e) => ({
              id: e.id,
              date: e.date,
              type: types.find((t) => t.id === e.type_id)?.name ?? '记录',
              title: e.title,
              content: stripAssetUrlsForAi(e.content)
            }))
          })
          break
        }

        case 'search_notes': {
          const offset = Number(args.offset ?? 0) || 0
          const res = this.notesService.list({
            keyword: typeof args.keyword === 'string' ? args.keyword : undefined,
            tag: typeof args.tag === 'string' ? args.tag : undefined,
            startDate: typeof args.start_date === 'string' ? args.start_date : undefined,
            endDate: typeof args.end_date === 'string' ? args.end_date : undefined,
            excludePrivate: true,
            limit: MAX_TOOL_ITEMS,
            offset
          })
          ctx.sources.notes += res.notes.length
          ctx.sources.skippedPrivate += res.skippedPrivate
          if (res.notes.length > 0) {
            ctx.sources.details.push(`读取了 ${res.notes.length} 条随手记`)
          }
          const remaining = Math.max(0, res.total - offset - res.notes.length)
          output = JSON.stringify({
            total: res.total,
            remaining,
            skipped_private: res.skippedPrivate,
            notes: res.notes.map((n) => ({
              id: n.id,
              created_date: formatLocalDate(new Date(n.created_at)),
              tags: n.tags,
              content: stripAssetUrlsForAi(n.content)
            }))
          })
          break
        }

        case 'list_todos': {
          const offset = Number(args.offset ?? 0) || 0
          const res = this.todosService.listByFilter({
            status: args.status === 'pending' || args.status === 'completed' ? args.status : undefined,
            startDate: typeof args.start_date === 'string' ? args.start_date : undefined,
            endDate: typeof args.end_date === 'string' ? args.end_date : undefined,
            excludePrivate: true,
            limit: MAX_TOOL_ITEMS,
            offset
          })
          ctx.sources.todos += res.todos.length
          ctx.sources.skippedPrivate += res.skippedPrivate
          if (res.todos.length > 0) {
            ctx.sources.details.push(`读取了 ${res.todos.length} 条待办`)
          }
          const remaining = Math.max(0, res.total - offset - res.todos.length)
          output = JSON.stringify({
            total: res.total,
            remaining,
            skipped_private: res.skippedPrivate,
            todos: res.todos.map((t) => ({
              id: t.id,
              title: t.title,
              detail: t.detail,
              status: t.status,
              priority: t.priority,
              due_date: t.due_date,
              due_time: t.due_time
            }))
          })
          break
        }

        case 'search_all': {
          const keyword = String(args.keyword ?? '')
          const res = this.searchService.query(keyword, { excludePrivate: true, limit: 20 })
          ctx.sources.entries += res.entries.length
          ctx.sources.notes += res.notes.length
          ctx.sources.todos += res.todos.length
          ctx.sources.skippedPrivate += res.skippedPrivate
          ctx.sources.details.push(`搜索「${keyword}」`)
          output = JSON.stringify({
            skipped_private: res.skippedPrivate,
            entries: res.entries.map((e) => ({
              id: e.id,
              date: e.date,
              type: e.type_name,
              title: e.title,
              content: stripAssetUrlsForAi(e.content)
            })),
            notes: res.notes.map((n) => ({
              id: n.id,
              tags: n.tags,
              content: stripAssetUrlsForAi(n.content)
            })),
            todos: res.todos.map((t) => ({
              id: t.id,
              title: t.title,
              status: t.status,
              due_date: t.due_date
            }))
          })
          break
        }

        case 'get_stats': {
          const startDate = typeof args.start_date === 'string' ? args.start_date : undefined
          const endDate = typeof args.end_date === 'string' ? args.end_date : undefined
          const types = this.journalService.listTypes(true)
          const entryRes = this.journalService.listEntriesByRange({
            startDate,
            endDate,
            excludePrivate: true,
            limit: 1000
          })
          const dayByType: Record<string, Set<string>> = {}
          for (const e of entryRes.entries) {
            const name = types.find((t) => t.id === e.type_id)?.name ?? '记录'
            if (!dayByType[name]) dayByType[name] = new Set()
            dayByType[name].add(e.date)
          }
          const startMs = startDate ? new Date(`${startDate}T00:00:00`).getTime() : null
          const endMs = endDate ? new Date(`${endDate}T23:59:59.999`).getTime() : null
          const todoWhere: string[] = ["deleted_at IS NULL", "is_private = 0", "status = 'completed'"]
          const todoParams: Array<string | number> = []
          if (startMs !== null && Number.isFinite(startMs)) {
            todoWhere.push('completed_at IS NOT NULL AND completed_at >= ?')
            todoParams.push(startMs)
          }
          if (endMs !== null && Number.isFinite(endMs)) {
            todoWhere.push('completed_at IS NOT NULL AND completed_at <= ?')
            todoParams.push(endMs)
          }
          const completedRow = this.database.db
            .prepare(`SELECT COUNT(*) as c FROM todos WHERE ${todoWhere.join(' AND ')}`)
            .get(...todoParams) as { c: number }
          output = JSON.stringify({
            journal_days_by_type: Object.fromEntries(
              Object.entries(dayByType).map(([k, v]) => [k, v.size])
            ),
            completed_todos_count: completedRow.c
          })
          break
        }

        case 'create_note': {
          const created = this.notesService.create({ content: String(args.content ?? '') })
          ctx.undoActions.push({
            id: crypto.randomUUID(),
            entity: 'note',
            entity_id: created.id,
            label: `新建随手记「${created.content.slice(0, 18)}」`
          })
          output = JSON.stringify({ ok: true, id: created.id, tags: created.tags })
          break
        }

        case 'create_todo': {
          const cleanTitle =
            (typeof args.title === 'string' ? args.title.trim() : '') || '未命名待办'
          const cleanDueDate =
            typeof args.due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.due_date.trim())
              ? args.due_date.trim()
              : null
          const cleanDueTime =
            typeof args.due_time === 'string' && /^\d{2}:\d{2}$/.test(args.due_time.trim())
              ? args.due_time.trim()
              : null
          const rawParent =
            typeof args.parent_id === 'string' ? args.parent_id.trim() : ''
          const parentId = ctx.forcedParentTodoId ?? (rawParent || null)

          const duplicate = this.todosService
            .list('all', { excludePrivate: true })
            .find(
              (t) =>
                t.status === 'pending' &&
                t.title.trim() === cleanTitle &&
                (t.due_date ?? null) === cleanDueDate &&
                (t.due_time ?? null) === cleanDueTime &&
                (t.parent_id ?? null) === parentId
            )
          if (duplicate) {
            output = JSON.stringify({
              ok: true,
              already_exists: true,
              id: duplicate.id,
              title: duplicate.title,
              message: '已存在完全相同的未完成待办，未重复创建。'
            })
            break
          }

          const created = this.todosService.create({
            title: cleanTitle,
            detail: typeof args.detail === 'string' ? args.detail : '',
            priority:
              args.priority === 'low' || args.priority === 'medium' || args.priority === 'high'
                ? args.priority
                : 'none',
            due_date: cleanDueDate,
            due_time: cleanDueTime,
            parent_id: parentId
          })
          ctx.undoActions.push({
            id: crypto.randomUUID(),
            entity: 'todo',
            entity_id: created.id,
            label: `新建待办「${created.title.slice(0, 18)}」`
          })
          output = JSON.stringify({ ok: true, id: created.id, title: created.title })
          break
        }

        case 'create_entry': {
          const types = this.journalService.listTypes(false)
          const fallbackTypes = types.length > 0 ? types : this.journalService.listTypes(true)
          const reqTypeName = typeof args.type_name === 'string' ? args.type_name.trim() : ''
          const targetType =
            (reqTypeName ? fallbackTypes.find((t) => t.name === reqTypeName) : undefined) ??
            fallbackTypes[0]
          if (!targetType) {
            output = JSON.stringify({ error: '当前没有任何可用的记录分类' })
            break
          }
          const date = typeof args.date === 'string' ? args.date : formatLocalDate(new Date())
          const res = this.journalService.saveEntry({
            type_id: targetType.id,
            date,
            title: typeof args.title === 'string' ? args.title : '',
            content: String(args.content ?? ''),
            is_private: targetType.default_private
          })
          ctx.undoActions.push({
            id: crypto.randomUUID(),
            entity: 'entry',
            entity_id: res.entry.id,
            label: `新建 ${date} ${targetType.name}`
          })
          output = JSON.stringify({ ok: true, id: res.entry.id, date, type: targetType.name })
          break
        }

        case 'update_todo': {
          const id = String(args.id ?? '')
          const existing = this.todosService.getById(id, { excludePrivate: true })
          if (!existing) {
            output = JSON.stringify({ error: '未找到该待办或该待办为私密内容' })
            break
          }
          const confirmation: PendingConfirmation = {
            id: crypto.randomUUID(),
            tool: 'update_todo',
            entity_id: existing.id,
            title: `修改待办：${existing.title}`,
            before: {
              title: existing.title,
              status: existing.status,
              due_date: existing.due_date,
              due_time: existing.due_time
            },
            after: {
              title: args.title ?? existing.title,
              status: args.status ?? existing.status,
              due_date: args.due_date !== undefined ? args.due_date : existing.due_date,
              due_time: args.due_time !== undefined ? args.due_time : existing.due_time
            },
            payload: { id: existing.id, ...args },
            status: 'pending'
          }
          ctx.pendingConfirmations.push(confirmation)
          confirmed = 0
          output = JSON.stringify({
            status: 'pending_user_confirmation',
            message: '已向用户展示待办修改确认卡片，等待用户点击确认后生效。'
          })
          break
        }

        case 'update_note': {
          const id = String(args.id ?? '')
          const existing = this.notesService.getById(id, { excludePrivate: true })
          if (!existing) {
            output = JSON.stringify({ error: '未找到该随手记或该随手记为私密内容' })
            break
          }
          const confirmation: PendingConfirmation = {
            id: crypto.randomUUID(),
            tool: 'update_note',
            entity_id: existing.id,
            title: '修改随手记内容',
            before: { content: existing.content },
            after: { content: String(args.content ?? '') },
            payload: { id: existing.id, content: String(args.content ?? '') },
            status: 'pending'
          }
          ctx.pendingConfirmations.push(confirmation)
          confirmed = 0
          output = JSON.stringify({
            status: 'pending_user_confirmation',
            message: '已向用户展示随手记修改确认卡片，等待用户确认后生效。'
          })
          break
        }

        case 'update_entry': {
          const id = String(args.id ?? '')
          const existing = this.journalService.getEntryById(id, { excludePrivate: true })
          if (!existing) {
            output = JSON.stringify({ error: '未找到该记录或该记录为私密内容' })
            break
          }
          const confirmation: PendingConfirmation = {
            id: crypto.randomUUID(),
            tool: 'update_entry',
            entity_id: existing.id,
            title: `修改 ${existing.date} 记录`,
            before: { title: existing.title, content: existing.content },
            after: {
              title: args.title !== undefined ? String(args.title) : existing.title,
              content: String(args.content ?? '')
            },
            payload: {
              id: existing.id,
              title: args.title !== undefined ? String(args.title) : existing.title,
              content: String(args.content ?? '')
            },
            status: 'pending'
          }
          ctx.pendingConfirmations.push(confirmation)
          confirmed = 0
          output = JSON.stringify({
            status: 'pending_user_confirmation',
            message: '已向用户展示每日记录修改确认卡片，等待用户确认后生效。'
          })
          break
        }

        case 'list_reminders': {
          if (!this.remindersService) {
            output = JSON.stringify({ error: '定时任务服务不可用' })
            break
          }
          const list = this.remindersService.list()
          output = JSON.stringify({
            total: list.length,
            items: list.map((r) => ({
              id: r.id,
              name: r.name,
              enabled: r.enabled,
              schedule_type: r.schedule_type,
              time_of_day: r.time_of_day,
              interval_minutes: r.interval_minutes,
              mode: r.mode,
              message_template: r.message_template
            }))
          })
          break
        }

        case 'create_reminder': {
          if (!this.remindersService) {
            output = JSON.stringify({ error: '定时任务服务不可用' })
            break
          }
          const cleanName = (typeof args.name === 'string' ? args.name.trim() : '') || '定时提醒'
          const schedType = args.schedule_type === 'interval' ? 'interval' : 'daily'
          const timeOfDay =
            schedType === 'daily'
              ? typeof args.time_of_day === 'string' && /^\d{2}:\d{2}$/.test(args.time_of_day.trim())
                ? args.time_of_day.trim()
                : '09:00'
              : null
          const intervalMin =
            schedType === 'interval'
              ? Math.max(5, Math.min(720, Math.round(Number(args.interval_minutes) || 60)))
              : null
          const mode = args.mode === 'ai' ? 'ai' : 'static'
          const template =
            (typeof args.message_template === 'string' ? args.message_template.trim() : '') ||
            cleanName
          const created = this.remindersService.save({
            name: cleanName,
            enabled: true,
            schedule_type: schedType,
            time_of_day: timeOfDay,
            interval_minutes: intervalMin,
            mode,
            message_template: template
          })
          ctx.undoActions.push({
            id: crypto.randomUUID(),
            entity: 'reminder',
            entity_id: created.id,
            label: `新建定时任务「${created.name.slice(0, 18)}」`
          })
          output = JSON.stringify({
            ok: true,
            id: created.id,
            name: created.name,
            schedule:
              created.schedule_type === 'daily'
                ? `每天 ${created.time_of_day}`
                : `每 ${created.interval_minutes} 分钟`
          })
          break
        }

        case 'update_reminder': {
          if (!this.remindersService) {
            output = JSON.stringify({ error: '定时任务服务不可用' })
            break
          }
          const id = String(args.id ?? '')
          const existing = this.remindersService.list().find((r) => r.id === id)
          if (!existing) {
            output = JSON.stringify({ error: '未找到该定时任务' })
            break
          }
          const nextType =
            args.schedule_type === 'daily' || args.schedule_type === 'interval'
              ? args.schedule_type
              : existing.schedule_type
          const confirmation: PendingConfirmation = {
            id: crypto.randomUUID(),
            tool: 'update_reminder',
            entity_id: existing.id,
            title: `修改定时任务：${existing.name}`,
            before: {
              name: existing.name,
              enabled: existing.enabled,
              schedule:
                existing.schedule_type === 'daily'
                  ? `每天 ${existing.time_of_day}`
                  : `每 ${existing.interval_minutes} 分钟`,
              message_template: existing.message_template
            },
            after: {
              name: typeof args.name === 'string' ? args.name.trim() || existing.name : existing.name,
              enabled: typeof args.enabled === 'boolean' ? args.enabled : existing.enabled,
              schedule:
                nextType === 'daily'
                  ? `每天 ${typeof args.time_of_day === 'string' ? args.time_of_day : existing.time_of_day ?? '09:00'}`
                  : `每 ${Number(args.interval_minutes) || existing.interval_minutes || 60} 分钟`,
              message_template:
                typeof args.message_template === 'string'
                  ? args.message_template
                  : existing.message_template
            },
            payload: { id: existing.id, ...args },
            status: 'pending'
          }
          ctx.pendingConfirmations.push(confirmation)
          confirmed = 0
          output = JSON.stringify({
            status: 'pending_user_confirmation',
            message: '已向用户展示定时任务修改确认卡片，等待用户确认后生效。'
          })
          break
        }

        case 'delete_todo': {
          const id = String(args.id ?? '')
          const existing = this.todosService.getById(id, { excludePrivate: true })
          if (!existing) {
            output = JSON.stringify({ error: '未找到该待办' })
            break
          }
          const confirmation: PendingConfirmation = {
            id: crypto.randomUUID(),
            tool: 'delete_todo',
            entity_id: existing.id,
            title: `删除待办：${existing.title}`,
            before: {
              标题: existing.title,
              状态: existing.status === 'completed' ? '已完成' : '未完成',
              ...(existing.due_date ? { 截止日期: `${existing.due_date}${existing.due_time ? ` ${existing.due_time}` : ''}` } : {})
            },
            after: { 操作: '移入回收站' },
            payload: { id: existing.id },
            status: 'pending'
          }
          ctx.pendingConfirmations.push(confirmation)
          confirmed = 0
          output = JSON.stringify({
            status: 'pending_user_confirmation',
            message: '已向用户展示待办删除二次确认卡片，等待用户点击确认删除后才会执行。'
          })
          break
        }

        case 'delete_note': {
          const id = String(args.id ?? '')
          const existing = this.notesService.getById(id, { excludePrivate: true })
          if (!existing) {
            output = JSON.stringify({ error: '未找到该随手记' })
            break
          }
          const confirmation: PendingConfirmation = {
            id: crypto.randomUUID(),
            tool: 'delete_note',
            entity_id: existing.id,
            title: `删除随手记：${existing.content.slice(0, 20)}`,
            before: { 内容: existing.content.slice(0, 160) },
            after: { 操作: '移入回收站' },
            payload: { id: existing.id },
            status: 'pending'
          }
          ctx.pendingConfirmations.push(confirmation)
          confirmed = 0
          output = JSON.stringify({
            status: 'pending_user_confirmation',
            message: '已向用户展示随手记删除二次确认卡片，等待用户点击确认删除后才会执行。'
          })
          break
        }

        case 'delete_entry': {
          const id = String(args.id ?? '')
          const existing = this.journalService.getEntryById(id, { excludePrivate: true })
          if (!existing) {
            output = JSON.stringify({ error: '未找到该记录' })
            break
          }
          const confirmation: PendingConfirmation = {
            id: crypto.randomUUID(),
            tool: 'delete_entry',
            entity_id: existing.id,
            title: `删除 ${existing.date} 记录：${existing.title || '无标题'}`,
            before: {
              日期: existing.date,
              标题: existing.title || '无标题',
              摘要: existing.content.slice(0, 120)
            },
            after: { 操作: '移入回收站' },
            payload: { id: existing.id },
            status: 'pending'
          }
          ctx.pendingConfirmations.push(confirmation)
          confirmed = 0
          output = JSON.stringify({
            status: 'pending_user_confirmation',
            message: '已向用户展示每日记录删除二次确认卡片，等待用户点击确认删除后才会执行。'
          })
          break
        }

        case 'delete_reminder': {
          if (!this.remindersService) {
            output = JSON.stringify({ error: '定时任务服务不可用' })
            break
          }
          const id = String(args.id ?? '')
          const existing = this.remindersService.list().find((r) => r.id === id)
          if (!existing) {
            output = JSON.stringify({ error: '未找到该定时任务' })
            break
          }
          const confirmation: PendingConfirmation = {
            id: crypto.randomUUID(),
            tool: 'delete_reminder',
            entity_id: existing.id,
            title: `删除定时任务：${existing.name}`,
            before: {
              名称: existing.name,
              周期:
                existing.schedule_type === 'daily'
                  ? `每天 ${existing.time_of_day}`
                  : `每 ${existing.interval_minutes} 分钟`,
              内容: existing.message_template
            },
            after: { 操作: '永久删除定时任务' },
            payload: { id: existing.id },
            status: 'pending'
          }
          ctx.pendingConfirmations.push(confirmation)
          confirmed = 0
          output = JSON.stringify({
            status: 'pending_user_confirmation',
            message: '已向用户展示定时任务删除二次确认卡片，等待用户点击确认删除后才会执行。'
          })
          break
        }

        case 'browser_list_tabs': {
          const policy = this.checkBrowserPolicy('read')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const browser = args.browser === 'chrome' || args.browser === 'edge' ? args.browser : undefined
          const status = this.browserBridge!.getStatus()
          if (status.clients.length === 0) {
            output = JSON.stringify({
              connected: false,
              error: '尚未连接到 Chrome/Edge 插件，请先在「设置 → 浏览器控制」中加载扩展。'
            })
            break
          }
          const res = await this.browserBridge!.sendCommand('list_tabs', {}, browser)
          output = JSON.stringify({
            connected_browsers: status.clients.map((c) => c.browser),
            browser: res.browser,
            ...(res.result as Record<string, unknown>)
          })
          break
        }

        case 'browser_get_page': {
          const policy = this.checkBrowserPolicy('read')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const browser = args.browser === 'chrome' || args.browser === 'edge' ? args.browser : undefined
          const tabId = typeof args.tab_id === 'number' ? args.tab_id : undefined
          const res = await this.browserBridge!.sendCommand('get_page', { tabId }, browser)
          output = JSON.stringify({ browser: res.browser, ...(res.result as Record<string, unknown>) })
          break
        }

        case 'browser_open_url': {
          const policy = this.checkBrowserPolicy('action')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const url = String(args.url ?? '').trim()
          if (!/^https?:\/\//i.test(url)) {
            output = JSON.stringify({ error: '网址必须以 http:// 或 https:// 开头' })
            break
          }
          const browser = args.browser === 'chrome' || args.browser === 'edge' ? args.browser : undefined
          const currentTab = Boolean(args.current_tab)
          if (policy.requireConfirm) {
            const confirmation: PendingConfirmation = {
              id: crypto.randomUUID(),
              tool: 'browser_open_url',
              entity_id: url,
              title: `在浏览器打开网页：${url.slice(0, 48)}`,
              before: { 浏览器: browser ? browser.toUpperCase() : '自动选择' },
              after: { 网址: url, 方式: currentTab ? '在当前标签页打开' : '新开标签页' },
              payload: { url, currentTab, browser },
              status: 'pending'
            }
            ctx.pendingConfirmations.push(confirmation)
            confirmed = 0
            output = JSON.stringify({
              status: 'pending_user_confirmation',
              message: '已开启「操作前二次确认」，等待用户点击确认后再打开网页。'
            })
            break
          }
          const res = await this.browserBridge!.sendCommand('open_url', { url, currentTab }, browser)
          output = JSON.stringify({ ok: true, browser: res.browser, ...(res.result as Record<string, unknown>) })
          break
        }

        case 'browser_switch_tab': {
          const policy = this.checkBrowserPolicy('action')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const tabId = Number(args.tab_id)
          const browser = args.browser === 'chrome' || args.browser === 'edge' ? args.browser : undefined
          const res = await this.browserBridge!.sendCommand('switch_tab', { tabId }, browser)
          output = JSON.stringify({ ok: true, browser: res.browser, ...(res.result as Record<string, unknown>) })
          break
        }

        case 'browser_click': {
          const policy = this.checkBrowserPolicy('action')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const index = Number(args.index)
          const browser = args.browser === 'chrome' || args.browser === 'edge' ? args.browser : undefined
          const status = this.browserBridge!.getStatus()
          const targetClient = browser
            ? status.clients.find((c) => c.browser.toLowerCase() === browser)
            : status.clients[0]
          const tabId =
            typeof args.tab_id === 'number' ? args.tab_id : targetClient?.activeTab?.tabId
          if (policy.requireConfirm) {
            const pageLabel = targetClient?.activeTab?.title || targetClient?.activeTab?.url || '当前活动页'
            const confirmation: PendingConfirmation = {
              id: crypto.randomUUID(),
              tool: 'browser_click',
              entity_id: String(index),
              title: `点击网页元素 #${index}`,
              before: {
                浏览器: targetClient?.browser ?? (browser ? browser.toUpperCase() : '自动选择'),
                目标页面: pageLabel.slice(0, 80)
              },
              after: { 操作: `点击元素编号 #${index}` },
              payload: { index, tabId, browser },
              status: 'pending'
            }
            ctx.pendingConfirmations.push(confirmation)
            confirmed = 0
            output = JSON.stringify({
              status: 'pending_user_confirmation',
              message: '已开启「操作前二次确认」，等待用户点击确认后再执行点击。'
            })
            break
          }
          const res = await this.browserBridge!.sendCommand('click_element', { index, tabId }, browser)
          output = JSON.stringify({ ok: true, browser: res.browser, ...(res.result as Record<string, unknown>) })
          break
        }

        case 'browser_type': {
          const policy = this.checkBrowserPolicy('action')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const index = Number(args.index)
          const text = String(args.text ?? '')
          const pressEnter = Boolean(args.press_enter)
          const browser = args.browser === 'chrome' || args.browser === 'edge' ? args.browser : undefined
          const status = this.browserBridge!.getStatus()
          const targetClient = browser
            ? status.clients.find((c) => c.browser.toLowerCase() === browser)
            : status.clients[0]
          const tabId =
            typeof args.tab_id === 'number' ? args.tab_id : targetClient?.activeTab?.tabId
          if (policy.requireConfirm) {
            const pageLabel = targetClient?.activeTab?.title || targetClient?.activeTab?.url || '当前活动页'
            const confirmation: PendingConfirmation = {
              id: crypto.randomUUID(),
              tool: 'browser_type',
              entity_id: String(index),
              title: `在网页输入框 #${index} 填写内容`,
              before: {
                浏览器: targetClient?.browser ?? (browser ? browser.toUpperCase() : '自动选择'),
                目标页面: pageLabel.slice(0, 80)
              },
              after: { 输入内容: text.slice(0, 80), 回车提交: pressEnter ? '是' : '否' },
              payload: { index, text, pressEnter, tabId, browser },
              status: 'pending'
            }
            ctx.pendingConfirmations.push(confirmation)
            confirmed = 0
            output = JSON.stringify({
              status: 'pending_user_confirmation',
              message: '已开启「操作前二次确认」，等待用户点击确认后再执行输入。'
            })
            break
          }
          const res = await this.browserBridge!.sendCommand(
            'type_text',
            { index, text, pressEnter, tabId },
            browser
          )
          output = JSON.stringify({ ok: true, browser: res.browser, ...(res.result as Record<string, unknown>) })
          break
        }

        case 'browser_scroll': {
          const policy = this.checkBrowserPolicy('action')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const direction = String(args.direction ?? 'down')
          const tabId = typeof args.tab_id === 'number' ? args.tab_id : undefined
          const browser = args.browser === 'chrome' || args.browser === 'edge' ? args.browser : undefined
          const res = await this.browserBridge!.sendCommand('scroll_page', { direction, tabId }, browser)
          output = JSON.stringify({ ok: true, browser: res.browser, ...(res.result as Record<string, unknown>) })
          break
        }

        case 'browser_navigate': {
          const policy = this.checkBrowserPolicy('action')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const browser = args.browser === 'chrome' || args.browser === 'edge' ? args.browser : undefined
          const navAction = String(args.action ?? 'reload')
          const tabId = typeof args.tab_id === 'number' ? args.tab_id : undefined
          const res = await this.browserBridge!.sendCommand('navigate_tab', { action: navAction, tabId }, browser)
          output = JSON.stringify(res)
          break
        }

        case 'browser_press_key': {
          const policy = this.checkBrowserPolicy('action')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const browser = args.browser === 'chrome' || args.browser === 'edge' ? args.browser : undefined
          const key = String(args.key ?? 'Enter')
          const tabId = typeof args.tab_id === 'number' ? args.tab_id : undefined
          const res = await this.browserBridge!.sendCommand('press_key', { key, tabId }, browser)
          output = JSON.stringify(res)
          break
        }

        case 'browser_close_tab': {
          const policy = this.checkBrowserPolicy('action')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const browser = args.browser === 'chrome' || args.browser === 'edge' ? args.browser : undefined
          const tabId = Number(args.tab_id)
          if (!Number.isFinite(tabId)) {
            output = JSON.stringify({ error: '请提供有效的 tab_id' })
            break
          }
          if (policy.requireConfirm) {
            ctx.pendingConfirmations.push({
              id: crypto.randomUUID(),
              tool: 'browser_close_tab',
              entity_id: String(tabId),
              title: `关闭浏览器标签页 #${tabId}`,
              before: { 标签页ID: tabId },
              after: { 操作: '关闭标签页' },
              payload: { tabId, browser },
              status: 'pending'
            })
            confirmed = 0
            output = JSON.stringify({
              status: 'pending_user_confirmation',
              message: '已向用户展示关闭标签页确认卡片，等待用户确认后执行。'
            })
            break
          }
          const res = await this.browserBridge!.sendCommand('close_tab', { tabId }, browser)
          output = JSON.stringify(res)
          break
        }

        case 'browser_list_watches': {
          const policy = this.checkBrowserPolicy('watch')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const watches = this.browserBridge!.listWatches()
          output = JSON.stringify({ total: watches.length, watches })
          break
        }

        case 'browser_create_watch': {
          const policy = this.checkBrowserPolicy('watch')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const nameVal = String(args.name ?? '').trim()
          const urlVal = String(args.url ?? '').trim()
          if (!nameVal || !urlVal) {
            output = JSON.stringify({ error: '请提供监控名称和完整网址' })
            break
          }
          const modeVal =
            args.mode === 'keyword' || args.mode === 'change' || args.mode === 'ai'
              ? args.mode
              : undefined
          const keywordVal = typeof args.keyword === 'string' ? args.keyword.trim() : ''
          const effectiveMode = modeVal ?? (keywordVal ? 'keyword' : 'change')
          const browser =
            args.browser === 'builtin' || args.browser === 'chrome' || args.browser === 'edge'
              ? args.browser
              : undefined
          const existingWatch = this.browserBridge!
            .listWatches()
            .find((w) => w.url === urlVal && w.mode === effectiveMode && w.keyword === keywordVal)
          if (existingWatch) {
            output = JSON.stringify({
              ok: true,
              already_exists: true,
              watch: existingWatch,
              message: '已存在相同的网页监控任务，未重复创建。'
            })
            break
          }
          const created = this.browserBridge!.saveWatch({
            name: nameVal,
            url: urlVal,
            mode: effectiveMode,
            keyword: keywordVal,
            interval_sec: typeof args.interval_sec === 'number' ? args.interval_sec : 60,
            auto_reload: args.auto_reload !== undefined ? Boolean(args.auto_reload) : false,
            pause_on_trigger: args.pause_on_trigger !== undefined ? Boolean(args.pause_on_trigger) : false,
            browser,
            enabled: true
          })
          output = JSON.stringify({ created })
          break
        }

        case 'save_memory': {
          if (!this.memoriesService) {
            output = JSON.stringify({ error: '长期记忆服务不可用' })
            break
          }
          const content = String(args.content ?? '').trim()
          if (!content) {
            output = JSON.stringify({ error: '记忆内容不能为空' })
            break
          }
          const cur = this.memoriesService.getProfile().content
          const nextProfile = cur
            ? `${cur}\n- ${content}`
            : `## 偏好与习惯\n- ${content}`
          this.memoriesService.saveProfile(nextProfile)
          output = JSON.stringify({ saved: true, content })
          break
        }

        case 'start_focus_timer': {
          if (!this.focusService) {
            output = JSON.stringify({ error: '专注服务不可用' })
            break
          }
          const defaultMin = this.settingsService?.get().focus_default_minutes || 30
          const minutes = args.minutes !== undefined ? Number(args.minutes) : defaultMin
          const label = typeof args.label === 'string' ? args.label.trim() : ''
          const todoId = typeof args.todo_id === 'string' && args.todo_id.trim() ? args.todo_id.trim() : null
          const state = this.focusService.start({
            minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : defaultMin,
            label,
            todoId,
            phase: 'focus'
          })
          output = JSON.stringify({
            started: true,
            minutes: Math.round(state.duration_sec / 60),
            label: state.label || '专注时段',
            todo_id: state.todo_id
          })
          break
        }

        case 'get_focus_summary': {
          if (!this.focusService) {
            output = JSON.stringify({ error: '专注服务不可用' })
            break
          }
          output = JSON.stringify({
            current: this.focusService.getState(),
            today: this.focusService.getTodaySummary()
          })
          break
        }

        case 'browser_delete_watch': {
          const policy = this.checkBrowserPolicy('watch')
          if (policy.error) {
            output = JSON.stringify({ error: policy.error })
            break
          }
          const id = String(args.id ?? '')
          const existing = this.browserBridge!.listWatches().find((w) => w.id === id)
          if (!existing) {
            output = JSON.stringify({ error: '未找到该网页监控任务' })
            break
          }
          const confirmation: PendingConfirmation = {
            id: crypto.randomUUID(),
            tool: 'browser_delete_watch',
            entity_id: existing.id,
            title: `删除网页监控：${existing.name}`,
            before: {
              名称: existing.name,
              网址: existing.url,
              模式: existing.mode === 'keyword' ? `关键词「${existing.keyword}」` : '页面内容变化'
            },
            after: { 操作: '永久删除网页监控任务' },
            payload: { id: existing.id },
            status: 'pending'
          }
          ctx.pendingConfirmations.push(confirmation)
          confirmed = 0
          output = JSON.stringify({
            status: 'pending_user_confirmation',
            message: '已向用户展示网页监控删除二次确认卡片，等待用户确认后执行。'
          })
          break
        }

        default:
          output = JSON.stringify({ error: `不支持的工具：${name}` })
      }
    } catch (err) {
      output = JSON.stringify({ error: err instanceof Error ? err.message : String(err) })
    }

    const finalOutput = truncateToolOutput(output)
    this.database.db
      .prepare(
        `INSERT INTO ai_logs (id, message_id, tool, arguments, result_summary, confirmed, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        ctx.messageId,
        name,
        rawArgs || '{}',
        finalOutput.slice(0, 400),
        confirmed,
        Date.now()
      )

    return finalOutput
  }
}
