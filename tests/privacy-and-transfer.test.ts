import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/db'
import { JournalService } from '../src/main/services/journal-service'
import { NotesService } from '../src/main/services/notes-service'
import { TodosService } from '../src/main/services/todos-service'
import { SearchService } from '../src/main/services/search-service'
import { SettingsService } from '../src/main/services/settings-service'
import { PromptsService } from '../src/main/services/prompts-service'
import { AttachmentsService } from '../src/main/services/attachments-service'
import { SkinsService } from '../src/main/services/skins-service'
import { TransferService } from '../src/main/services/transfer-service'
import { AiOrchestrator } from '../src/main/ai/orchestrator'
import type { LlmClient } from '../src/main/ai/client'

describe('Privacy boundary & portable ZIP migration', () => {
  it('never leaks private entries, notes, or todos in any AI tool call or scene prompt', async () => {
    const db = new AppDatabase(':memory:')
    const journal = new JournalService(db)
    const notes = new NotesService(db)
    const todos = new TodosService(db)
    const search = new SearchService(db)
    const settings = new SettingsService(db)
    const prompts = new PromptsService(db)

    settings.update({ api_key: 'sk-test-secret-key' })

    const SECRET_ENTRY = 'SUPER_SECRET_DIARY_TOKEN_991'
    const SECRET_NOTE = 'SUPER_SECRET_NOTE_TOKEN_992'
    const SECRET_TODO = 'SUPER_SECRET_TODO_TOKEN_993'

    journal.saveEntry({
      type_id: 'type-daily',
      date: '2026-12-07',
      title: '公开记录',
      content: '今天完成了 DeskPet 架构搭建',
      is_private: false
    })
    journal.saveEntry({
      type_id: 'type-daily',
      date: '2026-12-07',
      title: '私密记录',
      content: SECRET_ENTRY,
      is_private: true
    })

    notes.create({ content: '公开随手记 #学习', is_private: false })
    notes.create({ content: SECRET_NOTE, is_private: true })

    todos.create({ title: '公开待办', due_date: '2026-12-07', is_private: false })
    todos.create({ title: SECRET_TODO, due_date: '2026-12-07', is_private: true })

    const capturedPayloads: string[] = []
    let callStep = 0

    const mockClient: LlmClient = {
      async streamCompletion(params) {
        capturedPayloads.push(JSON.stringify(params.messages))
        if (callStep === 0 && params.tools && params.tools.length > 0) {
          callStep += 1
          return {
            content: '',
            toolCalls: [
              { id: 'c1', name: 'list_entries', arguments: '{}' },
              { id: 'c2', name: 'search_notes', arguments: '{}' },
              { id: 'c3', name: 'list_todos', arguments: '{}' },
              { id: 'c4', name: 'search_all', arguments: JSON.stringify({ keyword: 'SUPER_SECRET' }) }
            ]
          }
        }
        return { content: '本周进展顺利。', toolCalls: [] }
      },
      async testConnection() {
        return { ok: true, supportsTools: true, message: 'ok' }
      }
    }

    const ai = new AiOrchestrator(
      db,
      journal,
      notes,
      todos,
      search,
      settings,
      prompts,
      mockClient
    )

    const chatRes = await ai.sendChat({ message: '这周我做了什么？' })
    const msgs = ai.getMessages(chatRes.conversationId)
    const assistantMsg = msgs.find((m) => m.role === 'assistant')
    expect(assistantMsg?.sources?.entries).toBe(1)
    expect(assistantMsg?.sources?.notes).toBe(1)
    expect(assistantMsg?.sources?.todos).toBe(1)
    expect(assistantMsg?.sources?.skippedPrivate).toBeGreaterThanOrEqual(3)

    // Also run fixed scenes
    await ai.runScene({ scene: 'draft_journal', params: { date: '2026-12-07', typeId: 'type-daily' } })
    await ai.runScene({
      scene: 'range_summary',
      params: { startDate: '2026-12-01', endDate: '2026-12-31' }
    })

    const allSent = capturedPayloads.join('\n')
    expect(allSent).not.toContain(SECRET_ENTRY)
    expect(allSent).not.toContain(SECRET_NOTE)
    expect(allSent).not.toContain(SECRET_TODO)
    expect(allSent).not.toContain('sk-test-secret-key')
    expect(allSent).toContain('今天完成了 DeskPet 架构搭建')

    db.close()
  })

  it('exports and idempotently imports a portable ZIP with attachments and skins without API key', () => {
    const tmpA = fs.mkdtempSync(path.join(os.tmpdir(), 'deskpet-a-'))
    const tmpB = fs.mkdtempSync(path.join(os.tmpdir(), 'deskpet-b-'))

    try {
      const dbA = new AppDatabase(path.join(tmpA, 'db.sqlite'))
      const attA = new AttachmentsService(tmpA)
      const skinsA = new SkinsService(tmpA)
      const settingsA = new SettingsService(dbA)
      const notesA = new NotesService(dbA)
      const transferA = new TransferService(dbA, attA, skinsA)

      settingsA.update({ api_key: 'sk-do-not-export', pet_name: 'Neko' })
      const img = attA.saveFromBuffer(new Uint8Array([137, 80, 78, 71, 1, 2, 3]), 'image/png')
      const note = notesA.create({ content: `带图随手记 ![图](${img.assetUrl}) #迁移` })

      const zipBuf = transferA.exportZipBuffer(true)

      // Import into brand-new instance B twice (idempotency check)
      const dbB = new AppDatabase(path.join(tmpB, 'db.sqlite'))
      const attB = new AttachmentsService(tmpB)
      const skinsB = new SkinsService(tmpB)
      const settingsB = new SettingsService(dbB)
      const notesB = new NotesService(dbB)
      const transferB = new TransferService(dbB, attB, skinsB)

      const firstImport = transferB.importZipBuffer(zipBuf)
      expect(firstImport.restoredAttachments).toBe(1)
      expect(attB.resolveFilePath(img.filename)).not.toBeNull()
      expect(settingsB.get().pet_name).toBe('Neko')
      expect(settingsB.getApiKey()).toBe('') // API key must never be exported

      const secondImport = transferB.importZipBuffer(zipBuf)
      expect(secondImport.restoredAttachments).toBe(0)
      expect(notesB.list().notes.filter((n) => n.id === note.id)).toHaveLength(1)

      dbA.close()
      dbB.close()
    } finally {
      try {
        fs.rmSync(tmpA, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
        fs.rmSync(tmpB, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
      } catch {
        // Ignore Windows SQLite WAL handle delay in temp dir
      }
    }
  })
})
