// @impl v1-stub
// @fill `.tmp` + rename 落盘、换格式时清旧文件、MediaPlayer 试开校验
// @why  v1 用 Beep 不用音频文件，但接口完整（validate 已实现、save/remove 抛 NotImplemented）。
//       将来加音频管理时只改 save/remove，路由从 501 换成真实现。

/**
 * 桌面状态胶囊 · 音频文件管理。
 *
 * v1 状态：
 *   - `validate()` **已完整实现**（扩展名 + 大小，将来直接用）
 *   - `save()` / `remove()` **抛 NotImplemented**（路由返回 501）
 *
 * @fill save: 校验 → 试开 MediaPlayer → .tmp + rename → 更新 settings
 *       remove: 删 sounds/{slot}.* → settings.sound.{slot}.audio = null
 */

/** 支持的扩展名 */
export const AUDIO_EXTS = ['wav', 'mp3', 'wma']

/** 最大文件大小 2MB */
export const MAX_AUDIO_BYTES = 2 * 1024 * 1024

/**
 * 创建音频管理器。
 *
 * @param {object} input
 * @param {object} input.fs
 * @param {string} input.dir sounds/ 目录
 * @returns {object}
 */
export function createAudio({ fs, dir } = {}) {
  return {
    /**
     * 校验一个待上传的文件。
     *
     * @impl v1-full（这个 v1 就完整实现，将来直接用）
     * @fill 已实现
     * @why  校验逻辑简单且不会变，先做对
     *
     * @param {object} input
     * @param {string} input.filename 原始文件名（看扩展名）
     * @param {number} input.bytes 文件大小
     * @returns {{ ok: boolean, code?: number, message?: string, ext?: string }}
     */
    validate({ filename, bytes } = {}) {
      const name = typeof filename === 'string' ? filename : ''
      const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : ''
      if (!AUDIO_EXTS.includes(ext)) {
        return { ok: false, code: 400, message: `不支持的扩展名（只收 ${AUDIO_EXTS.join('/')}）` }
      }
      const size = Number(bytes)
      if (!Number.isFinite(size) || size <= 0) {
        return { ok: false, code: 400, message: '文件大小无效' }
      }
      if (size > MAX_AUDIO_BYTES) {
        return { ok: false, code: 413, message: `文件太大（上限 ${MAX_AUDIO_BYTES / 1024 / 1024}MB）` }
      }
      return { ok: true, ext }
    },

    /**
     * 保存音频文件。
     *
     * v1: 抛 NotImplemented（路由返回 501）。
     * @fill .tmp + rename 落盘，清旧格式文件，更新 settings
     *
     * @param {string} slot 'blocked' | 'done' | 'error'
     * @param {string} filename
     * @param {Buffer} buffer
     * @returns {Promise<never>}
     */
    async save(slot, filename, buffer) {
      throw new Error('NotImplemented: audio.save（v1 不做音频文件，用 Beep）')
    },

    /**
     * 删除音频文件。
     *
     * v1: 抛 NotImplemented（路由返回 501）。
     * @fill 删 sounds/{slot}.*，settings.sound.{slot}.audio = null
     *
     * @param {string} slot
     * @returns {Promise<never>}
     */
    async remove(slot) {
      throw new Error('NotImplemented: audio.remove（v1 不做音频文件，用 Beep）')
    },

    /**
     * 列出某档当前的音频文件（v1 恒 null）。
     *
     * @param {string} slot
     * @returns {Promise<string|null>}
     */
    async current(slot) {
      // v1: 没有音频文件
      return null
    },

    /** 配置（调试用） */
    get config() {
      return { dir, exts: AUDIO_EXTS, maxBytes: MAX_AUDIO_BYTES }
    },
  }
}
