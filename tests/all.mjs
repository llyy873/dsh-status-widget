// @impl v1-full
// @fill 单进程跑全部测试
// @why  v1 验收 71：`node tests/all.mjs` 退出码 0

/**
 * 单进程跑全部测试。
 *
 * 用法：node tests/all.mjs
 * 退出码：0 = 全绿，1 = 有失败
 *
 * 为什么单进程：`node --test` 多进程模式在 Windows 上启动开销大（每个文件一个进程），
 * 而我们的测试都是纯函数，单进程跑更快。
 */

import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))

// 找出所有 *.test.mjs
const files = readdirSync(here)
  .filter(name => name.endsWith('.test.mjs'))
  .sort()

if (files.length === 0) {
  console.error('没有找到测试文件')
  process.exit(1)
}

console.log(`跑 ${files.length} 个测试文件...\n`)

let failed = 0
for (const file of files) {
  const full = join(here, file)
  const result = spawnSync(process.execPath, ['--test', full], {
    stdio: 'inherit',
    encoding: 'utf8',
  })
  if (result.status !== 0) {
    failed += 1
    console.error(`\n✖ ${file} 失败\n`)
  }
}

if (failed > 0) {
  console.error(`\n✖ ${failed}/${files.length} 个文件失败`)
  process.exit(1)
}

console.log(`\n✅ ${files.length} 个文件全部通过`)
process.exit(0)
