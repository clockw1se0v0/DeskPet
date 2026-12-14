import fs from 'node:fs'
import path from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { AppDatabase } from '../db'
import type { AttachmentsService } from './attachments-service'
import type { SkinsService } from './skins-service'
import type { TransferImportResult } from '@shared/ipc-contract'

const EXPORT_TABLES = [
  'journal_types',
  'journal_entries',
  'notes',
  'todos',
  'conversations',
  'messages',
  'prompts',
  'custom_reminders',
  'memories',
  'settings'
] as const

type ExportTable = (typeof EXPORT_TABLES)[number]

interface ExportPayload {
  schema_version: number
  exported_at: number
  tables: Record<ExportTable, Array<Record<string, unknown>>>
  browser_watches?: unknown[]
}

function collectFilesRecursive(baseDir: string, currentDir: string, out: Record<string, Uint8Array>, prefix: string): void {
  if (!fs.existsSync(currentDir)) return
  for (const name of fs.readdirSync(currentDir)) {
    const full = path.join(currentDir, name)
    const stat = fs.statSync(full)
    if (stat.isDirectory()) {
      collectFilesRecursive(baseDir, full, out, prefix)
    } else {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/')
      out[`${prefix}/${rel}`] = new Uint8Array(fs.readFileSync(full))
    }
  }
}

export class TransferService {
  constructor(
    private readonly database: AppDatabase,
    private readonly attachmentsService: AttachmentsService,
    private readonly skinsService: SkinsService,
    private readonly onChanged?: (scope: 'all') => void
  ) {}

  public buildExportPayload(): ExportPayload {
    const tables = {} as Record<ExportTable, Array<Record<string, unknown>>>
    for (const table of EXPORT_TABLES) {
      tables[table] = this.database.db
        .prepare(`SELECT * FROM ${table}`)
        .all() as Array<Record<string, unknown>>
    }
    let browserWatches: unknown[] | undefined
    const rawWatches = this.database.getLocalState('browser_page_watches_v1')
    if (rawWatches) {
      try {
        const parsed = JSON.parse(rawWatches)
        if (Array.isArray(parsed)) browserWatches = parsed
      } catch {
        // ignore
      }
    }
    return {
      schema_version: 3,
      exported_at: Date.now(),
      tables,
      browser_watches: browserWatches
    }
  }

  public exportZipBuffer(includeSkins = true): Uint8Array {
    const payload = this.buildExportPayload()
    const zipEntries: Record<string, Uint8Array> = {
      'data.json': strToU8(JSON.stringify(payload, null, 2))
    }

    collectFilesRecursive(
      this.attachmentsService.attachmentsDir,
      this.attachmentsService.attachmentsDir,
      zipEntries,
      'attachments'
    )

    if (includeSkins) {
      collectFilesRecursive(
        this.skinsService.skinsDir,
        this.skinsService.skinsDir,
        zipEntries,
        'skins'
      )
    }

    return zipSync(zipEntries, { level: 6 })
  }

  public importZipBuffer(zipBytes: Uint8Array): TransferImportResult {
    const entries = unzipSync(zipBytes)
    if (!entries['data.json']) {
      throw new Error('无效的迁移包：缺少 data.json')
    }
    const payload = JSON.parse(strFromU8(entries['data.json'])) as ExportPayload
    if (!payload.tables) {
      throw new Error('无效的迁移包：data.json 格式不正确')
    }

    const mergedCounts: Record<string, number> = {}

    // Temporarily disable FK checks during LWW merge so parent/child ordering never fails
    this.database.db.exec('PRAGMA foreign_keys = OFF;')
    try {
      this.database.transaction(() => {
        for (const table of EXPORT_TABLES) {
          const rows = payload.tables[table]
          if (!Array.isArray(rows) || rows.length === 0) {
            mergedCounts[table] = 0
            continue
          }
          let merged = 0
          const pk = table === 'settings' ? 'key' : 'id'

          const tableInfo = this.database.db
            .prepare(`PRAGMA table_info(${table})`)
            .all() as Array<{ name: string }>
          const validCols = new Set(tableInfo.map((c) => c.name))

          for (const row of rows) {
            const pkVal = row[pk]
            if (typeof pkVal !== 'string') continue
            const incomingUpdated = Number(row.updated_at ?? 0)
            const existing = this.database.db
              .prepare(`SELECT updated_at FROM ${table} WHERE ${pk} = ?`)
              .get(pkVal) as { updated_at: number } | undefined

            if (!existing || incomingUpdated > existing.updated_at) {
              const cols = Object.keys(row).filter((c) => validCols.has(c))
              if (cols.length === 0 || !cols.includes(pk)) continue
              const placeholders = cols.map(() => '?').join(', ')
              const updateCols = cols.filter((c) => c !== pk)
              const conflictClause =
                updateCols.length > 0
                  ? `DO UPDATE SET ${updateCols.map((c) => `"${c}" = excluded."${c}"`).join(', ')}`
                  : 'DO NOTHING'
              const values = cols.map((c) => {
                const v = row[c]
                return v === undefined ? null : (v as string | number | null)
              })
              this.database.db
                .prepare(
                  `INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders})
                   ON CONFLICT("${pk}") ${conflictClause}`
                )
                .run(...values)
              merged += 1
            }
          }
          mergedCounts[table] = merged
        }
        if (Array.isArray(payload.browser_watches) && payload.browser_watches.length > 0) {
          let existingWatches: Array<Record<string, unknown>> = []
          const rawExisting = this.database.getLocalState('browser_page_watches_v1')
          if (rawExisting) {
            try {
              const parsed = JSON.parse(rawExisting)
              if (Array.isArray(parsed)) existingWatches = parsed as Array<Record<string, unknown>>
            } catch {
              // ignore
            }
          }
          const byId = new Map<string, Record<string, unknown>>()
          for (const w of existingWatches) {
            if (typeof w.id === 'string') byId.set(w.id, w)
          }
          for (const w of payload.browser_watches as Array<Record<string, unknown>>) {
            if (typeof w?.id !== 'string') continue
            const cur = byId.get(w.id)
            if (!cur || Number(w.updated_at ?? 0) > Number(cur.updated_at ?? 0)) {
              byId.set(w.id, w)
            }
          }
          this.database.setLocalState('browser_page_watches_v1', JSON.stringify([...byId.values()]))
        }
      })
    } finally {
      this.database.db.exec('PRAGMA foreign_keys = ON;')
    }

    // Restore attachments
    let restoredAttachments = 0
    let restoredSkins = 0
    for (const [key, data] of Object.entries(entries)) {
      if (key.startsWith('attachments/') && !key.endsWith('/')) {
        const safeName = path.basename(key)
        if (!safeName || safeName === '.' || safeName === '..') continue
        const target = path.join(this.attachmentsService.attachmentsDir, safeName)
        if (!fs.existsSync(target)) {
          fs.writeFileSync(target, data)
          restoredAttachments += 1
        }
      } else if (key.startsWith('skins/') && !key.endsWith('/')) {
        const rel = key.slice('skins/'.length)
        const normalized = path.normalize(rel).replace(/^(\.\.[/\\])+/, '')
        if (!normalized || normalized === '.' || normalized === '..' || path.isAbsolute(normalized)) continue
        const skinsRoot = path.resolve(this.skinsService.skinsDir)
        const target = path.resolve(skinsRoot, normalized)
        if (!target.startsWith(skinsRoot + path.sep)) continue
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, data)
        restoredSkins += 1
      }
    }

    this.onChanged?.('all')
    return {
      mergedCounts,
      restoredAttachments,
      restoredSkins
    }
  }
}
