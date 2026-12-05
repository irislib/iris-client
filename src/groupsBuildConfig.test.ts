import {fileURLToPath} from "node:url"
import {execFileSync} from "node:child_process"
import {describe, expect, it, vi} from "vitest"

function resolveVariant(environment: string) {
  const source = `
    import {resolveConfig} from "vite";
    const config = await resolveConfig({logLevel: "silent"}, "build", "production");
    const branding = config.plugins.find((plugin) => plugin.name === "app-branding");
    const pwa = config.plugins.find((plugin) => plugin.name === "vite-plugin-pwa");
    const html = branding.transformIndexHtml.handler('<title></title><link rel="manifest" href="./manifest.json" />');
    console.log(JSON.stringify({app: JSON.parse(config.define.CONFIG), outDir: config.build.outDir, html, manifest: pwa.api.webManifestData()?.href}));
  `
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", source], {
      cwd: process.cwd(),
      env: {...process.env, NODE_CONFIG_ENV: environment},
      encoding: "utf8",
    })
  )
}

describe("Groups build", () => {
  it("selects Groups branding and an isolated output while preserving shared account settings", () => {
    const groups = resolveVariant("groups")
    expect(groups.app).toMatchObject({
      appVariant: "groups",
      appName: "Groups",
      hostname: "groups.iris.to",
      nip05Domain: "iris.to",
      defaultSettings: {irisApiUrl: "https://api.iris.to"},
    })
    expect(groups.app.navItems).toContain("groups")
    expect(groups.app.navItems).not.toContain("home")
    expect(groups.outDir).toBe("dist-groups")
    expect(groups.html).toBe("<title>Iris Groups</title>")
    expect(groups.manifest).toBe("./manifest.json")
  })

  it("keeps the ordinary Iris build and its existing manifest", () => {
    const iris = resolveVariant("production")
    expect(iris.app.appVariant).toBe("iris")
    expect(iris.outDir).toBe("dist")
    expect(iris.html).toContain('<link rel="manifest" href="./manifest.json" />')
    expect(iris.manifest).toBeUndefined()
  })

  it("wires Groups PNG apple-touch-icon and manifest icons", async () => {
    const {readFileSync} = await import("node:fs")
    const source = `
      import {resolveConfig} from "vite";
      const config = await resolveConfig({logLevel: "silent"}, "build", "production");
      const branding = config.plugins.find((plugin) => plugin.name === "app-branding");
      const html = branding.transformIndexHtml.handler('<link rel="apple-touch-icon" href="./img/apple-touch-icon.png" />');
      console.log(JSON.stringify({html}));
    `
    const res = JSON.parse(
      execFileSync(process.execPath, ["--input-type=module", "-e", source], {
        cwd: process.cwd(),
        env: {...process.env, NODE_CONFIG_ENV: "groups"},
        encoding: "utf8",
      })
    )
    expect(res.html).toContain('href="./img/groups-180.png"')
    const viteConfig = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8")
    expect(viteConfig).toContain('./img/groups-192.png')
    expect(viteConfig).toContain('./img/groups-512.png')
    expect(viteConfig).toContain('./img/groups-maskable-512.png')
    for (const file of ["groups-180.png", "groups-192.png", "groups-512.png", "groups-maskable-512.png"]) {
      const bytes = readFileSync(new URL(`../public/img/${file}`, import.meta.url))
      expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    }
  })

  it("stops a Groups release when a validation step fails", async () => {
    // @ts-expect-error The release entry point is a plain Node script.
    const {runRelease} = await import("../scripts/release-groups.mjs")
    const runner = vi.fn().mockReturnValueOnce({status: 0}).mockReturnValue({status: 1})
    vi.stubEnv("HTREE_BIN", "htree")
    vi.stubEnv(
      "IRIS_NATIVE_RELEASE_GATE",
      fileURLToPath(new URL("../scripts/release-groups.mjs", import.meta.url))
    )
    try {
      expect(() => runRelease({}, runner)).toThrow("failed")
    } finally {
      vi.unstubAllEnvs()
    }
    expect(runner).toHaveBeenCalledTimes(2)
    expect(runner.mock.calls.some((call) => call[1].includes("deploy"))).toBe(false)
  })

  it("boots and publishes Groups with the native runner before deploying its Worker", async () => {
    // @ts-expect-error The release entry point is a plain Node script.
    const {runRelease} = await import("../scripts/release-groups.mjs")
    const gate = fileURLToPath(import.meta.url)
    vi.stubEnv("IRIS_NATIVE_RELEASE_GATE", gate)
    vi.stubEnv("HTREE_BIN", "htree")
    const calls: string[][] = []
    const runner = (_command: string, args: string[]) => {
      calls.push(args)
      return {status: args[0] === gate ? 1 : 0}
    }
    try {
      expect(() => runRelease({}, runner)).toThrow("failed")
      expect(calls.at(-1)).toEqual([
        gate,
        "--dist",
        expect.stringMatching(/\/dist-groups$/),
        "--tree",
        "iris-groups-site",
        "--htree",
        "htree",
      ])
      expect(calls.some((args) => args.includes("deploy"))).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
