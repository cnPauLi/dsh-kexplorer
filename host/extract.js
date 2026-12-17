/**
 * Archive extraction for the KExplorer Host.
 *
 * Pure Node implementation without third-party dependencies:
 *   - .zip (stored + deflate, non-encrypted, no ZIP64)
 *   - .tar
 *   - .tar.gz / .tgz
 *   - .gz (single file)
 *
 * All entries are written below the already-validated destination directory.
 * Archive paths containing `..`, absolute paths, drive letters, NUL bytes or
 * symlinks are skipped; existing parent directories are never traversed through
 * symlinks. Same-name conflicts are handled by removing the existing entry
 * (`overwrite`) or leaving it untouched (`skip`).
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { randomBytes } from 'node:crypto'

export class ExtractError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'ExtractError'
    this.status = status
    this.code = code
  }
}

export function archiveFormat(name) {
  const lower = String(name || '').toLowerCase()
  if (lower.endsWith('.zip')) return 'zip'
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'tar.gz'
  if (lower.endsWith('.tar')) return 'tar'
  if (lower.endsWith('.gz')) return 'gzip'
  return null
}

function within(root, target) {
  const rel = path.relative(root, target)
  if (rel === '') return true
  if (path.isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith(`..${path.sep}`)
}

function splitEntryName(raw) {
  if (typeof raw !== 'string' || raw.includes('\0')) return null
  const parts = raw.replaceAll('\\', '/').split('/').filter(seg => seg !== '' && seg !== '.')
  if (parts.length === 0) return null
  for (const segment of parts) {
    if (segment === '..') return null
    if (/^[a-zA-Z]:$/.test(segment)) return null
  }
  return parts
}

class Extractor {
  constructor(root, destFull, conflict) {
    this.root = root
    this.dest = destFull
    this.overwrite = conflict === 'overwrite'
    this.stats = { extracted: 0, skipped: 0, overwritten: 0 }
  }

  /**
   * Ensure every directory in `parts` exists below the destination.
   * Returns the final directory path, or null when the entry must be skipped
   * because a conflicting non-directory (or symlink) exists in skip mode.
   */
  async ensureDir(parts) {
    let current = this.dest
    for (const part of parts) {
      const next = path.join(current, part)
      if (!within(this.dest, next)) return null
      let info = null
      try {
        info = await fs.lstat(next)
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
      if (info) {
        if (info.isDirectory() && !info.isSymbolicLink()) {
          current = next
          continue
        }
        if (!this.overwrite) return null
        // Remove the conflicting file/symlink itself; never follow it.
        await fs.rm(next, { recursive: true, force: true })
      }
      await fs.mkdir(next)
      current = next
    }
    return current
  }

  async addDirectory(parts) {
    const target = await this.ensureDir(parts)
    if (!target) this.stats.skipped += 1
  }

  /**
   * Create a file from `producer(tempPath)`. The producer writes the complete
   * file content to the temporary path; the file is then atomically renamed.
   */
  async addFile(parts, producer) {
    const parent = await this.ensureDir(parts.slice(0, -1))
    if (!parent) {
      this.stats.skipped += 1
      return
    }
    const target = path.join(parent, parts[parts.length - 1])
    if (!within(this.dest, target)) {
      this.stats.skipped += 1
      return
    }
    let existed = false
    try {
      const info = await fs.lstat(target)
      existed = true
      if (!this.overwrite) {
        this.stats.skipped += 1
        return
      }
      // Remove the existing entry (file, symlink or directory) without
      // following symlinks, then write the new file.
      await fs.rm(target, { recursive: true, force: true })
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    const temp = path.join(parent, `.kexplorer-extract-${randomBytes(8).toString('hex')}`)
    try {
      await producer(temp)
      await fs.rename(temp, target)
    } catch (error) {
      await fs.rm(temp, { force: true }).catch(() => {})
      throw error
    }
    if (existed) this.stats.overwritten += 1
    this.stats.extracted += 1
  }
}

function badArchive(message = '压缩包文件损坏或格式无效') {
  return new ExtractError(400, 'BAD_ARCHIVE', message)
}

function unsupportedFormat() {
  return new ExtractError(415, 'UNSUPPORTED_FORMAT', '暂不支持解压该压缩格式，仅支持 zip、tar、tar.gz、tgz、gz')
}

const utf8Fatal = new TextDecoder('utf-8', { fatal: true })
let gbkDecoder = null
try {
  gbkDecoder = new TextDecoder('gbk')
} catch {
  gbkDecoder = null
}

function decodeZipName(buffer, flags) {
  if (flags & 0x800) return buffer.toString('utf8')
  try {
    return utf8Fatal.decode(buffer)
  } catch {
    // ZIP created on Chinese Windows usually uses GBK without the UTF-8 flag.
  }
  if (gbkDecoder) {
    try {
      return gbkDecoder.decode(buffer)
    } catch {
      // fall through
    }
  }
  return buffer.toString('utf8')
}

function applyZip64Extra(extra, entry) {
  let offset = 0
  while (offset + 4 <= extra.length) {
    const id = extra.readUInt16LE(offset)
    const length = extra.readUInt16LE(offset + 2)
    const start = offset + 4
    if (start + length > extra.length) break
    if (id === 0x0001) {
      let cursor = start
      const readU64 = () => {
        if (cursor + 8 > start + length) return null
        const value = Number(extra.readBigUInt64LE(cursor))
        cursor += 8
        return value
      }
      if (entry.uncompSize === 0xffffffff) {
        const value = readU64()
        if (value !== null) entry.uncompSize = value
      }
      if (entry.compSize === 0xffffffff) {
        const value = readU64()
        if (value !== null) entry.compSize = value
      }
      if (entry.localOffset === 0xffffffff) {
        const value = readU64()
        if (value !== null) entry.localOffset = value
      }
    }
    offset = start + length
  }
}

async function readZipDirectory(handle, size) {
  if (size < 22) throw badArchive('文件太小，不是有效的 ZIP 压缩包')
  const tailLength = Math.min(size, 22 + 0xffff)
  const tail = Buffer.alloc(tailLength)
  await handle.read(tail, 0, tailLength, size - tailLength)
  let eocd = -1
  for (let i = tailLength - 22; i >= 0; i -= 1) {
    if (tail.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw badArchive()
  const totalEntries = tail.readUInt16LE(eocd + 10)
  const cdSize = tail.readUInt32LE(eocd + 12)
  const cdOffset = tail.readUInt32LE(eocd + 16)
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw badArchive('暂不支持 ZIP64 压缩包')
  }
  if (cdSize === 0 || totalEntries === 0) return []
  if (cdOffset + cdSize > size) throw badArchive()
  const cd = Buffer.alloc(cdSize)
  await handle.read(cd, 0, cdSize, cdOffset)
  const entries = []
  let p = 0
  for (let count = 0; count < totalEntries && p + 46 <= cd.length; count += 1) {
    if (cd.readUInt32LE(p) !== 0x02014b50) throw badArchive()
    const madeBy = cd.readUInt16LE(p + 4)
    const flags = cd.readUInt16LE(p + 8)
    const method = cd.readUInt16LE(p + 10)
    const nameLength = cd.readUInt16LE(p + 28)
    const extraLength = cd.readUInt16LE(p + 30)
    const commentLength = cd.readUInt16LE(p + 32)
    const extAttr = cd.readUInt32LE(p + 38)
    const nameStart = p + 46
    const extraStart = nameStart + nameLength
    const next = extraStart + extraLength + commentLength
    if (next > cd.length) throw badArchive()
    const entry = {
      name: decodeZipName(cd.subarray(nameStart, extraStart), flags),
      flags,
      method,
      compSize: cd.readUInt32LE(p + 20),
      uncompSize: cd.readUInt32LE(p + 24),
      localOffset: cd.readUInt32LE(p + 42),
      isDir: false,
      isSymlink: false,
    }
    if (entry.compSize === 0xffffffff || entry.uncompSize === 0xffffffff || entry.localOffset === 0xffffffff) {
      applyZip64Extra(cd.subarray(extraStart, extraStart + extraLength), entry)
    }
    const unixMode = (madeBy >> 8) === 3 ? (extAttr >>> 16) : 0
    if (unixMode !== 0 && (unixMode & 0o170000) === 0o120000) entry.isSymlink = true
    if (unixMode !== 0 && (unixMode & 0o170000) === 0o040000) entry.isDir = true
    if (entry.name.endsWith('/') || entry.name.endsWith('\\')) entry.isDir = true
    entries.push(entry)
    p = next
  }
  return entries
}

async function extractZip(archiveFull, extractor) {
  const handle = await fs.open(archiveFull, 'r')
  try {
    const stat = await handle.stat()
    const entries = await readZipDirectory(handle, stat.size)
    const localHeader = Buffer.alloc(30)
    for (const entry of entries) {
      if (entry.flags & 0x1) throw badArchive('暂不支持带密码的加密压缩包')
      if (entry.isSymlink) {
        extractor.stats.skipped += 1
        continue
      }
      const parts = splitEntryName(entry.name)
      if (!parts) {
        extractor.stats.skipped += 1
        continue
      }
      if (entry.isDir) {
        await extractor.addDirectory(parts)
        continue
      }
      if (entry.method !== 0 && entry.method !== 8) {
        throw new ExtractError(400, 'UNSUPPORTED_FORMAT', `不支持的 ZIP 压缩算法（method=${entry.method}）`)
      }
      if (entry.localOffset + 30 > stat.size) throw badArchive()
      await handle.read(localHeader, 0, 30, entry.localOffset)
      if (localHeader.readUInt32LE(0) !== 0x04034b50) throw badArchive()
      const localNameLength = localHeader.readUInt16LE(26)
      const localExtraLength = localHeader.readUInt16LE(28)
      const dataStart = entry.localOffset + 30 + localNameLength + localExtraLength
      if (entry.compSize < 0 || dataStart + entry.compSize > stat.size) throw badArchive()
      let compressed = Buffer.alloc(entry.compSize)
      if (entry.compSize > 0) {
        await handle.read(compressed, 0, entry.compSize, dataStart)
      }
      let data
      if (entry.method === 0) {
        data = compressed
      } else if (entry.compSize === 0) {
        data = Buffer.alloc(0)
      } else {
        try {
          data = zlib.inflateRawSync(compressed)
        } catch {
          throw badArchive('ZIP 数据解压失败，压缩包可能已损坏')
        }
      }
      await extractor.addFile(parts, async tempPath => {
        await fs.writeFile(tempPath, data, { flag: 'wx' })
      })
    }
  } finally {
    await handle.close().catch(() => {})
  }
}

function readCString(buffer, start, length) {
  let end = start
  const limit = Math.min(buffer.length, start + length)
  while (end < limit && buffer[end] !== 0) end += 1
  return buffer.subarray(start, end).toString('utf8')
}

function parseTarNumber(buffer, start, length) {
  const slice = buffer.subarray(start, start + length)
  if (slice.length === 0) return 0
  if (slice[0] & 0x80) {
    let value = 0n
    for (let i = 1; i < slice.length; i += 1) {
      value = (value << 8n) | BigInt(slice[i])
    }
    return Number(value)
  }
  const text = slice.toString('ascii').replace(/\0.*$/, '').trim()
  if (!text) return 0
  const value = Number.parseInt(text, 8)
  return Number.isFinite(value) ? value : 0
}

function parsePax(data) {
  const fields = {}
  let pos = 0
  while (pos < data.length) {
    const space = data.indexOf(0x20, pos)
    if (space < 0) break
    const length = Number.parseInt(data.subarray(pos, space).toString('ascii'), 10)
    if (!Number.isFinite(length) || length <= 0) break
    const recordEnd = Math.min(data.length, pos + length)
    const record = data.subarray(space + 1, recordEnd).toString('utf8').replace(/\n$/, '')
    const eq = record.indexOf('=')
    if (eq > 0) fields[record.slice(0, eq)] = record.slice(eq + 1)
    pos += length
  }
  return fields
}

async function extractTarBuffer(buffer, extractor) {
  let offset = 0
  let pax = {}
  let gnuLongName = null
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512)
    let allZero = true
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        allZero = false
        break
      }
    }
    if (allZero) break
    const typeflag = String.fromCharCode(header[156] || 0x30)
    const rawSize = parseTarNumber(header, 124, 12)
    if (!Number.isFinite(rawSize) || rawSize < 0) throw badArchive('TAR 头信息无效')
    const dataStart = offset + 512
    if (dataStart + rawSize > buffer.length) throw badArchive('TAR 数据不完整')
    const padding = (512 - (rawSize % 512)) % 512

    if (typeflag === 'x' || typeflag === 'g') {
      const fields = parsePax(buffer.subarray(dataStart, dataStart + rawSize))
      if (typeflag === 'x') pax = fields
      offset = dataStart + rawSize + padding
      continue
    }
    if (typeflag === 'L') {
      gnuLongName = readCString(buffer, dataStart, rawSize)
      offset = dataStart + rawSize + padding
      continue
    }

    let name = readCString(header, 0, 100)
    const prefix = readCString(header, 345, 155)
    const magic = header.subarray(257, 263).toString('binary')
    if (magic.startsWith('ustar') && prefix) name = `${prefix}/${name}`
    if (pax.path) name = pax.path
    if (gnuLongName) name = gnuLongName
    let size = rawSize
    if (pax.size !== undefined) {
      const parsed = Number.parseInt(pax.size, 10)
      if (Number.isFinite(parsed) && parsed >= 0) size = parsed
    }
    if (dataStart + size > buffer.length) throw badArchive('TAR 数据不完整')
    const entryPadding = (512 - (size % 512)) % 512
    const nextOffset = dataStart + size + entryPadding
    pax = {}
    gnuLongName = null

    if (typeflag === '1' || typeflag === '2') {
      // Hard links and symlinks are intentionally not materialized.
      extractor.stats.skipped += 1
      offset = nextOffset
      continue
    }
    const isFile = typeflag === '0' || typeflag === '\0' || typeflag === '7'
    const isDir = typeflag === '5'
    if (!isFile && !isDir) {
      extractor.stats.skipped += 1
      offset = nextOffset
      continue
    }
    const parts = splitEntryName(name)
    if (!parts) {
      extractor.stats.skipped += 1
      offset = nextOffset
      continue
    }
    if (isDir) {
      await extractor.addDirectory(parts)
    } else {
      const data = buffer.subarray(dataStart, dataStart + size)
      await extractor.addFile(parts, async tempPath => {
        await fs.writeFile(tempPath, data, { flag: 'wx' })
      })
    }
    offset = nextOffset
  }
}

async function extractTar(archiveFull, extractor, compressed) {
  const raw = await fs.readFile(archiveFull)
  let buffer
  if (compressed) {
    try {
      buffer = zlib.gunzipSync(raw)
    } catch {
      throw badArchive('GZ 解压失败，压缩包可能已损坏')
    }
  } else {
    buffer = raw
  }
  await extractTarBuffer(buffer, extractor)
}

async function extractGzip(archiveFull, archiveName, extractor) {
  const raw = await fs.readFile(archiveFull)
  let data
  try {
    data = zlib.gunzipSync(raw)
  } catch {
    throw badArchive('GZ 解压失败，压缩包可能已损坏')
  }
  const base = archiveName.replace(/\.gz$/i, '') || `${archiveName}.out`
  await extractor.addFile([base], async tempPath => {
    await fs.writeFile(tempPath, data, { flag: 'wx' })
  })
}

/**
 * Extract `archiveFull` into `destFull`.
 *
 * @param {{ root: string, archiveFull: string, archiveName: string, destFull: string, conflict: 'overwrite'|'skip' }} options
 * @returns {Promise<{ extracted: number, skipped: number, overwritten: number }>}
 */
export async function extractArchive(options) {
  const { root, archiveFull, archiveName, destFull, conflict } = options
  if (!within(root, destFull)) throw new ExtractError(400, 'BAD_PATH', '非法的解压目标目录')
  const format = archiveFormat(archiveName)
  if (!format) throw unsupportedFormat()
  const extractor = new Extractor(root, destFull, conflict)
  switch (format) {
    case 'zip':
      await extractZip(archiveFull, extractor)
      break
    case 'tar':
      await extractTar(archiveFull, extractor, false)
      break
    case 'tar.gz':
      await extractTar(archiveFull, extractor, true)
      break
    case 'gzip':
      await extractGzip(archiveFull, archiveName, extractor)
      break
    default:
      throw unsupportedFormat()
  }
  return extractor.stats
}
