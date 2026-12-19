import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: { alias: { 'claude-code': fileURLToPath(new URL('./test/shims/claude-code.ts', import.meta.url)) } },
  test: { include: ['hooks/logic.test.ts'] }
})
