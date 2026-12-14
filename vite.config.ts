import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

// Bump this whenever the icon artwork changes. Chrome caches installed-app icons
// by URL, so a new query string is what makes Windows regenerate the desktop
// shortcut / taskbar .ico instead of keeping the previous (or a blank) icon.
const ICON_VERSION = 'v=2';
const icon = (file: string) => `/${file}?${ICON_VERSION}`;

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        includeAssets: ['favicon.ico', 'icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: 'Passport Photo Maker & PDF Studio',
          short_name: 'PhotoStudio',
          description: 'Professional passport photo maker with AI background removal, Govt form KB compressor, 300 DPI print sheets, and offline e-Aadhaar PDF signature studio.',
          theme_color: '#ffffff',
          background_color: '#ffffff',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: icon('pwa-192x192.png'),
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: icon('pwa-512x512.png'),
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: icon('pwa-maskable-512x512.png'),
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
          shortcuts: [
            {
              name: 'Passport Photo Maker',
              short_name: 'Passport',
              description: 'Crop, change background & print 300 DPI passport sheets',
              url: '/?tool=passport',
              icons: [{ src: icon('pwa-192x192.png'), sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'ID Card & Doc Scanner',
              short_name: 'ID & Scan',
              description: 'Aadhaar, PAN, Voter PVC cards & A4 document scanner',
              url: '/?tool=id-scan',
              icons: [{ src: icon('pwa-192x192.png'), sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Complete PDF Suite',
              short_name: 'PDF Suite',
              description: 'Edit, merge, split, compress & verify e-Aadhaar PDFs',
              url: '/?tool=pdf',
              icons: [{ src: icon('pwa-192x192.png'), sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Image KB Compressor',
              short_name: 'Compress',
              description: 'Resize photos to exact Govt form KB limits',
              url: '/?tool=compress',
              icons: [{ src: icon('pwa-192x192.png'), sizes: '192x192', type: 'image/png' }],
            },
          ],
        },
        workbox: {
          // Activate a freshly deployed service worker immediately so the next
          // reload always serves the latest build (no more stale cached UI).
          skipWaiting: true,
          globPatterns: ['**/*.{js,mjs,css,html,ico,png,jpg,jpeg,webp,svg,woff,woff2,ttf,wasm}'],
          globIgnores: ['mediapipe/**', 'assets/aistudio/**'],
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/(cdn\.jsdelivr\.net|unpkg\.com)\/(npm\/)?@mediapipe\/tasks-vision@.*\/wasm\/.*|^https:\/\/storage\.googleapis\.com\/mediapipe-models\/image_segmenter\/selfie_multiclass_256x256\/.*\.tflite$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'mediapipe-portrait-model-cache',
                expiration: {
                  maxEntries: 16,
                  maxAgeSeconds: 60 * 60 * 24 * 180,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/(cdn\.jsdelivr\.net|tessdata\.projectnaptha\.com|unpkg\.com)\/.*(tesseract|traineddata|wasm|(Hind-Regular|NotoSansDevanagari).*\.ttf).*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'offline-ocr-tesseract-cache',
                expiration: {
                  maxEntries: 24,
                  maxAgeSeconds: 60 * 60 * 24 * 180,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return;
            if (id.includes('/react-dom/') || id.includes('/react/')) return 'vendor-react';
            if (id.includes('/lucide-react/')) return 'vendor-icons';
            if (id.includes('/pdfjs-dist/')) return 'vendor-pdfjs';
            if (id.includes('/pdf-lib') || id.includes('/@pdf-lib/')) return 'vendor-pdflib';
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
