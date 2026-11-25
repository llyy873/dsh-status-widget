// @impl v1-full
// @fill 完整实现（读 + patch + 夹取 + 迁移 + mtime 检查）
// @why  v1 核心：性能机制 1（mtime）+ 并发保护（字段级 patch）

/**
 * 桌面状态胶囊 · 设置读写。
 *
 * 职责：
 *   ① `load()`      启动时读一次（不存在写默认、损坏沿用上次）
 *   ② `patch()`     所有写入走它（读-合并-写，不整份覆盖 → 防丢更新）
 *   ③ `readIfChanged()`  每 tick 调，mtime 没变返回 null（性能机制 1）
 *
 * ⚠ 性能机制 1（框架级）：
 *   界面每 500ms tick 一次，如果每次都读 settings.json 内容 → 每秒 2 次无谓磁盘 IO。
 *   `readIfChanged` 只 stat（不读内容），mtime 没变直接返回 null。
 *   实测效果：常态下内容读取从 2 次/秒降到 0。
 *
 * ⚠ 并发保护（框架级）：
 *   三个写者（设置页 / 右键面板 / 用户手改）会同时改 settings.json。
 *   原子写只保证「不读到半截」，**不保证「不丢更新」**。
 *   所以 `patch()` 必须：读当前值 → 深合并 partial → 原子写。
 *   **绝不整份覆盖**。
 */

import { atomicWriteJson, readJsonSafe, exists, mtimeOf } from './atomic.js'
import {
  DEFAULT_SETTINGS,
  validateSettings,
  deepMerge,
  migrateSettings,
} from '../core/schema.js'

/**
 * 创建设置读写器。
 *
 * @param {object} input
 * @param {object} input.fs fs/promises（可注入假的，便于测试）
 * @param {string} input.path settings.json 路径
 * @param {Function} [input.logger] 日志（可选）
 * @returns {object}
 */
export function createSettings({ fs, path, logger } = {}) {
  /** 上次读到的 mtime（性能机制 1 用） */
  let lastMtime = null
  /** 当前缓存值 */
  let cached = null
  /** 写队列（串行化，防自己两次写交叉） */
  let writeChain = Promise.resolve()

  /**
   * 读一次（不检查 mtime），并做校验夹取。
   * @returns {Promise<object>} 永远是合法配置
   */
  async function readOnce() {
    const raw = await readJsonSafe({ fs, path })

    // 文件不存在 → 写默认
    if (raw === null) {
      const value = { ...DEFAULT_SETTINGS }
      await atomicWriteJson({ fs, path, value, space: 2 })
      lastMtime = await mtimeOf({ fs, path })
      cached = value
      return value
    }

    // 校验夹取（越界不崩）
    const result = validateSettings(raw)
    if (result.errors.length > 0) {
      logger?.warn?.(`[settings] 配置有问题，已夹取：${result.errors.join('; ')}`)
    }
    cached = result.value
    lastMtime = await mtimeOf({ fs, path })
    return result.value
  }

  return {
    /**
     * 启动时读一次。
     * @returns {Promise<object>}
     */
    async load() {
      return readOnce()
    },

    /**
     * 性能机制 1：只在 mtime 变化时读内容。
     *
     * @returns {Promise<object|null>} null 表示没变，调用方沿用 current()
     */
    async readIfChanged() {
      const mtime = await mtimeOf({ fs, path })
      if (mtime === null) return null          // 文件不存在
      if (mtime === lastMtime) return null     // ← 关键：没变就返回 null
      return readOnce()
    },

    /** 当前缓存值（readIfChanged 返回 null 时用） */
    current() {
      return cached
    },

    /**
     * 字段级 patch（防丢更新）。
     *
     * ⚠ 这是**唯一**允许的写入方式。不要整份覆盖。
     *
     * @param {object} partial 只带要改的字段
     * @returns {Promise<object>} 合并后的最终值
     */
    async patch(partial) {
      // 串行化：排队执行，防自己两次写交叉
      writeChain = writeChain.then(async () => {
        // ① 读当前值（必须是磁盘上的最新，不是缓存）
        const raw = await readJsonSafe({ fs, path })
        const currentValue = raw === null
          ? { ...DEFAULT_SETTINGS }
          : validateSettings(raw).value

        // ② 深合并（不是整份覆盖）
        const merged = deepMerge(currentValue, partial ?? {})

        // ③ 校验夹取
        const result = validateSettings(merged)
        if (result.errors.length > 0) {
          logger?.warn?.(`[settings] patch 后有问题，已夹取：${result.errors.join('; ')}`)
        }

        // ④ 原子写
        await atomicWriteJson({ fs, path, value: result.value, space: 2 })

        // ⑤ 更新缓存和 mtime
        cached = result.value
        lastMtime = await mtimeOf({ fs, path })
        return result.value
      })
      return writeChain
    },

    /**
     * 恢复全部默认值（设置页「恢复默认」按钮用）。
     *
     * ⚠ 走与 patch 同一条 writeChain，防与其它写入交叉。
     * ⚠ 整体写 DEFAULT_SETTINGS 的校验值（不是 deepMerge，是覆盖）。
     */
    async reset() {
      writeChain = writeChain.then(async () => {
        const result = validateSettings({ ...DEFAULT_SETTINGS })
        await atomicWriteJson({ fs, path, value: result.value, space: 2 })

        cached = result.value
        lastMtime = await mtimeOf({ fs, path })
        return result.value
      })
      return writeChain
    },

    /**
     * 校验一个 partial 会不会被夹取（不写盘，只预览）。
     *
     * @param {object} partial
     * @returns {{ ok: boolean, value: object, errors: string[] }}
     */
    preview(partial) {
      const base = cached ?? DEFAULT_SETTINGS
      const merged = deepMerge(base, partial ?? {})
      return validateSettings(merged)
    },

    /** 文件是否存在 */
    async exists() {
      return exists({ fs, path })
    },

    /** 当前 mtime（调试用） */
    get mtime() {
      return lastMtime
    },
  }
}

/**
 * 迁移一个旧的 settings 对象（纯函数，便于测试）。
 *
 * @param {object} raw
 * @returns {object}
 */
export function migrateSettingsObject(raw) {
  return migrateSettings(raw)
}
