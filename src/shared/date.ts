import type { RepeatRule } from './types'

export function formatLocalDate(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function formatLocalTime(date: Date = new Date()): string {
  const h = String(date.getHours()).padStart(2, '0')
  const m = String(date.getMinutes()).padStart(2, '0')
  return `${h}:${m}`
}

export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(dateStr: string, days: number): string {
  const dt = parseLocalDate(dateStr)
  dt.setDate(dt.getDate() + days)
  return formatLocalDate(dt)
}

export function getWeekdayZh(date: Date = new Date()): string {
  const names = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  return names[date.getDay()]
}

export function computeNextDueDate(currentDueDate: string, rule: RepeatRule): string {
  const base = parseLocalDate(currentDueDate)
  if (rule.frequency === 'daily') {
    base.setDate(base.getDate() + 1)
    return formatLocalDate(base)
  }

  if (rule.frequency === 'weekly') {
    const validDays = [...new Set(rule.daysOfWeek.filter((d) => d >= 0 && d <= 6))].sort((a, b) => a - b)
    if (validDays.length === 0) {
      base.setDate(base.getDate() + 7)
      return formatLocalDate(base)
    }
    for (let offset = 1; offset <= 7; offset++) {
      const candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset)
      if (validDays.includes(candidate.getDay())) {
        return formatLocalDate(candidate)
      }
    }
  }

  if (rule.frequency === 'monthly') {
    const targetDay = Math.max(1, Math.min(31, rule.dayOfMonth))
    const nextYear = base.getMonth() === 11 ? base.getFullYear() + 1 : base.getFullYear()
    const nextMonth = (base.getMonth() + 1) % 12 // 0-indexed
    const daysInNextMonth = new Date(nextYear, nextMonth + 1, 0).getDate()
    const clampedDay = Math.min(targetDay, daysInNextMonth)
    return formatLocalDate(new Date(nextYear, nextMonth, clampedDay))
  }

  return addDays(currentDueDate, 1)
}

export function extractHashtags(content: string): string[] {
  const tags = new Set<string>()
  const regex = /(?:^|\s)#([\p{L}\p{N}_\-/]{1,30})/gu
  let match: RegExpExecArray | null
  while ((match = regex.exec(content)) !== null) {
    tags.add(match[1])
  }
  return Array.from(tags)
}

export function isTimeInRange(nowHHmm: string, startHHmm: string, endHHmm: string): boolean {
  if (startHHmm === endHHmm) return false
  if (startHHmm < endHHmm) {
    return nowHHmm >= startHHmm && nowHHmm < endHHmm
  }
  // Spans midnight (e.g. 22:00 - 08:00)
  return nowHHmm >= startHHmm || nowHHmm < endHHmm
}

export function getChineseLunarMonthDay(
  date: Date
): { month: number; day: number; isLeap: boolean } | null {
  try {
    const parts = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
      month: 'numeric',
      day: 'numeric'
    }).formatToParts(date)
    const monthPart = parts.find((p) => p.type === 'month')?.value ?? ''
    const dayPart = parts.find((p) => p.type === 'day')?.value ?? ''

    const monthMap: Record<string, number> = {
      '正月': 1, '一月': 1, '二月': 2, '三月': 3, '四月': 4, '五月': 5, '六月': 6,
      '七月': 7, '八月': 8, '九月': 9, '十月': 10, '十一月': 11, '冬月': 11, '十二月': 12, '腊月': 12
    }
    const isLeap = monthPart.startsWith('闰')
    const cleanMonth = monthPart.replace(/^闰/, '')
    const month = monthMap[cleanMonth] ?? parseInt(cleanMonth, 10)
    const day = parseInt(dayPart, 10)
    if (!Number.isFinite(month) || !Number.isFinite(day)) return null
    return { month, day, isLeap }
  } catch {
    return null
  }
}

export function getChineseLunarDayLabel(date: Date): string {
  const lunar = getChineseLunarMonthDay(date)
  if (!lunar) return ''
  const monthNames = ['', '正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月']
  const dayNames = [
    '',
    '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
    '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
    '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'
  ]
  if (lunar.day === 1) {
    const base = monthNames[lunar.month] || '初一'
    return lunar.isLeap ? `闰${base}` : base
  }
  return dayNames[lunar.day] || ''
}

export function getTodayHolidayName(date: Date, birthdayMMDD?: string): string | null {
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const solarKey = `${mm}-${dd}`

  if (birthdayMMDD && birthdayMMDD.trim() === solarKey) {
    return '生日'
  }

  const solarHolidays: Record<string, string> = {
    '01-01': '元旦',
    '04-04': '清明',
    '04-05': '清明',
    '05-01': '劳动节',
    '10-01': '国庆',
    '12-25': '圣诞'
  }
  if (solarKey === '04-04' || solarKey === '04-05') {
    // Simple Qingming check: April 4 on leap years (and 2024/2025/2028), April 5 otherwise
    const y = date.getFullYear()
    const qmDay = y % 4 === 0 || y % 4 === 1 ? '04-04' : '04-05'
    if (solarKey === qmDay) return '清明'
  } else if (solarHolidays[solarKey]) {
    return solarHolidays[solarKey]
  }

  // Check New Year's Eve (tomorrow is Lunar 1-1, non-leap)
  const tomorrow = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)
  const tomorrowLunar = getChineseLunarMonthDay(tomorrow)
  if (tomorrowLunar && !tomorrowLunar.isLeap && tomorrowLunar.month === 1 && tomorrowLunar.day === 1) {
    return '除夕'
  }

  const todayLunar = getChineseLunarMonthDay(date)
  if (todayLunar && !todayLunar.isLeap) {
    const lunarKey = `${todayLunar.month}-${todayLunar.day}`
    const lunarHolidays: Record<string, string> = {
      '1-1': '春节',
      '1-15': '元宵',
      '5-5': '端午',
      '7-7': '七夕',
      '8-15': '中秋',
      '9-9': '重阳'
    }
    if (lunarHolidays[lunarKey]) return lunarHolidays[lunarKey]
  }

  return null
}
