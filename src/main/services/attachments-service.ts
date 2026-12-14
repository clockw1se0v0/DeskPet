import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/apng': 'apng',
  'image/svg+xml': 'svg'
}

export class AttachmentsService {
  public readonly attachmentsDir: string

  constructor(userDataDir: string) {
    this.attachmentsDir = path.join(userDataDir, 'attachments')
    fs.mkdirSync(this.attachmentsDir, { recursive: true })
  }

  public saveFromBuffer(data: Uint8Array, mimeType: string): { assetUrl: string; filename: string } {
    const ext = MIME_TO_EXT[mimeType.toLowerCase()] ?? 'png'
    const hash = crypto.createHash('sha256').update(data).digest('hex').slice(0, 24)
    const filename = `${hash}.${ext}`
    const fullPath = path.join(this.attachmentsDir, filename)
    if (!fs.existsSync(fullPath)) {
      fs.writeFileSync(fullPath, data)
    }
    return {
      assetUrl: `pet-asset://${filename}`,
      filename
    }
  }

  public saveFromFilePath(filePath: string): { assetUrl: string; filename: string } {
    const buf = fs.readFileSync(filePath)
    const ext = path.extname(filePath).toLowerCase().replace(/^\./, '') || 'png'
    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 24)
    const filename = `${hash}.${ext}`
    const fullPath = path.join(this.attachmentsDir, filename)
    if (!fs.existsSync(fullPath)) {
      fs.writeFileSync(fullPath, buf)
    }
    return {
      assetUrl: `pet-asset://${filename}`,
      filename
    }
  }

  public resolveFilePath(filename: string): string | null {
    const safeName = path.basename(filename)
    const fullPath = path.join(this.attachmentsDir, safeName)
    return fs.existsSync(fullPath) ? fullPath : null
  }

  public listAllFiles(): string[] {
    if (!fs.existsSync(this.attachmentsDir)) return []
    return fs.readdirSync(this.attachmentsDir).filter((f) => !f.startsWith('.'))
  }
}
