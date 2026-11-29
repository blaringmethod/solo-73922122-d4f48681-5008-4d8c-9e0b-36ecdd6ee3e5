import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 8080,
  },
  test: {
    // 单 fork 运行：测试互不依赖，且可避免受限环境下 worker 回收的权限报错；
    // 全局使用 happy-dom，纯逻辑测试不依赖 DOM 也不受影响。
    environment: 'happy-dom',
    pool: 'forks',
    poolOptions: {
      forks: { singleFork: true },
    },
  },
});
