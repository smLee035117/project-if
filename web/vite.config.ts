
/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
    plugins: [react()],
    test: {
        // 화면 테스트가 실제 스타일을 검사할 수 있도록 CSS를 처리합니다.
        css: true,
    },
    server: {
        proxy: {
            '/v2': {
                target: 'http://localhost:3000',
                changeOrigin: true,
            },
        },
    },
})
