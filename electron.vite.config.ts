import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

/** The development server adds scripts and styles to the page. Only there they are allowed, not in the app */
const inlineCode: Plugin = { name: 'inline-code', apply: 'serve', transformIndexHtml: html => html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'") }

export default defineConfig({
    // the search for faces runs in a process of its own
    main: { build: { externalizeDeps: false, rollupOptions: { input: { index: 'src/main/index.ts', faceWorker: 'src/main/faceWorker.ts' } } } },
    // sandboxed preload scripts must be CommonJS
    preload: { build: { externalizeDeps: false, rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
    renderer: { plugins: [react(), inlineCode] }
})
