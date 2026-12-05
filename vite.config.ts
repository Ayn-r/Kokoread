import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from '@unplugin-pwa/vite';

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};
export default defineConfig({
  server: { headers: isolationHeaders, host: '0.0.0.0', allowedHosts: ['.trycloudflare.com'],},
  
  preview: { headers: isolationHeaders },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/deer.svg', 'icons/apple-touch-icon.png'],
      generateSW: {
        // Permit larger generated assets if they are ever included in the precache.
        // The worker and ONNX WASM remain runtime-cached below to avoid a huge install.
        maximumFileSizeToCacheInBytes: 30 * 1024 * 1024,
        // Large model/runtime files should be cached when requested rather
        // than downloaded during every first install or service-worker update.
        globIgnores: ['**/tts.worker*.js', '**/*.wasm'],
        runtimeCaching: [
          {
            urlPattern: /\/tts\.worker(?:-[^/]+)?\.js$/,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'kokoread-worker', expiration: { maxEntries: 4, maxAgeSeconds: 2592000 } },
          },
          {
            urlPattern: /\.wasm$/i,
            handler: 'CacheFirst',
            options: { cacheName: 'kokoread-onnx-runtime', expiration: { maxEntries: 8, maxAgeSeconds: 31536000 } },
          },
          {
            urlPattern: /^https:\/\/(huggingface\.co|cdn-lfs\.huggingface\.co|cas-bridge\.xethub\.hf\.co)\//i,
            handler: 'CacheFirst',
            options: { cacheName: 'kokoread-model-assets', expiration: { maxEntries: 120, maxAgeSeconds: 31536000 } },
          },
        ],
      },
      manifest: {
        name: 'Kokoread', short_name: 'Kokoread', description: 'A local EPUB audiobook reader',
        theme_color: '#f4f0e5', background_color: '#f4f0e5', display: 'standalone', start_url: '/',
        icons: [
          { src: '/icons/deer.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
          { src: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
        ],
      },
    }),
  ],
});
