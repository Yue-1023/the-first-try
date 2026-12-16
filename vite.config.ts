import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  // 相对 base：本地 / 与 GitHub Pages 项目站点 /<repo>/ 都能直接跑
  base: './',
  plugins: [react()],
})
