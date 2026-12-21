import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [{
    name: 'local-only',
    // Development needs Vite's live connection; the published editor needs none.
    apply: 'build',
    transformIndexHtml() {
      return [{
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: "connect-src 'none'; form-action 'none'; img-src 'self' data:; font-src 'self'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'",
        },
        injectTo: 'head-prepend',
      }]
    },
  }],
})
