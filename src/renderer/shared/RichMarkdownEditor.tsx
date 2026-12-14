import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react'

export interface RichMarkdownEditorHandle {
  insertImage: (assetUrl: string, alt?: string) => void
  insertText: (text: string) => void
  focus: () => void
}

interface RichMarkdownEditorProps {
  value: string
  onChange: (markdown: string) => void
  onSaveShortcut?: () => void
  onEnterSubmit?: () => void
  onPasteImage?: (data: Uint8Array, mimeType: string) => Promise<{ assetUrl: string } | null>
  placeholder?: string
  minHeight?: string
  className?: string
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function markdownToEditorHtml(md: string): string {
  if (!md) return ''
  const imgRegex = /!\[([^\]]*)\]\((pet-asset:\/\/[^)]+)\)/g
  const lines = md.split('\n')
  return lines
    .map((line) => {
      let result = ''
      let lastIndex = 0
      let match: RegExpExecArray | null
      imgRegex.lastIndex = 0
      while ((match = imgRegex.exec(line)) !== null) {
        if (match.index > lastIndex) {
          result += escapeHtml(line.slice(lastIndex, match.index))
        }
        const alt = match[1] || '截图'
        const url = match[2]
        result += `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" data-pet-asset="${escapeHtml(url)}" class="inline-editor-img" />`
        lastIndex = imgRegex.lastIndex
      }
      if (lastIndex < line.length) {
        result += escapeHtml(line.slice(lastIndex))
      }
      return result
    })
    .join('<br>')
}

function editorNodeToMarkdown(root: HTMLElement): string {
  const out: string[] = []

  const walk = (node: Node, isFirstBlock: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out.push(node.textContent ?? '')
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    const tag = el.tagName.toLowerCase()

    if (tag === 'img') {
      const asset = el.getAttribute('data-pet-asset') || el.getAttribute('src') || ''
      const alt = el.getAttribute('alt') || '截图'
      if (asset) out.push(`![${alt}](${asset})`)
      return
    }
    if (tag === 'br') {
      out.push('\n')
      return
    }
    const isBlock = tag === 'div' || tag === 'p'
    if (isBlock && !isFirstBlock && out.length > 0 && !out[out.length - 1].endsWith('\n')) {
      out.push('\n')
    }
    const children = Array.from(el.childNodes)
    children.forEach((child, idx) => walk(child, idx === 0 && isFirstBlock))
    if (isBlock && children.length === 0) {
      out.push('\n')
    }
  }

  Array.from(root.childNodes).forEach((child, idx) => walk(child, idx === 0))
  return out.join('').replace(/\u00A0/g, ' ').replace(/\n+$/, (m) => (m.length > 1 ? '\n' : ''))
}

export const RichMarkdownEditor = forwardRef<RichMarkdownEditorHandle, RichMarkdownEditorProps>(
  function RichMarkdownEditor(
    {
      value,
      onChange,
      onSaveShortcut,
      onEnterSubmit,
      onPasteImage,
      placeholder = '',
      minHeight = '100%',
      className = ''
    },
    ref
  ) {
    const editorRef = useRef<HTMLDivElement | null>(null)
    const lastEmittedRef = useRef<string>(value)
    const [zoomUrl, setZoomUrl] = useState<string | null>(null)

    useEffect(() => {
      const el = editorRef.current
      if (!el) return
      if (value !== lastEmittedRef.current || (value === '' && el.innerHTML !== '')) {
        el.innerHTML = markdownToEditorHtml(value)
        lastEmittedRef.current = value
      }
    }, [value])

    // Initial mount hydration
    useEffect(() => {
      const el = editorRef.current
      if (el && value) {
        el.innerHTML = markdownToEditorHtml(value)
        lastEmittedRef.current = value
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    const emitCurrent = () => {
      const el = editorRef.current
      if (!el) return
      const md = editorNodeToMarkdown(el)
      lastEmittedRef.current = md
      onChange(md)
    }

    const insertNodeAtCursor = (node: Node) => {
      const el = editorRef.current
      if (!el) return
      el.focus()
      const lastInserted = node instanceof DocumentFragment ? node.lastChild : node
      const sel = window.getSelection()
      if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
        const range = sel.getRangeAt(0)
        range.deleteContents()
        range.insertNode(node)
        if (lastInserted && lastInserted.parentNode) {
          range.setStartAfter(lastInserted)
          range.collapse(true)
          sel.removeAllRanges()
          sel.addRange(range)
        }
      } else {
        el.appendChild(node)
      }
      emitCurrent()
    }

    useImperativeHandle(ref, () => ({
      insertImage(assetUrl: string, alt = '截图') {
        const img = document.createElement('img')
        img.src = assetUrl
        img.alt = alt
        img.setAttribute('data-pet-asset', assetUrl)
        img.className = 'inline-editor-img'
        insertNodeAtCursor(img)
      },
      insertText(text: string) {
        const frag = document.createDocumentFragment()
        const lines = text.split('\n')
        lines.forEach((l, i) => {
          if (i > 0) frag.appendChild(document.createElement('br'))
          frag.appendChild(document.createTextNode(l))
        })
        insertNodeAtCursor(frag)
      },
      focus() {
        editorRef.current?.focus()
      }
    }))

    const handlePaste = async (e: React.ClipboardEvent<HTMLDivElement>) => {
      const items = e.clipboardData?.items
      if (items && onPasteImage) {
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            e.preventDefault()
            const file = item.getAsFile()
            if (!file) return
            const buf = new Uint8Array(await file.arrayBuffer())
            const saved = await onPasteImage(buf, item.type)
            if (saved) {
              const img = document.createElement('img')
              img.src = saved.assetUrl
              img.alt = '截图'
              img.setAttribute('data-pet-asset', saved.assetUrl)
              img.className = 'inline-editor-img'
              insertNodeAtCursor(img)
            }
            return
          }
        }
      }

      // Paste plain text cleanly without weird external HTML styles
      const plain = e.clipboardData?.getData('text/plain')
      if (plain !== undefined) {
        e.preventDefault()
        const frag = document.createDocumentFragment()
        const lines = plain.split(/\r?\n/)
        lines.forEach((l, i) => {
          if (i > 0) frag.appendChild(document.createElement('br'))
          frag.appendChild(document.createTextNode(l))
        })
        insertNodeAtCursor(frag)
      }
    }

    const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement
      if (target.tagName.toLowerCase() === 'img') {
        const src = target.getAttribute('src')
        if (src) setZoomUrl(src)
      }
    }

    return (
      <>
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          spellCheck={false}
          data-placeholder={placeholder}
          onInput={emitCurrent}
          onPaste={(e) => void handlePaste(e)}
          onClick={handleClick}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && onSaveShortcut) {
              e.preventDefault()
              onSaveShortcut()
              return
            }
            if (onEnterSubmit && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              onEnterSubmit()
            }
          }}
          style={{ minHeight }}
          className={`rich-editor w-full outline-none text-[14px] leading-relaxed whitespace-pre-wrap break-words ${className}`}
        />

        {zoomUrl && (
          <div
            onClick={() => setZoomUrl(null)}
            className="fixed inset-0 bg-black/70 flex items-center justify-center p-8 z-50 cursor-zoom-out"
          >
            <img
              src={zoomUrl}
              alt="大图预览"
              className="max-w-[90vw] max-h-[90vh] rounded-2xl shadow-2xl object-contain"
            />
          </div>
        )}
      </>
    )
  }
)
