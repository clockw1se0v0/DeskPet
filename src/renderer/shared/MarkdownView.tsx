import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

interface MarkdownViewProps {
  content: string
  className?: string
}

/**
 * Preserves user-authored single line breaks and intentional extra blank lines
 * outside fenced code blocks, while keeping Markdown headings, lists, and tables intact.
 */
function preserveBlankLines(md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  let inCodeFence = false
  let blankRun = 0

  const isStructuralLine = (line: string) =>
    /^\s*(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|\|.*\||---+|===+|\*\*\*+)/.test(line)

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      if (blankRun > 0) {
        out.push('')
        for (let b = 1; b < blankRun; b++) {
          out.push('\u00A0', '')
        }
        blankRun = 0
      }
      inCodeFence = !inCodeFence
      out.push(line)
      continue
    }

    if (inCodeFence) {
      out.push(line)
      continue
    }

    if (line.trim() === '') {
      blankRun += 1
      continue
    }

    if (blankRun > 0) {
      // 1 blank line -> normal paragraph break; each extra blank line -> preserved empty paragraph
      out.push('')
      for (let b = 1; b < blankRun; b++) {
        out.push('\u00A0', '')
      }
      blankRun = 0
    } else if (out.length > 0) {
      const prev = out[out.length - 1]
      if (prev.trim() !== '' && !isStructuralLine(prev) && !isStructuralLine(line)) {
        out[out.length - 1] = `${prev}  `
      }
    }

    out.push(line)
  }

  return out.join('\n')
}

export function MarkdownView({ content, className = '' }: MarkdownViewProps) {
  const renderedContent = preserveBlankLines(content)
  return (
    <div className={`md-prose ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml={true}
        components={{
          a: ({ href, children, ...props }) => (
            <a
              {...props}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="underline"
              style={{ color: 'var(--accent)' }}
            >
              {children}
            </a>
          )
        }}
        urlTransform={(url) => {
          if (
            url.startsWith('pet-asset://') ||
            url.startsWith('pet-skin://') ||
            url.startsWith('https://') ||
            url.startsWith('http://')
          ) {
            return url
          }
          return ''
        }}
      >
        {renderedContent}
      </ReactMarkdown>
    </div>
  )
}
