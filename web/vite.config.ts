/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/// <reference lib="WebWorker" />

import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vite"
import { nodePolyfills } from "vite-plugin-node-polyfills"
import { VitePWA } from "vite-plugin-pwa"
import { releaseDays } from "./src/lib/release-days"
import { isStartPageRequest, startPageFromCache } from "./src/lib/start-page"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const nodeMajor = Number(process.versions.node.split(".")[0] ?? 0)
const workboxMode = nodeMajor >= 24 ? "development" : "production"
const SAVED_START_PAGE = "./?saved-start-page"
// getqui.com demo (`vite build --mode demo`): the same index.html booted
// through src/demo/main.tsx, served under /demo/ with a fake API and no service worker.
// Runs before the anti-FOUC script. Docusaurus keeps its color mode under
// "theme" on the same origin, so the demo mirrors it into its own key and
// seeds the layout for every visit; a toggle lasts the visit, a reload resets.
const demoBoot = `<script>
      window.__QUI_DEMO__ = true;
      localStorage.setItem('qui-demo-theme', localStorage.getItem('theme') || 'auto');
      localStorage.setItem('qui-sidebar-collapsed', 'true');
      localStorage.setItem('qui-torrent-desktop-view-mode', 'dense');
    </script>`

// A checkout without the release tags, such as a shallow clone, gives no release days.
function releaseTags(): string {
  try {
    return execFileSync("git", ["for-each-ref", "--format=%(refname:short) %(creatordate:unix)", "refs/tags/v*"], {
      cwd: __dirname,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
  } catch {
    return ""
  }
}

export default defineConfig(({ mode }) => {
  const demo = mode === "demo"
  return {
  base: demo ? "/demo/" : "/",
  define: {
    // Defined for every build so src/lib/demo.ts folds to a constant.
    "import.meta.env.VITE_DEMO": JSON.stringify(demo ? "1" : ""),
    "import.meta.env.VITE_RELEASE_DAYS": JSON.stringify(releaseDays(releaseTags(), Date.now() / 1000)),
  },
  plugins: [
    demo && {
      name: "qui-demo-html",
      transformIndexHtml: {
        order: "pre" as const,
        handler: (html: string) => {
          const out = html
            .replace("<title>qui</title>", `<title>qui demo</title>\n    <meta name="robots" content="noindex" />\n    ${demoBoot}`)
            .replace("/src/main.tsx", "/src/demo/main.tsx")
          if (!out.includes("/src/demo/main.tsx") || !out.includes(demoBoot)) throw new Error("index.html changed; update the demo rewrite")
          return out
        },
      },
    },
    {
      name: "qui-prioritize-css",
      transformIndexHtml: {
        order: "post" as const,
        handler: (html: string) => {
          const cssMatch = html.match(/[ \t]*<link rel="stylesheet"[^>]*>\s*/)
          const scriptMatch = html.match(/[ \t]*<script type="module"[^>]*><\/script>/)
          if (!cssMatch || !scriptMatch) return html
          const cssTag = cssMatch[0].trim()
          const withoutCss = html.replace(cssMatch[0], "")
          return withoutCss.replace(scriptMatch[0], `    ${cssTag}\n${scriptMatch[0]}`)
        },
      },
    },
    react({
      jsxRuntime: "automatic",
    }),
    tailwindcss(),
    nodePolyfills({
      // Enable polyfills for Node.js built-in modules
      // Required for parse-torrent library to work in the browser
      include: ["path", "buffer", "stream"],
    }),
    !demo && VitePWA({
      // Workbox-build uses Rollup + terser when mode=production; that currently breaks builds
      // on some newer Node.js versions. We don't need SW minification, so prefer compatibility.
      mode: "development",
      registerType: "autoUpdate",
      injectRegister: null,
      useCredentials: true,
      minify: false,
      devOptions: {
        enabled: false,
      },
      workbox: {
        // Workbox uses rollup+terser in production mode; Node 24 currently triggers an "Unexpected early exit".
        // Use development mode on Node 24+ to keep builds working without changing runtime behavior elsewhere.
        mode: workboxMode,
        globPatterns: ["**/*.{js,css,ico,png,webp}"],
        globIgnores: ["assets/*.svg", "assets/flag-icons-*.css"],
        disableDevLogs: true,
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        sourcemap: false,
        templatedURLs: { [SAVED_START_PAGE]: ["index.html"] },
        navigateFallback: null,
        runtimeCaching: [
          {
            urlPattern: isStartPageRequest,
            handler: startPageFromCache,
          },
          {
            urlPattern: /\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.(?:js|css)$/,
            handler: "CacheFirst",
            options: {
              cacheName: "qui-hashed-assets",
              expiration: {
                maxEntries: 120,
                maxAgeSeconds: 30 * 24 * 60 * 60,
              },
            },
          },
        ],
        manifestTransforms: [
          async (entries) => {
            const shellAssets = new Set<string>()
            try {
              const builtHtml = readFileSync(path.resolve(__dirname, "dist/index.html"), "utf8")
              for (const m of builtHtml.matchAll(/(?:src|href)="\/?(assets\/[^"]+)"/g)) {
                shellAssets.add(m[1])
              }
            } catch {
              return {
                manifest: entries.filter((entry) => {
                  const url = entry.url || ""
                  return !url.endsWith("manifest.webmanifest") && !url.endsWith(".map") && url !== "index.html"
                }),
                warnings: [],
              }
            }
            const coreStatic = new Set([SAVED_START_PAGE, "favicon.png", "apple-touch-icon.png", "pwa-192x192.png", "pwa-512x512.png"])
            const manifest = entries.filter((entry) => {
              const url = entry.url || ""
              if (url.endsWith("manifest.webmanifest") || url.endsWith(".map") || url === "index.html") {
                return false
              }
              return coreStatic.has(url) || shellAssets.has(url)
            })
            return { manifest, warnings: [] }
          },
        ],
      },
      includeAssets: ["favicon.png", "apple-touch-icon.png"],
      manifest: {
        name: "qui",
        short_name: "qui",
        description: "Alternative WebUI for qBittorrent - manage your torrents with a modern interface",
        theme_color: "#0a0a0a",
        background_color: "#0a0a0a",
        display: "standalone",
        scope: "./",
        start_url: "./",
        categories: ["utilities", "productivity"],
        icons: [
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
        protocol_handlers: [
          {
            protocol: "magnet",
            url: "./add?url=%s",
          },
        ],
        file_handlers: [
          {
            action: "./add",
            accept: {
              "application/x-bittorrent": [".torrent"],
            },
          },
        ],
        launch_handler: {
          client_mode: "navigate-existing",
        },
      },
    }),
  ],
  experimental: {
    // The Go handler rewrites the absolute /assets/ paths in index.html for
    // base-URL deployments, but never rewrites JS/CSS content. Emit asset
    // urls relative to the requesting file so dynamic imports and CSS url()
    // resolve correctly for any base. HTML keeps the absolute paths the
    // handler rewrite depends on.
    renderBuiltUrl: (_filename, { hostType }) => hostType === "html" ? undefined : { relative: true },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    // src/demo imports the built-in theme CSS from internal/themes/assets.
    fs: {
      allow: [path.resolve(__dirname, "..")],
    },
    proxy: {
      "/api": {
        target: `http://localhost:${process.env.QUI__PORT || "7476"}`,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: demo ? "dist-demo" : "dist",
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "react-vendor",
              test: /node_modules[\\/](react|react-dom)([\\/]|$)/,
              priority: 30,
            },
            {
              name: "tanstack",
              test: /node_modules[\\/]@tanstack[\\/](react-query|react-router|router-core|query-core|history|store)/,
              priority: 20,
            },
            {
              name: "vendor",
              tags: ["$initial"],
              test: /node_modules/,
              priority: 10,
            },
            {
              name: "boot",
              tags: ["$initial"],
              priority: 5,
            },
          ],
        },
      },
    },
    chunkSizeWarningLimit: 750,
    sourcemap: false,
  },
}
});
