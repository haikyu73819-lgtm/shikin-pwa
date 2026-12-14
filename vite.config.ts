import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages のリポジトリサブパスでもそのまま動作するよう相対パス base: './' を使用
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'offline-shell',
      enforce: 'post',
      generateBundle(_, bundle) {
        const assets = Object.keys(bundle)
          .filter((path) => path.startsWith('assets/'))
          .sort();
        const cache = 'shikin-shell-v2-' + assets.join('-');
        const files = [
          './',
          './index.html',
          './manifest.webmanifest',
          './icons/icon-192.png',
          './icons/icon-512.png',
          './icons/apple-touch-icon.png',
          ...assets,
        ];
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `
        const name = ${JSON.stringify(cache)};
        const files = ${JSON.stringify(files)}.map(path=>new URL(path,self.registration.scope).href);
        self.addEventListener('install',e=>e.waitUntil(caches.open(name).then(cache=>cache.addAll(files))));
        self.addEventListener('activate',e=>e.waitUntil((async()=>{
          for(const key of await caches.keys()) if(key.startsWith('shikin-shell-') && key!==name) await caches.delete(key);
          await self.clients.claim();
        })()));
        self.addEventListener('fetch',e=>{
          if(e.request.method!=='GET'||!files.includes(e.request.url))return;
          e.respondWith(caches.open(name).then(async cache=>(await cache.match(e.request,{ignoreVary:true}))||fetch(e.request)));
        });
      `,
        });
      },
    },
  ],
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
