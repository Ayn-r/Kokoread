import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig({ server: {
  host: '0.0.0.0',
  allowedHosts: ['.trycloudflare.com'],
},plugins:[react(), VitePWA({registerType:'autoUpdate', includeAssets:['icons/deer.svg'], workbox:{runtimeCaching:[{urlPattern:/^https:\/\/(huggingface\.co|cdn-lfs\.huggingface\.co|cas-bridge\.xethub\.hf\.co)\//i,handler:'CacheFirst',options:{cacheName:'kokoread-model-assets',expiration:{maxEntries:120,maxAgeSeconds:31536000}}}]}, manifest:{name:'Kokoread',short_name:'Kokoread',description:'A local EPUB audiobook reader',theme_color:'#f4f0e5',background_color:'#f4f0e5',display:'standalone',start_url:'/',icons:[{src:'/icons/deer.svg',sizes:'any',type:'image/svg+xml',purpose:'any maskable'}]}})] });
