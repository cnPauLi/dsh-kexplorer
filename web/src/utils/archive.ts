/**
 * 压缩包名称辅助函数（与后端解压能力保持一致）。
 */

const SUPPORTED_SUFFIXES = ['.tar.gz', '.tgz', '.tar', '.zip', '.gz']

function lowerName(name: string): string {
  return name.trim().toLowerCase()
}

export function isArchiveName(name: string): boolean {
  const lower = lowerName(name)
  return SUPPORTED_SUFFIXES.some((suffix) => lower.endsWith(suffix) && lower.length > suffix.length)
}

/** 根据压缩包名推导“解压到新文件夹”的默认目录名，例如 foo.zip → foo。 */
export function extractFolderName(name: string): string {
  const lower = lowerName(name)
  for (const suffix of SUPPORTED_SUFFIXES) {
    if (lower.endsWith(suffix) && name.length > suffix.length) {
      return name.slice(0, name.length - suffix.length)
    }
  }
  return `${name} (解压)`
}
