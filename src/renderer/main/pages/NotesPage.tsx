import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CheckSquare,
  FileText,
  ImagePlus,
  Pencil,
  Pin,
  Sparkles,
  Tag,
  Trash2
} from 'lucide-react'
import { formatLocalDate } from '@shared/date'
import type { JournalType, Note } from '@shared/types'
import { MarkdownView } from '@renderer/shared/MarkdownView'
import { ConfirmDialog } from '@renderer/shared/ConfirmDialog'
import {
  RichMarkdownEditor,
  type RichMarkdownEditorHandle
} from '@renderer/shared/RichMarkdownEditor'

export function NotesPage({
  refreshKey,
  onJumpToJournal
}: {
  refreshKey: number
  onJumpToJournal?: (date: string, entryId: string) => void
}) {
  const [notes, setNotes] = useState<Note[]>([])
  const [tags, setTags] = useState<Array<{ tag: string; count: number }>>([])
  const [types, setTypes] = useState<JournalType[]>([])
  const [selectedTag, setSelectedTag] = useState<string | undefined>(undefined)

  const [composer, setComposer] = useState('')
  const composerRef = useRef<RichMarkdownEditorHandle | null>(null)
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const [editingNoteContent, setEditingNoteContent] = useState('')
  const [pendingDeleteNoteId, setPendingDeleteNoteId] = useState<string | null>(null)
  const [appendMenuNoteId, setAppendMenuNoteId] = useState<string | null>(null)
  const [aiResult, setAiResult] = useState<string | null>(null)
  const [aiBusy, setAiBusy] = useState(false)
  const [toast, setToast] = useState<{
    message: string
    actionLabel?: string
    onAction?: () => void
  } | null>(null)
  const toastTimerRef = useRef<number | null>(null)

  const showToast = (msg: string, action?: { label: string; onClick: () => void }) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    setToast({ message: msg, actionLabel: action?.label, onAction: action?.onClick })
    toastTimerRef.current = window.setTimeout(
      () => setToast(null),
      action ? 4800 : 2400
    )
  }

  useEffect(() => {
    if (!appendMenuNoteId) return
    const close = () => setAppendMenuNoteId(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [appendMenuNoteId])

  const load = useCallback(async () => {
    const [nList, tList, jTypes] = await Promise.all([
      window.deskPet.notes.list({ tag: selectedTag, limit: 80 }),
      window.deskPet.notes.listTags(),
      window.deskPet.journal.listTypes(false)
    ])
    setNotes(nList)
    setTags(tList)
    setTypes(jTypes)
    if (selectedTag && !tList.some((t) => t.tag === selectedTag)) {
      setSelectedTag(undefined)
    }
  }, [selectedTag])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const submitNote = async () => {
    if (!composer.trim()) return
    await window.deskPet.notes.create({ content: composer.trim() })
    setComposer('')
    await load()
  }

  const handleOrganize = async () => {
    setAiBusy(true)
    try {
      const res = await window.deskPet.ai.runScene({
        scene: 'organize_notes',
        params: { noteIds: notes.slice(0, 30).map((n) => n.id) }
      })
      setAiResult(res.text)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI 整理失败')
    } finally {
      setAiBusy(false)
    }
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <header
        className="px-6 py-4 border-b flex items-center justify-between shrink-0"
        style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-surface)' }}
      >
        <h1 className="text-[18px] font-semibold tracking-tight">随手记</h1>
        <button
          disabled={aiBusy || notes.length === 0}
          onClick={() => void handleOrganize()}
          className="btn-press flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border disabled:opacity-50"
          style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
        >
          <Sparkles size={13} style={{ color: 'var(--accent)' }} />
          {aiBusy ? '整理中...' : 'AI 归类整理'}
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-6 max-w-4xl w-full mx-auto space-y-5">
        {/* Quick composer */}
        <div
          className="rounded-2xl border p-4"
          style={{
            background: 'var(--bg-surface)',
            borderColor: 'var(--border-hairline)',
            boxShadow: 'var(--shadow-sm)'
          }}
        >
          <RichMarkdownEditor
            ref={composerRef}
            value={composer}
            onChange={setComposer}
            onEnterSubmit={() => void submitNote()}
            onPasteImage={async (buf, mime) => {
              const saved = await window.deskPet.attachments.saveFromBuffer(buf, mime)
              showToast('已插入截图')
              return saved
            }}
            minHeight="68px"
            placeholder="记下此刻的想法、知识点或待整理片段... 回车保存，Shift+Enter 换行，支持 #标签 和原位粘贴截图"
          />
          <div className="flex items-center justify-between pt-2 border-t mt-2" style={{ borderColor: 'var(--border-hairline)' }}>
            <div className="flex items-center gap-2">
              <button
                onClick={async () => {
                  const saved = await window.deskPet.attachments.pickAndSaveImage()
                  if (saved) composerRef.current?.insertImage(saved.assetUrl, '图片')
                }}
                className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                title="插入图片"
              >
                <ImagePlus size={15} />
              </button>
            </div>
            <button
              onClick={() => void submitNote()}
              className="btn-press px-4 py-1.5 rounded-xl text-xs font-medium text-white"
              style={{ background: 'var(--accent)' }}
            >
              保存随手记
            </button>
          </div>
        </div>

        {/* Tag filter bar */}
        {tags.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              onClick={() => setSelectedTag(undefined)}
              className="btn-press px-2.5 py-1 rounded-full text-xs font-medium"
              style={{
                background: !selectedTag ? 'var(--accent)' : 'var(--bg-subtle)',
                color: !selectedTag ? '#FFF' : 'var(--text-secondary)'
              }}
            >
              全部
            </button>
            {tags.map((t) => (
              <button
                key={t.tag}
                onClick={() => setSelectedTag(selectedTag === t.tag ? undefined : t.tag)}
                className="btn-press flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium tabular-nums"
                style={{
                  background: selectedTag === t.tag ? 'var(--accent)' : 'var(--bg-subtle)',
                  color: selectedTag === t.tag ? '#FFF' : 'var(--text-secondary)'
                }}
              >
                <Tag size={11} />#{t.tag} ({t.count})
              </button>
            ))}
          </div>
        )}

        {/* Notes list */}
        <div className="space-y-3">
          {notes.map((note) => (
            <article
              key={note.id}
              className="rounded-2xl border p-4"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
            >
              <div className="flex items-center justify-between text-[11px] mb-2" style={{ color: 'var(--text-tertiary)' }}>
                <span className="tabular-nums">
                  {new Date(note.created_at).toLocaleString('zh-CN', { hour12: false })}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => {
                      if (editingNoteId === note.id) {
                        setEditingNoteId(null)
                      } else {
                        setEditingNoteId(note.id)
                        setEditingNoteContent(note.content)
                      }
                    }}
                    className="btn-press p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                    title="编辑随手记"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    onClick={() => void window.deskPet.notes.update({ id: note.id, pinned: !note.pinned }).then(load)}
                    className="btn-press p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                    style={{ color: note.pinned ? 'var(--accent)' : undefined }}
                    title={note.pinned ? '取消置顶' : '置顶'}
                  >
                    <Pin size={13} />
                  </button>
                  <button
                    onClick={async () => {
                      await window.deskPet.notes.convertToTodo(note.id)
                      showToast('已转为待办')
                    }}
                    className="btn-press flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                    title="转为待办"
                  >
                    <CheckSquare size={12} /> 转待办
                  </button>
                  {types.length > 0 && (
                    <div className="relative" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() =>
                          setAppendMenuNoteId(appendMenuNoteId === note.id ? null : note.id)
                        }
                        className="btn-press flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                        title="选择分类并追加到今日记录"
                      >
                        <FileText size={12} /> 追加到今日
                      </button>
                      {appendMenuNoteId === note.id && (
                        <div
                          className="absolute right-0 mt-1 w-36 rounded-xl border p-1 z-30"
                          style={{
                            background: 'var(--bg-surface)',
                            borderColor: 'var(--border-strong)',
                            boxShadow: 'var(--shadow-md)'
                          }}
                        >
                          <div
                            className="px-2 py-1 text-[10px]"
                            style={{ color: 'var(--text-tertiary)' }}
                          >
                            选择追加到哪个分类
                          </div>
                          {types.map((t) => (
                            <button
                              key={t.id}
                              onClick={async () => {
                                setAppendMenuNoteId(null)
                                const entry = await window.deskPet.notes.appendToJournal(
                                  note.id,
                                  formatLocalDate(new Date()),
                                  t.id
                                )
                                showToast(
                                  `已追加到今日「${t.name}」`,
                                  onJumpToJournal
                                    ? {
                                        label: '去查看',
                                        onClick: () => {
                                          setToast(null)
                                          onJumpToJournal(entry.date, entry.id)
                                        }
                                      }
                                    : undefined
                                )
                              }}
                              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs hover:bg-[var(--bg-subtle)] text-left"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ background: t.color }}
                              />
                              <span className="truncate">{t.name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    onClick={() => setPendingDeleteNoteId(note.id)}
                    className="btn-press p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                    style={{ color: 'var(--danger)' }}
                    title="删除"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
              {editingNoteId === note.id ? (
                <div className="space-y-2.5">
                  <div
                    className="rounded-xl border p-2.5"
                    style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-canvas)' }}
                  >
                    <RichMarkdownEditor
                      value={editingNoteContent}
                      onChange={setEditingNoteContent}
                      onPasteImage={async (buf, mime) => {
                        const saved = await window.deskPet.attachments.saveFromBuffer(buf, mime)
                        return saved
                      }}
                      minHeight="56px"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      onClick={() => setEditingNoteId(null)}
                      className="btn-press px-3 py-1 rounded-lg text-xs border"
                      style={{ borderColor: 'var(--border-hairline)' }}
                    >
                      取消
                    </button>
                    <button
                      onClick={async () => {
                        if (!editingNoteContent.trim()) {
                          showToast('随手记内容不能为空')
                          return
                        }
                        await window.deskPet.notes.update({
                          id: note.id,
                          content: editingNoteContent.trim()
                        })
                        setEditingNoteId(null)
                        await load()
                        showToast('已更新随手记')
                      }}
                      className="btn-press px-3 py-1 rounded-lg text-xs text-white"
                      style={{ background: 'var(--accent)' }}
                    >
                      保存
                    </button>
                  </div>
                </div>
              ) : (
                <MarkdownView content={note.content} />
              )}
            </article>
          ))}
          {notes.length === 0 && (
            <div className="text-center py-12 text-xs" style={{ color: 'var(--text-tertiary)' }}>
              还没有随手记，试试在上方输入一句吧
            </div>
          )}
        </div>
      </div>

      {aiResult && (
        <div className="fixed inset-0 bg-black/35 flex items-center justify-center p-6 z-50">
          <div
            className="w-full max-w-2xl max-h-[80vh] rounded-2xl border flex flex-col overflow-hidden"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
          >
            <div className="px-5 py-3 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-hairline)' }}>
              <span className="font-semibold text-sm">AI 随手记归类摘要</span>
              <div className="flex gap-2">
                <button
                  onClick={async () => {
                    await window.deskPet.notes.create({ content: `#AI整理\n\n${aiResult}` })
                    setAiResult(null)
                    await load()
                    showToast('已存为新随手记')
                  }}
                  className="btn-press px-3 py-1 rounded-lg text-xs text-white"
                  style={{ background: 'var(--accent)' }}
                >
                  存为随手记
                </button>
                <button onClick={() => setAiResult(null)} className="text-xs px-2 py-1">
                  关闭
                </button>
              </div>
            </div>
            <div className="p-5 overflow-y-auto">
              <MarkdownView content={aiResult} />
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteNoteId)}
        title="移入回收站？"
        description="这条随手记将被移入回收站，可在「回收站」中随时恢复。"
        confirmLabel="移入回收站"
        onCancel={() => setPendingDeleteNoteId(null)}
        onConfirm={async () => {
          const id = pendingDeleteNoteId
          setPendingDeleteNoteId(null)
          if (!id) return
          await window.deskPet.notes.delete(id)
          await load()
          showToast('已移入回收站')
        }}
      />

      {toast && (
        <div
          className="fixed bottom-5 right-5 px-3.5 py-2 rounded-xl text-xs font-medium text-white z-50 flex items-center gap-3"
          style={{ background: 'rgba(29,29,31,0.92)' }}
        >
          <span>{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              onClick={toast.onAction}
              className="px-2 py-0.5 rounded-md font-semibold hover:opacity-90"
              style={{ background: 'var(--accent)', color: '#FFF' }}
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
