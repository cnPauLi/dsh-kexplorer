import { prepareRoot } from './scripts/prepare-root.mjs'

/**
 * Playwright globalSetup：在每个测试轮次开始前重置 fixture 根目录。
 * 通过直接 import 复用 prepare-root.mjs 的逻辑，避免额外进程与路径漂移。
 */
export default async function globalSetup(): Promise<void> {
  await prepareRoot()
}
