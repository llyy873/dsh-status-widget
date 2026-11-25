// @impl v1-full
// @fill 完整实现（5 成员契约 + JSDoc）
// @why  v1 核心：可插拔的保证。supervisor 只调契约，不 import 具体后端

/**
 * 桌面状态胶囊 · 界面后端契约。
 *
 * ⚠ 设计原则：**契约只覆盖「生命周期」，不覆盖「绘制」**。
 *
 * 为什么不管绘制：
 *   WinForms 和 WPF 的绘图模型差别太大（GDI+ vs DirectX），
 *   抽象出来会变成「两套都妥协」的四不像。而这个悬浮窗只有 220×32 的胶囊 + 一个列表，
 *   不值得为它做跨渲染器抽象。
 *
 * 为什么管生命周期：
 *   这正是「换界面要改的地方」—— 怎么探测可用性、怎么准备（可能编译）、
 *   怎么判退出码。这三件事每个后端都不一样，但业务层不该知道。
 *
 * ⚠ 契约里**故意没有** `getSnapshot` / `setState`：
 *   后端不碰数据，数据只走文件。这是「换后端时 L0–L2 一行不动」的前提。
 */

/**
 * @typedef {object} BackendContract
 * @property {string} id 后端标识（'exe' | 'ps1'）
 * @property {() => boolean} probe 探测这个后端在当前环境能否用（同步、快速）
 * @property {(ctx: object) => Promise<{command: string, args: string[]}>} prepare
 *           准备启动（可能编译），返回可执行的 command + args
 * @property {number} startupTimeoutMs 启动超时（毫秒）
 * @property {(code: number) => {kind: string, restart: boolean}} interpretExit
 *           解释退出码
 */

/**
 * 校验一个后端对象是否满足契约。
 *
 * @param {*} backend
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateBackend(backend) {
  const errors = []
  if (!backend || typeof backend !== 'object') {
    return { ok: false, errors: ['backend 不是对象'] }
  }
  if (typeof backend.id !== 'string' || backend.id === '') {
    errors.push('缺 id（string）')
  }
  if (typeof backend.probe !== 'function') {
    errors.push('缺 probe（function）')
  }
  if (typeof backend.prepare !== 'function') {
    errors.push('缺 prepare（function）')
  }
  if (typeof backend.startupTimeoutMs !== 'number' || backend.startupTimeoutMs <= 0) {
    errors.push('缺 startupTimeoutMs（正数）')
  }
  if (typeof backend.interpretExit !== 'function') {
    errors.push('缺 interpretExit（function）')
  }
  return { ok: errors.length === 0, errors }
}

/**
 * 退出码语义（所有后端共用）。
 *
 * @param {number} code
 * @returns {{ kind: 'normal'|'user-closed'|'leak'|'crash', restart: boolean }}
 */
export function interpretExitCode(code) {
  const n = Number(code)
  if (n === 0) return { kind: 'normal', restart: false }
  if (n === 7) return { kind: 'user-closed', restart: false }   // 用户手动关
  if (n === 8) return { kind: 'leak', restart: false }          // 内存超限自杀（v1 不产生，但认）
  return { kind: 'crash', restart: true }
}

/** 契约必须有的 5 个成员（验收 64） */
export const CONTRACT_MEMBERS = ['id', 'probe', 'prepare', 'startupTimeoutMs', 'interpretExit']
