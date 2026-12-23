import { availableParallelism } from 'node:os';
import { defineConfig, devices } from '@playwright/test';

/**
 * 端到端配置（TEST-6 / RFC-012 / RFC-016）。
 *
 * 全部用例在本机 Google Chrome 上运行。保留项目名 chromium，兼容已有的 --project 选择。
 * webServer 使用脚本化 AI 驱动真实对局。
 */

const PORT = Number(process.env.E2E_PORT ?? 4180);

export default defineConfig({
  testDir: 'tests/e2e',
  reporter: 'list',
  timeout: 60_000,
  // 只在声明了隔离的文件内拆分。真实对局共用 scheduling.ts 的跨文件锁。
  fullyParallel: false,
  workers: availableParallelism() >= 4 ? 2 : 1,
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    },
  ],
  webServer: {
    // 先构建：否则改了源码仍在跑旧 bundle（C-130）。
    command: 'pnpm build && pnpm exec tsx scripts/e2e-server.ts',
    url: `http://127.0.0.1:${PORT}/api/health`,
    // 不复用旧进程：它的环境变量（尤其是 RUL-14 的时限）可能与本次配置不同。
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      E2E_PORT: String(PORT),
      HOWL_FAKE_AI: '1',
      // 普通局直接准备、确认。专测到期结算时留一个完整的倒计时单位，仍用服务端时钟。
      HOWL_WOLF_CHAT_MS: '1000',
      HOWL_WOLF_VOTE_MS: '1000',
      HOWL_WOLF_READY_MS: '0',
      HOWL_WOLF_VOTE_DELAY_MS: '0',
      // 猎人要在遗言期操作菜单和输入框。提交或跳过即结束，不需要等满操作上限。
      HOWL_LAST_WORDS_MS: '3000',
    },
  },
});
