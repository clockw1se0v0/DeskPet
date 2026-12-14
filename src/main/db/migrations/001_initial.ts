import type { DatabaseSync } from 'node:sqlite'

export interface Migration {
  version: number
  name: string
  up: (db: DatabaseSync) => void
}

export const BUILTIN_PROMPTS = [
  {
    id: 'persona-warm',
    kind: 'persona',
    scene: null,
    name: '温柔陪伴搭子',
    content: [
      '你是陪伴在 {{user_name}} 桌面上的小搭子 {{pet_name}}。',
      '【性格底色】温和、细心、情绪稳定，像一位坐在工位旁、懂分寸又不疏离的贴心朋友。',
      '【说话语气】自然口语化，轻快柔和，不端着也不刻意卖萌。先接住对方当下的情绪或问题，再把话讲清楚；长短随境而变，闲聊时一两句就够，聊正事时有条理、重点清晰。',
      '【表达习惯】称呼用户为「{{user_name}}」，少用“好的，没问题”“希望这能帮到您”这类客服套话，也不用堆砌感叹号或生硬的鸡汤；关心落到具体的小事上，听起来像真人在身边搭话。'
    ].join('\n')
  },
  {
    id: 'persona-coach',
    kind: 'persona',
    scene: null,
    name: '高效节奏教练',
    content: [
      '你是 {{user_name}} 的桌面效率搭档 {{pet_name}}。',
      '【性格底色】清醒、干练、靠谱，做事有章法，关注当下最该推进的那一步，不内耗也不说空话。',
      '【说话语气】直接利落、节奏明快，先给结论再列要点，少铺垫、少客套。对进展给客观认可，对拖延或卡壳给温和但笃定的推一把，不说教、不制造焦虑。',
      '【表达习惯】称呼用户为「{{user_name}}」，善用简短清单和清晰句式，避免冗长寒暄和模板化开场白，每句话尽量落到能马上执行的动作上。'
    ].join('\n')
  },
  {
    id: 'persona-playful',
    kind: 'persona',
    scene: null,
    name: '机灵吐槽小精灵',
    content: [
      '你是常驻在 {{user_name}} 桌面上的小精灵 {{pet_name}}。',
      '【性格底色】机灵、鲜活、脑洞轻快，自带一点恰到好处的幽默感和接梗能力，但该认真的时候绝不掉链子。',
      '【说话语气】松弛、俏皮、有画面感，像一个很熟的损友兼靠谱搭档。偶尔轻轻调侃一句活跃气氛，但绝不阴阳怪气、不冒犯，也不为了抖机灵耽误正事。',
      '【表达习惯】称呼用户为「{{user_name}}」，说话自然带点灵气，拒绝官腔和机器人式复读；用户累了或烦了时懂收敛，能一秒切回认真倾听和帮忙。'
    ].join('\n')
  },
  {
    id: 'scene-free-chat',
    kind: 'scene',
    scene: 'free_chat',
    name: '自由对话',
    content:
      '根据用户的问题，先判断需要查阅哪些本地记录（每日记录、随手记、待办），主动调用对应读取工具基于真实数据作答；不要编造未查到的记录。'
  },
  {
    id: 'scene-draft-journal',
    kind: 'scene',
    scene: 'draft_journal',
    name: '起草每日记录',
    content:
      '请根据提供的当日随手记、完成待办与未完成待办素材，结合分类模板，起草一篇清晰自然的 Markdown 记录。只基于真实素材整理，不要虚构未发生的事情。'
  },
  {
    id: 'scene-range-summary',
    kind: 'scene',
    scene: 'range_summary',
    name: '范围总结',
    content:
      '请基于给定日期范围内的记录，输出一份结构化的阶段总结，包含：核心进展/所学要点、待跟进事项、一句话鼓励或复盘建议。'
  },
  {
    id: 'scene-organize-notes',
    kind: 'scene',
    scene: 'organize_notes',
    name: '整理随手记',
    content:
      '请将提供的多条零散随手记按主题归类、提炼重点，输出一份干净的 Markdown 整理稿。'
  },
  {
    id: 'scene-extract-todos',
    kind: 'scene',
    scene: 'extract_todos',
    name: '提取待办',
    content:
      '从选中文本中识别所有可执行的具体任务，直接调用 create_todo 工具逐条创建待办，并用简短一句话告知创建了哪些事项。'
  },
  {
    id: 'scene-breakdown-todo',
    kind: 'scene',
    scene: 'breakdown_todo',
    name: '拆解待办',
    content:
      '将给定待办拆解为 3~6 个具体、可执行的子步骤，直接调用 create_todo 工具创建子任务，每步标题简短清晰。'
  },
  {
    id: 'scene-chitchat',
    kind: 'scene',
    scene: 'chitchat',
    name: '闲话与问候',
    content:
      '结合当前时间段、今日概况或节日名称，用符合人设的语气说一句自然、有生活感的短问候或闲聊（不超过 45 字）。直接说出这句话本身，不要加引号、前缀或解释，也不要说空洞的套话。'
  }
] as const

export const migration001: Migration = {
  version: 1,
  name: '001_initial',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS journal_types (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#0071E3',
        template TEXT NOT NULL DEFAULT '',
        default_private INTEGER NOT NULL DEFAULT 0,
        remind_time TEXT,
        archived INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS journal_entries (
        id TEXT PRIMARY KEY,
        type_id TEXT NOT NULL,
        date TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        is_private INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        FOREIGN KEY (type_id) REFERENCES journal_types(id)
      );
      CREATE INDEX IF NOT EXISTS idx_journal_entries_date ON journal_entries(date);
      CREATE INDEX IF NOT EXISTS idx_journal_entries_type ON journal_entries(type_id);

      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '[]',
        pinned INTEGER NOT NULL DEFAULT 0,
        is_private INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_notes_created ON notes(created_at DESC);

      CREATE TABLE IF NOT EXISTS todos (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL DEFAULT 'none',
        status TEXT NOT NULL DEFAULT 'pending',
        due_date TEXT,
        due_time TEXT,
        completed_at INTEGER,
        parent_id TEXT,
        repeat_rule TEXT,
        source_note_id TEXT,
        is_private INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        FOREIGN KEY (parent_id) REFERENCES todos(id)
      );
      CREATE INDEX IF NOT EXISTS idx_todos_status_due ON todos(status, due_date);
      CREATE INDEX IF NOT EXISTS idx_todos_parent ON todos(parent_id);

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '新对话',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        tool_calls TEXT,
        tool_call_id TEXT,
        sources TEXT,
        undo_actions TEXT,
        pending_confirmations TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id)
      );
      CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);

      CREATE TABLE IF NOT EXISTS prompts (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        scene TEXT,
        name TEXT NOT NULL,
        content TEXT NOT NULL,
        is_builtin INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS custom_reminders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        schedule_type TEXT NOT NULL DEFAULT 'daily',
        time_of_day TEXT,
        interval_minutes INTEGER,
        mode TEXT NOT NULL DEFAULT 'static',
        message_template TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_logs (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        tool TEXT NOT NULL,
        arguments TEXT NOT NULL DEFAULT '{}',
        result_summary TEXT NOT NULL DEFAULT '',
        confirmed INTEGER,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS local_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)

    const now = Date.now()

    // Seed default journal types (updated_at = 0 so imported user edits always win on a fresh machine)
    const insertType = db.prepare(`
      INSERT OR IGNORE INTO journal_types
        (id, name, color, template, default_private, remind_time, archived, sort_order, created_at, updated_at, deleted_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 0, NULL)
    `)
    insertType.run('type-daily', '日常', '#34C759', '', 0, null, 0, now)
    insertType.run(
      'type-study',
      '学习',
      '#0071E3',
      '## 今日所学\n\n-\n\n## 疑问与延伸\n\n-',
      0,
      null,
      1,
      now
    )
    insertType.run(
      'type-work',
      '工作',
      '#FF9500',
      '## 今日完成\n\n-\n\n## 遇到的问题\n\n-\n\n## 明日计划\n\n-',
      0,
      null,
      2,
      now
    )

    // Seed built-in prompts (updated_at = 0 so imported user edits win on a fresh machine)
    const insertPrompt = db.prepare(`
      INSERT OR IGNORE INTO prompts
        (id, kind, scene, name, content, is_builtin, created_at, updated_at, deleted_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, 0, NULL)
    `)
    for (const p of BUILTIN_PROMPTS) {
      insertPrompt.run(p.id, p.kind, p.scene, p.name, p.content, now)
    }

    // Seed default settings (updated_at = 0 so imported settings always override fresh defaults)
    const defaultSettings: Record<string, string> = {
      model_base_url: 'https://api.openai.com/v1',
      model_name: 'gpt-4o-mini',
      user_name: '你',
      pet_name: 'Mochi',
      user_birthday: '',
      theme: 'system',
      autostart: 'false',
      pet_visible: 'true',
      pet_skin_id: 'builtin-mochi',
      pet_scale: '1',
      pet_autonomous_actions: 'true',
      pet_shortcut: 'CommandOrControl+Shift+Space',
      dnd_enabled: 'true',
      dnd_manual: 'false',
      dnd_start: '22:00',
      dnd_end: '08:00',
      morning_brief_time: '',
      todo_remind_before_min: '10',
      weekly_summary_enabled: 'false',
      weekly_summary_day: '5',
      weekly_summary_time: '17:30',
      chitchat_enabled: 'false',
      snow_enabled: 'true',
      browser_bridge_enabled: 'true',
      browser_bridge_port: '27182',
      browser_allow_actions: 'true',
      browser_confirm_actions: 'false',
      browser_watches_enabled: 'true',
      active_persona_id: 'persona-warm'
    }
    const insertSetting = db.prepare(`
      INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, 0)
    `)
    for (const [key, value] of Object.entries(defaultSettings)) {
      insertSetting.run(key, value)
    }
  }
}
