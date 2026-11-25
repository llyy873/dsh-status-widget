// @impl v1-full
// @fill 完整实现（.tmp + rename 原子写）
// @why  v1 核心：所有文件写入都走这里，防半截文件

/**
 * 桌面状态胶囊 · 原子写。
 *
 * 为什么必须原子写：
 *   界面每 500ms 读一次 snapshot.json。如果宿主正写到一半（只写了一半 JSON），
 *   界面会读到半截文件 → JSON.parse 失败 → 白屏或崩溃。
 *   原子写保证「要么是完整旧文件，要么是完整新文件」，永远不会是半截。
 *
 * 实现：写 .tmp → rename 覆盖。rename 在同一分区上是原子操作。
 *
 * ⚠ 本文件是「原子写工具」，不直接持有 fs —— fs 由调用方传进来。
 *   这是验收 63 的例外项（其他 L2 文件都是 `{ fs = nodeFs }` 形式）。
 */

/**
 * 原子写文本文件。
 *
 * @param {object} input
 * @param {object} input.fs fs/promises 或兼容对象（需有 writeFile / rename / unlink）
 * @param {string} input.path 目标文件
 * @param {string} input.data 内容
 * @param {string} [input.encoding='utf8']
 * @returns {Promise<void>}
 */
export async function atomicWrite({ fs, path, data, encoding = 'utf8' }) {
  if (!fs || typeof fs.writeFile !== 'function') throw new Error('atomicWrite: 缺 fs')
  if (typeof path !== 'string' || path === '') throw new Error('atomicWrite: 缺 path')

  const tmp = `${path}.tmp`

  try {
    await fs.writeFile(tmp, data, encoding)
    await fs.rename(tmp, path)
  } catch (error) {
    // 失败时清理 .tmp，避免留垃圾
    try {
      if (typeof fs.unlink === 'function') await fs.unlink(tmp)
    } catch {
      // 清理失败也不影响主流程（下次写会覆盖）
    }
    throw error
  }
}

/**
 * 原子写 JSON。
 *
 * @param {object} input
 * @param {object} input.fs
 * @param {string} input.path
 * @param {*} input.value 会被 JSON.stringify
 * @param {number} [input.space=0] 缩进（调试时用 2）
 * @returns {Promise<void>}
 */
export async function atomicWriteJson({ fs, path, value, space = 0 }) {
  const data = JSON.stringify(value, null, space)
  await atomicWrite({ fs, path, data })
}

/**
 * 安全读 JSON：读失败 / 半截 / 解析失败都返回 null（调用方沿用上次）。
 *
 * @param {object} input
 * @param {object} input.fs
 * @param {string} input.path
 * @returns {Promise<*|null>}
 */
export async function readJsonSafe({ fs, path }) {
  if (!fs || typeof fs.readFile !== 'function') return null
  try {
    const raw = await fs.readFile(path, 'utf8')
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * 检查文件是否存在（不抛异常）。
 *
 * @param {object} input
 * @param {object} input.fs
 * @param {string} input.path
 * @returns {Promise<boolean>}
 */
export async function exists({ fs, path }) {
  if (!fs || typeof fs.access !== 'function') return false
  try {
    await fs.access(path)
    return true
  } catch {
    return false
  }
}

/**
 * 取文件 mtime（毫秒）。不存在或失败返回 null。
 *
 * @param {object} input
 * @param {object} input.fs
 * @param {string} input.path
 * @returns {Promise<number|null>}
 */
export async function mtimeOf({ fs, path }) {
  if (!fs || typeof fs.stat !== 'function') return null
  try {
    const stat = await fs.stat(path)
    return stat.mtimeMs ?? null
  } catch {
    return null
  }
}
