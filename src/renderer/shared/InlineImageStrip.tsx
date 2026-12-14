import { useState } from 'react'
import { X } from 'lucide-react'

interface InlineImageStripProps {
  content: string
  onRemoveImage?: (rawMatch: string) => void
}

export function extractPetAssets(content: string): Array<{ raw: string; alt: string; url: string }> {
  const regex = /!\[([^\]]*)\]\((pet-asset:\/\/[^)]+)\)/g
  const list: Array<{ raw: string; alt: string; url: string }> = []
  let match: RegExpExecArray | null
  while ((match = regex.exec(content)) !== null) {
    list.push({ raw: match[0], alt: match[1] || '截图', url: match[2] })
  }
  return list
}

export function InlineImageStrip({ content, onRemoveImage }: InlineImageStripProps) {
  const [zoomUrl, setZoomUrl] = useState<string | null>(null)
  const images = extractPetAssets(content)
  if (images.length === 0) return null

  return (
    <>
      <div
        className="mt-3 pt-3 border-t flex flex-wrap gap-2.5"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        {images.map((img, idx) => (
          <div
            key={`${img.url}-${idx}`}
            className="group relative rounded-xl overflow-hidden border bg-[var(--bg-canvas)]"
            style={{ borderColor: 'var(--border-hairline)' }}
          >
            <img
              src={img.url}
              alt={img.alt}
              onClick={() => setZoomUrl(img.url)}
              className="h-24 w-auto max-w-[200px] object-cover cursor-zoom-in block"
            />
            {onRemoveImage && (
              <button
                onClick={() => onRemoveImage(img.raw)}
                title="移除这张图片"
                className="absolute top-1 right-1 p-1 rounded-full bg-black/60 text-white opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <X size={11} />
              </button>
            )}
          </div>
        ))}
      </div>

      {zoomUrl && (
        <div
          onClick={() => setZoomUrl(null)}
          className="fixed inset-0 bg-black/70 flex items-center justify-center p-8 z-50 cursor-zoom-out"
        >
          <img
            src={zoomUrl}
            alt="预览大图"
            className="max-w-[90vw] max-h-[90vh] rounded-2xl shadow-2xl object-contain"
          />
        </div>
      )}
    </>
  )
}
