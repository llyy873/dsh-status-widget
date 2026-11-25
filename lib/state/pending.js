/**
 * 工作状态胶囊 · 挂起请求旁听器。
 *
 * `approval/request` 与 `user-questions/request` 是 **waterfall 且 fail-closed** 的链条：
 * 返回一个 outcome 就等于替用户批了审批 / 答了问题，排在后面的应答者再也拿不到请求。
 * 所以这里只允许旁观——任何分支都必须 `return next()`，并且必须把 next() 的结果
 * 原样（或原样抛出）还给调度方。`try/finally` 保证 next() 抛错时也会清掉挂起计数。
 *
 * 说明：`user-questions/request` 的 payload 里 `agent` 是可选字段（部分调用方不传），
 * 拿不到就不记挂起——宁可少显示一个「等你回答」，也不把状态串到别的会话上。
 */

export const PENDING_REASONS = ['approval', 'question']

export function wrapPending(store, reason) {
  return async function observePendingRequest(request, next) {
    const agent = request?.agent
    store.pendingBegin(reason, agent)
    try {
      // 注意：只透传，不 wrap、不吞错、不返回自己的 outcome。
      return await next()
    } finally {
      store.pendingEnd(reason, agent)
    }
  }
}
