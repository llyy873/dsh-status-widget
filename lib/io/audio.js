// @impl v1-full
// @fill 校验 + .tmp/rename 落盘 + 换格式清旧文件 + 删除
// @why  音频管理（导入/试听/删除）需要真正的文件管理。

/**
 * 桌面状态胶囊 · 音频文件管理。
 *
 * 目录结构：
 *   %DSH_HOME%/dsh-status-widget/sounds/{slot}.{ext}
 *   例：sounds/done.mp3、sounds/blocked.wav
 *
 * ⚠ 每个 slot 只留一个文件；换格式时清掉旧的。
 * ⚠ 落盘用 .tmp + rename（原子），避免半截文件。
 */

/** 支持的扩展名（wav 走 SoundPlayer；mp3/wma/m4a 走 WPF MediaPlayer） */
export const AUDIO_EXTS = ['wav', 'mp3', 'wma', 'm4a']

/** 本机确实播不了的格式（给用户明确提示） */
export const UNSUPPORTED_EXTS = ['aac', 'flac', 'ogg', 'ape']

/** 最大文件大小 2MB */
export const MAX_AUDIO_BYTES = 2 * 1024 * 1024

/** 合法的 slot 名 */
const SLOTS = ['blocked', 'done', 'error']

/** 拼路径（不用 node:path，保持 L1 纯依赖少） */
const joinPath = (dir, name) => {
  const d = String(dir ?? '').replace(/[\\/]+$/, '')
  return `${d}/${name}`
}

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
     * 校验一个待上传的文件（扩展名 + 大小）。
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
        // ⚠ mp3/wma 单独提示：不是程序不支持，而是本机缺解码器
        if (UNSUPPORTED_EXTS.includes(ext)) {
          return {
            ok: false,
            code: 400,
            message: `本机缺少 ${ext.toUpperCase()} 解码器，请先转成 WAV 再导入`,
          }
        }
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
     * 保存音频文件到 sounds/{slot}.{ext}。
     *
     * 流程：
     *   ① 校验（扩展名 + 大小）
     *   ② 建目录
     *   ③ 写 {target}.tmp
     *   ④ 删同 slot 的其它格式（如旧的是 .wav 现在传 .mp3）
     *   ⑤ rename .tmp → 正式文件
     *
     * @param {string} slot 'blocked' | 'done' | 'error'
     * @param {string} filename
     * @param {Buffer|Uint8Array} buffer
     * @returns {Promise<{ filename: string, ext: string }>}
     */
    async save(slot, filename, buffer) {
      if (!SLOTS.includes(slot)) {
        const err = new Error(`未知的 slot：${slot}`)
        err.code = 400
        throw err
      }

      const bytes = buffer?.length ?? 0
      const check = this.validate({ filename, bytes })
      if (!check.ok) {
        const err = new Error(check.message)
        err.code = check.code
        throw err
      }

      // 建目录
      try {
        if (typeof fs.mkdir === 'function') {
          await fs.mkdir(dir, { recursive: true })
        }
      } catch { /* 已存在 */ }

      const targetName = `${slot}.${check.ext}`
      const target = joinPath(dir, targetName)
      const tmp = `${target}.tmp`

      // 写临时文件
      await fs.writeFile(tmp, buffer)

      // 删同 slot 的其它格式（避免 sounds/done.wav 和 done.mp3 并存）
      for (const ext of AUDIO_EXTS) {
        if (ext === check.ext) continue
        const old = joinPath(dir, `${slot}.${ext}`)
        try { await fs.unlink(old) } catch { /* 不存在 */ }
      }

      // rename（原子替换）
      try {
        await fs.rename(tmp, target)
      } catch (error) {
        try { await fs.unlink(tmp) } catch { }
        throw error
      }

      return { filename: targetName, ext: check.ext }
    },

    /**
     * 删除某个 slot 的音频文件（所有格式）。
     *
     * @param {string} slot
     * @returns {Promise<{ removed: string[] }>}
     */
    async remove(slot) {
      if (!SLOTS.includes(slot)) {
        const err = new Error(`未知的 slot：${slot}`)
        err.code = 400
        throw err
      }

      const removed = []
      for (const ext of AUDIO_EXTS) {
        const p = joinPath(dir, `${slot}.${ext}`)

        // ⚠ 先确认存在再删：某些 fs 实现的 unlink 对不存在路径不报错，
        //   直接靠 unlink 抛错判断会误把「不存在」算成「已删」。
        let exists = false
        try {
          if (typeof fs.access === 'function') {
            await fs.access(p)
            exists = true
          } else {
            await fs.stat(p)
            exists = true
          }
        } catch {
          exists = false
        }
        if (!exists) continue

        try {
          await fs.unlink(p)
          removed.push(`${slot}.${ext}`)
        } catch { /* 删失败（占用中）忽略 */ }
      }
      return { removed }
    },

    /**
     * 某 slot 当前有哪个音频文件。
     *
     * @param {string} slot
     * @returns {Promise<string|null>} 文件名（如 'done.mp3'）或 null
     */
    async current(slot) {
      for (const ext of AUDIO_EXTS) {
        const name = `${slot}.${ext}`
        const p = joinPath(dir, name)
        try {
          if (typeof fs.access === 'function') {
            await fs.access(p)
            return name
          }
          const stat = await fs.stat(p)
          if (stat) return name
        } catch { /* 不存在 */ }
      }
      return null
    },

    /**
     * 读音频文件内容（试听用，由 client 直接请求 URL 更简单，这里留接口）。
     *
     * @param {string} slot
     * @returns {Promise<{ name: string, data: Buffer } | null>}
     */
    async read(slot) {
      const name = await this.current(slot)
      if (!name) return null
      try {
        const data = await fs.readFile(joinPath(dir, name))
        return { name, data }
      } catch {
        return null
      }
    },

    /** 配置（调试用） */
    get config() {
      return { dir, exts: AUDIO_EXTS, maxBytes: MAX_AUDIO_BYTES, slots: [...SLOTS] }
    },
  }
}
