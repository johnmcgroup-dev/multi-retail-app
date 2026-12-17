import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { APP_NAME } from './src/brand.js'

// Puts the product name from src/brand.js into the page template's <title>.
const appNameInHtml = () => ({
  name: 'app-name-in-html',
  transformIndexHtml: (html) => html.replaceAll('%APP_NAME%', APP_NAME),
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), appNameInHtml()],
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup.js'],
    include: ['tests/**/*.test.js'],
  },
})
