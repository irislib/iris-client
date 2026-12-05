import react from "@vitejs/plugin-react"
import {VitePWA} from "vite-plugin-pwa"
import {defineConfig} from "vite"
import config from "config"
import {readFileSync} from "node:fs"

const isGroups = config.get("appVariant") === "groups"
const appName = config.get<string>("appNameCapitalized")
const aboutText = config.get<string>("aboutText")
const groupsManifest = isGroups
  ? {
      ...JSON.parse(
        readFileSync(new URL("./public/manifest.json", import.meta.url), "utf8")
      ),
      name: appName,
      short_name: config.get<string>("appName"),
      description: aboutText,
      icons: [
        {src: "./img/groups-192.png", sizes: "192x192", type: "image/png", purpose: "any"},
        {src: "./img/groups-512.png", sizes: "512x512", type: "image/png", purpose: "any"},
        {src: "./img/groups-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable"},
        {src: "./groups.svg", sizes: "any", type: "image/svg+xml", purpose: "any"},
      ],
    }
  : false

// https://vitejs.dev/config/
export default defineConfig({
  base: "./",
  plugins: [
    {
      name: "app-branding",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          if (!isGroups) return html
          return html
            .replace("<title></title>", `<title>${appName}</title>`)
            .replace(
              'name="description" content=""',
              `name="description" content="${aboutText}"`
            )
            .replace('href="./favicon.svg"', 'href="./groups.svg"')
            .replace('href="./img/apple-touch-icon.png"', 'href="./img/groups-180.png"')
            .replace('<link rel="manifest" href="./manifest.json" />', "")
        },
      },
    },
    react({
      fastRefresh: true,
    }),
    VitePWA({
      injectManifest: {
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        globPatterns: ["**/*"],
        // The bundled legacy Cashu app has its own entry point and assets. Preloading
        // the entire subtree made every Iris service-worker install download it,
        // even for people who never open /cashu/.
        globIgnores: [
          "cashu/**/*",
          "legacy-apex-service-worker.js",
          "**/ort-wasm*",
          "**/search-minilm-*",
          "**/search-tokenizer-*",
          "**/search-keywords-*",
          "**/semantic-search.worker-*",
        ],
        rollupOptions: {
          onwarn(warning, warn) {
            if (warning.code === "EVAL" && warning.id?.includes("tseep")) return
            if (
              warning.code === "CHUNK_SIZE_LIMIT" ||
              (typeof warning.message === "string" &&
                warning.message.includes("Some chunks are larger than"))
            ) {
              return
            }
            warn(warning)
          },
        },
      },
      strategies: "injectManifest",
      injectRegister: "script",
      manifest: groupsManifest,
      manifestFilename: "manifest.json",
      srcDir: "src",
      filename: "service-worker.ts",
      registerType: "autoUpdate",
      integration: {
        // Match the main build's calibrated chunk warning limit to avoid noisy size warnings
        // for the intentionally large shared bundles.
        configureCustomSWViteBuild(inlineConfig) {
          inlineConfig.build ??= {}
          inlineConfig.build.chunkSizeWarningLimit = 1100
        },
      },
      devOptions: {
        enabled: true,
        type: "module",
      },
    }),
  ],
  resolve: {
    dedupe: [
      "dexie",
      "nostr-tools",
      "nostr-pubsub",
      "@hashtree/core",
      "react",
      "react-dom",
    ],
    alias: {
      "@": "/src",
      "@core": "/src/lib/cashu/core",
    },
  },
  build: {
    outDir: isGroups ? "dist-groups" : "dist",
    reportCompressedSize: true,
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      input: {
        main: "index.html",
        debug: "debug.html",
      },
      external: [],
      onLog(level, log, handler) {
        if (log.code === "CIRCULAR_DEPENDENCY") return
        if (log.code === "EVAL" && log.id?.includes("tseep")) return
        if (
          typeof log.message === "string" &&
          log.message.includes("is dynamically imported by") &&
          log.message.includes("but also statically imported") &&
          log.message.includes("dynamic import will not move module into another chunk")
        ) {
          return
        }
        handler(level, log)
      },
      output: {
        assetFileNames: (assetInfo) => {
          // Keep WASM files in assets root with original name
          if (assetInfo.name?.endsWith(".wasm")) {
            return "assets/[name][extname]"
          }
          // Worker files should be .js
          if (assetInfo.name?.includes("worker")) {
            return "assets/[name]-[hash].js"
          }
          return "assets/[name]-[hash][extname]"
        },
        manualChunks: (id) => {
          if (id.includes("nostr-social-graph/data/profileData.json")) {
            return "profileData"
          }
          if (
            id.includes("utils/AnimalName") ||
            id.includes("utils/data/animals") ||
            id.includes("utils/data/adjectives")
          ) {
            return "animalname"
          }
          // Cashu core wrapper - separate chunk (only loaded on wallet pages)
          if (id.includes("/src/lib/cashu/")) {
            return "cashu-core"
          }

          // Small app event helpers are shared throughout the UI.
          if (id.includes("/src/lib/nostr/")) {
            return "main"
          }

          // Bundle small shared components into main (avoid over-splitting)
          if (
            id.includes("/src/shared/components/button/") ||
            id.includes("/src/shared/components/user/Name")
          ) {
            return "main"
          }

          if (id.includes("node_modules/nostr-double-ratchet")) {
            return "nostr-double-ratchet"
          }

          if (id.includes("node_modules/@cashu/cashu-ts")) {
            return "cashu-core"
          }

          const vendorLibs = [
            "react",
            "react-dom/client",
            "react-helmet",
            "markdown-to-jsx",
            "@remixicon/react",
            "minidenticons",
            "nostr-tools",
            "nostr-social-graph",
            "lodash",
            "lodash/debounce",
            "lodash/throttle",
            "localforage",
            "dexie",
            "@noble/hashes",
            "@noble/curves",
            "@scure/base",
            "@scure/bip32",
            "@scure/bip39",
            "classnames",
            "fuse.js",
            "react-string-replace",
            "tseep",
            "typescript-lru-cache",
            "zustand",
            "blurhash",
            "debug",
          ]
          if (vendorLibs.some((lib) => id.includes(`node_modules/${lib}`))) {
            return "vendor"
          }
        },
      },
    },
    assetsDir: "assets",
    copyPublicDir: true,
  },
  define: {
    CONFIG: JSON.stringify(config.util.toObject()),
    global: {}, // needed for custom-event lib
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(process.env.npm_package_version),
    "import.meta.env.VITE_BUILD_TIME": JSON.stringify(new Date().toISOString()),
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}", "dev-relay/**/*.test.ts"],
    exclude: [
      "tests/**/*",
      "node_modules/**/*",
      "**/*.bun.test.ts",
      "**/keepalive-bun.test.ts",
      "**/reconnection-integration.bun.test.ts",
    ],
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
  },
  server: {
    hmr: {
      overlay: true,
    },
    proxy: {
      "/user": {
        target: "http://localhost:8000",
        changeOrigin: true,
      },
      "/subscriptions": {
        target: "http://localhost:8000",
        changeOrigin: true,
      },
      "/invoices": {
        target: "http://localhost:8000",
        changeOrigin: true,
      },
      "/.well-known": {
        target: "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
  optimizeDeps: {
    // Discover worker imports before a first visit can trigger an optimizer reload.
    entries: [
      "*.html",
      "src/service-worker.ts",
      "src/workers/relay-worker.ts",
      "src/workers/profile-search.ts",
      "src/lib/post-search/semantic-search.worker.ts",
    ],
    exclude: ["@vite/client", "@vite/env"],
    include: ["react", "react-dom"],
  },
  assetsInclude: ["**/*.wasm"],
  worker: {
    format: "es",
    rollupOptions: {
      output: {
        entryFileNames: "assets/[name]-[hash].js",
      },
    },
  },
})
