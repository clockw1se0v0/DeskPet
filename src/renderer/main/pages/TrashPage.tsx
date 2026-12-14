import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCcw, Trash2 } from 'lucide-react'
import type { TrashItem } from '@shared/types'
import { ConfirmDialog } from '@renderer/shared/ConfirmDialog'

export function TrashPage({ refreshKey }: { refreshKey: number }) {
  const [items, setItems] = useState<TrashItem[]>([])
  const [confirmState, setConfirmState] = useState<{
    title: string
    description: string
    action: () => Promise<void>
  } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const toastTimerRef = useRef<number | null>(null)

  const showToast = (msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    setToast(msg)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2200)
  }

  const load = useCallback(async () => {
    const list = await window.deskPet.trash.list()
    setItems(list)
  }, [])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <header
        className="px-6 py-4 border-b flex items-center justify-between shrink-0"
        style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-surface)' }}
      >
        <h1 className="text-[18px] font-semibold tracking-tight">回收站</h1>
        {items.length > 0 && (
          <button
            onClick={() =>
              setConfirmState({
                title: '清空回收站？',
                description: `将永久删除回收站中的全部 ${items.length} 条记录，此操作不可撤销。`,
                action: async () => {
                  await window.deskPet.trash.emptyAll()
                  await load()
                  showToast('回收站已清空')
                }
              })
            }
            className="btn-press flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium border"
            style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
          >
            <Trash2 size={13} /> 清空回收站
          </button>
        )}
      </header>

      <div className="flex-1 overflow-y-auto p-6 max-w-4xl w-full mx-auto space-y-2.5">
        {items.map((item) => (
          <div
            key={`${item.entity}-${item.id}`}
            className="rounded-2xl border p-4 flex items-center justify-between gap-4 transition-colors hover:border-[var(--border-strong)]"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-xs mb-1">
                <span
                  className="px-2 py-0.5 rounded-full text-[11px] font-medium"
                  style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                >
                  {item.meta}
                </span>
                <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                  删除于 {new Date(item.deleted_at).toLocaleString('zh-CN', { hour12: false })}
                </span>
              </div>
              <div className="text-sm font-medium truncate">{item.title}</div>
              <div className="text-xs mt-0.5 truncate" style={{ color: 'var(--text-secondary)' }}>
                {item.preview}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                disabled={busyId === item.id}
                onClick={async () => {
                  setBusyId(item.id)
                  try {
                    await window.deskPet.trash.restore(item.entity, item.id)
                    await load()
                    showToast('已恢复')
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : '恢复失败')
                  } finally {
                    setBusyId(null)
                  }
                }}
                className="btn-press flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium text-white disabled:opacity-50"
                style={{ background: 'var(--accent)' }}
              >
                <RotateCcw size={12} /> 恢复
              </button>
              <button
                onClick={() =>
                  setConfirmState({
                    title: '彻底删除这条记录？',
                    description: '彻底删除后无法再找回。',
                    action: async () => {
                      await window.deskPet.trash.permanentDelete(item.entity, item.id)
                      await load()
                      showToast('已彻底删除')
                    }
                  })
                }
                className="btn-press p-1.5 rounded-xl border hover:bg-[var(--bg-subtle)]"
                style={{ borderColor: 'var(--border-hairline)', color: 'var(--danger)' }}
                title="彻底删除"
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        ))}

        {items.length === 0 && (
          <div className="text-center py-16 text-xs" style={{ color: 'var(--text-tertiary)' }}>
            回收站是空的
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title ?? ''}
        description={confirmState?.description ?? ''}
        confirmLabel="彻底删除"
        onCancel={() => setConfirmState(null)}
        onConfirm={async () => {
          const act = confirmState?.action
          setConfirmState(null)
          if (act) await act()
        }}
      />

      {toast && (
        <div
          className="fixed bottom-5 right-5 px-3.5 py-2 rounded-xl text-xs font-medium text-white z-50"
          style={{ background: 'rgba(29,29,31,0.9)' }}
        >
          {toast}
        </div>
      )}
    </div>
  )
}
