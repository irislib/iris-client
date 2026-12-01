import {createHash} from "node:crypto"
import {readFile} from "node:fs/promises"

const root = new URL("../", import.meta.url)
const manifest = JSON.parse(await readFile(new URL("package.json", root), "utf8"))
const lockfile = await readFile(new URL("pnpm-lock.yaml", root), "utf8")
const packages = lockfile.split("\npackages:\n")[1]?.split("\nsnapshots:\n")[0] ?? ""

const releases = {
  "@iris/profile-events": {
    url: "https://github.com/mmalmi/iris-kit/releases/download/runtime-v0.2.15/iris-profile-events-0.2.0.tgz",
    integrity:
      "sha512-B6groCtJFzoSCQ66ovQhDkAHcSWtN/JBNyojYmxUOGm6wgi3p1oLZ5btbGby/qzMsBFLOh9uIJ4kJBVVuxHKeQ==",
  },
  "nostr-pubsub-reconcile": {
    url: "https://github.com/mmalmi/nostr-pubsub/releases/download/nostr-pubsub-reconcile-ts-v0.1.3/nostr-pubsub-reconcile-0.1.3.tgz",
    integrity:
      "sha512-XwTcDf82GcQFfCchw5m0ZMcASndT91TszSUD5TPEMzm23PmVcPXYu4PBrAdLnKZYmkkFRoI9TzXFWBaSQw1xUg==",
  },
  "@fips/core": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.68/fips-core-0.0.63.tgz",
    integrity:
      "sha512-EJ28RIWragrET0stR4rkdiOP3bsjUqOBEH0ARy7/t/uj0nbihpk4Tmo7wQWJKyFxhJvwsx4mgHp36oAiAY+/wQ==",
  },
  "@fips/transport-webrtc": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.68/fips-transport-webrtc-0.0.67.tgz",
    integrity:
      "sha512-6lkUOomu42dPlZ5UntKAsVsD1fTwOGGNtyTlFy/EhWNzcXa+aJBdR8I5K7qlWbEFyd532mPERW+SgpuMv6YzTQ==",
  },
  "@fips/transport-websocket": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.68/fips-transport-websocket-0.0.21.tgz",
    integrity:
      "sha512-dZgeF9KeRJv0lEJ1UHKWCWuYVP1+G1DHALHgdPZZDsx7+grVrpc84HrH+qSM7nu/b69XP3FD5puwi5/SRx+qaA==",
  },
  "nostr-pubsub": {
    url: "https://github.com/mmalmi/nostr-pubsub/releases/download/nostr-pubsub-ts-v0.5.44/nostr-pubsub-0.5.44.tgz",
    integrity:
      "sha512-UUvj/uzszzpM31coSwN8XlHdMzs52Ig284bQE5bj5Gm/O4QNGaiARs6ZF3xAPYbuww2JVaWmZY7mWemhe3OHrg==",
  },
  "@hashtree/nostr": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.55/hashtree-nostr-0.2.8.tgz",
    integrity:
      "sha512-XwKIaV54eRBFh0TqswNkDO+yJ+NLa5HVJxaxbM/as5mbdyG1pVsmBUQJyRaEMGVjcYtPcyR4+0OOdIU/gsdH9A==",
  },
  "@hashtree/nostr-pubsub": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.53/hashtree-nostr-pubsub-0.1.12.tgz",
    integrity:
      "sha512-nwn5lRLx9RqVLFmsDmLc/eXq43L46DcSBecrYqu4Lh2lMe6VLDaL8LkqPdfmAnSUMqyfmePYT/OVsNqBdYG7Nw==",
  },
  "@hashtree/worker": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.55/hashtree-worker-0.4.35.tgz",
    integrity:
      "sha512-B0TFdId6Lqlw4Ot66PBff//m3ePhY4QY9zx+RYiJihNoehI0JtBI5tdFUgSxoiHlbW1nok2wTm9t6Il1WYSQHw==",
  },
  "@hashtree/fips-transport": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.54/hashtree-fips-transport-0.5.5.tgz",
    integrity:
      "sha512-2irLSCqOWgDVsxLUVSuS+qYvqvYXJC9644VMvNuOPR+cBAPiayItYCHOCMJHSdOInbveVK1hpWBuVYfitHSZ+Q==",
  },
  "@hashtree/dexie": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.46/hashtree-dexie-0.1.15.tgz",
    integrity:
      "sha512-YPn2gh0QQQRMcZY3zYmkycLqBjKJhA8GEmWq2/LPSbD0441YEQPCkWvTfAgRUsXA+gvjxB51tvqev1caXylp8A==",
  },
  "@hashtree/core": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.55/hashtree-core-0.4.3.tgz",
    integrity:
      "sha512-odtfys/CGuAT0uukaIUDmpNBl9Ugvw3Ym+2O8h8m6KtQlXZsJDwJieFHYLl7B+Pb6LL5D+k3jTBrSZH2ZYJNRQ==",
  },
  "@hashtree/index": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.55/hashtree-index-0.1.16.tgz",
    integrity:
      "sha512-7EnDx8f7SjK/KNvqLNVXKbvJHSomlfWx90mIWg0RZeXJp8c3OP28WtQQobZX7imkOaPB72O8lPta2Dy9RIrhsw==",
  },
  "@iris/release-tools": {
    url: "https://github.com/mmalmi/iris-kit/releases/download/runtime-v0.2.12/iris-release-tools-0.1.2.tgz",
    integrity:
      "sha512-ZytyQLbDUYz/IcQ2rvUZZeFvT7FqwhRB3brZtuMwH7ILP/Jvui+ldDnKR8dNxxmIr02+PPyuv+VWKlRyaXCMbg==",
  },
  "nostr-double-ratchet": {
    url: "https://registry.npmjs.org/nostr-double-ratchet/-/nostr-double-ratchet-0.0.183.tgz",
    registryVersion: "0.0.183",
    integrity:
      "sha512-CPvJzniY+nItLVEQpH4jaRnmU7AMkD3kAN5yByXMgmm4MNChAk8X8HY8oJIw1riX/gW3/WKD8c+eUtSgu98DDA==",
  },
  "nostr-social-graph": {
    url: "https://github.com/mmalmi/nostr-social-graph/releases/download/v4.2.6/nostr-social-graph-4.2.6.tgz",
    integrity:
      "sha512-JND4ImunW/tH8SotXjWqvgXH0sCEX2xYiRHwAWnBRN2zkDk0WPmMcrK3qBIztGML03uMv4Dfjl8M5K/ykBKz1A==",
  },
  "@hashtree/collection": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.27/hashtree-collection-0.2.11.tgz",
    integrity:
      "sha512-FI6cVBneXSgOEAEeZH6Yv12eC+pZpG2kTCHc9Bt4+bW6Vu0nVNo5V3Gtt5Dk9p8l7G47sq/R9CBbo6A0D+dVwA==",
  },
  "@hashtree/mesh": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.27/hashtree-mesh-0.3.3.tgz",
    integrity:
      "sha512-fiLvKjbEO1J/fuj6wcLGjI3RPsPrGgSuc2O+QqN/vX3OSHI7uPS+feH49vFduUMHYM79Yvsrq6MV2XDUiGq59A==",
  },
  "@fips/browser": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.68/fips-browser-0.0.28.tgz",
    integrity:
      "sha512-08aSc0SM1Dx+IJxe6aCC4JbUrvZTTIeoi4UCJ4JP2DlWtwiYboSyzf9UqLigY3xGLdZIrD/2dO3lLnCQoE/LYg==",
  },
  "@fips/transport-ethernet": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.68/fips-transport-ethernet-0.0.45.tgz",
    integrity:
      "sha512-6NNm/kldd8NVSv4KWa1Y9sno/PpUj6CbM416gHXqHW7U6P/ji+KhhtqW/23/6vBrMDEmCAGRD+naz2G1Yjl7Jw==",
  },
  "@fips/transport-memory": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.68/fips-transport-memory-0.0.23.tgz",
    integrity:
      "sha512-FafPQjUIfnpyzBx0Pec58/WKv3PCFPUf6WBwDJBVpbKDtci4Rrc3DLCrrxifIFCwy8tdI18WR9HtLruLdWCm7w==",
  },
  "@fips/tcp": {
    url: "https://github.com/mmalmi/fips-tcp/releases/download/fips-tcp-ts-v0.2.6/fips-tcp-0.2.6.tgz",
    integrity:
      "sha512-lXQHNwTZEyXGYWqzRlNyKpb2UgNWJOon6HljbY1F1Ey49Q9IoE/kdF84gaTkrCpMPS8M/A6y5FTaFPOLl60+bw==",
  },
}

const declared = {...manifest.dependencies, ...manifest.devDependencies}
for (const [name, specifier] of Object.entries(declared)) {
  if (specifier.startsWith("file:") || specifier.startsWith("link:")) {
    throw new Error(`${name} must not depend on a mutable sibling workspace`)
  }
}
if (/\b(?:file|link):\.\.\//.test(lockfile)) {
  throw new Error("Lockfile must not resolve mutable sibling workspaces")
}
// The corrected runtime cohort is shared by every direct and nested consumer.
// Runtime54 preserves original URLs for unchanged Hashtree packages.
const cohort = Object.keys(releases).filter(
  (name) =>
    name.startsWith("@hashtree/") ||
    name.startsWith("@fips/") ||
    name === "nostr-pubsub" ||
    name === "nostr-social-graph"
)
for (const name of cohort) {
  if (manifest.pnpm?.overrides?.[name] !== releases[name].url) {
    throw new Error(`${name} must override all consumers with its verified release`)
  }
}
for (const name of Object.keys(manifest.pnpm?.overrides ?? {})) {
  if (name.includes(">") && cohort.includes(name.split(">").at(-1))) {
    throw new Error(`Parent-specific override ${name} splits the verified runtime cohort`)
  }
}

for (const [name, release] of Object.entries(releases)) {
  if (name in declared && declared[name] !== release.url) {
    throw new Error(`${name} must use immutable release ${release.url}`)
  }

  // pnpm normalizes registry tarball URLs to an exact version and integrity.
  const resolution = release.registryVersion ?? release.url
  const quotedKey = `  '${name}@${resolution}':`
  const plainKey = `  ${name}@${resolution}:`
  const start = Math.max(packages.indexOf(quotedKey), packages.indexOf(plainKey))
  const end = packages.indexOf("\n\n", start)
  const entry = start >= 0 ? packages.slice(start, end < 0 ? undefined : end) : ""
  const entries = packages
    .split("\n")
    .filter((line) => line.startsWith(`  '${name}@`) || line.startsWith(`  ${name}@`))
  if (start < 0 && entries.length === 0 && !(name in declared)) continue
  if (entries.length !== 1) {
    throw new Error(`${name} must have exactly one verified runtime resolution`)
  }
  if (
    (!release.registryVersion && !entry.includes(`tarball: ${release.url}`)) ||
    !entry.includes(`integrity: ${release.integrity}`)
  ) {
    throw new Error(`${name} lock entry is missing its verified release integrity`)
  }
  const transportPatch = {
    "@fips/transport-webrtc": "patches/fips-transport-webrtc.patch",
    "@hashtree/fips-transport": "patches/hashtree-fips-transport.patch",
  }[name]
  if (transportPatch) {
    const version = entry.match(/^    version: (\S+)$/m)?.[1]
    const selector = `${name}@${version}`
    const hash = lockfile.split(`\n  '${selector}':\n    hash: `)[1]?.split("\n")[0]
    if (
      manifest.pnpm?.patchedDependencies?.[selector] !== transportPatch ||
      !hash ||
      !lockfile
        .split("\nsnapshots:\n")[1]
        .includes(`\n  '${name}@${release.url}(patch_hash=${hash})`)
    ) {
      throw new Error(`${name} must use its consumer patch for the installed version`)
    }
  }
}

const corePackages = lockfile.split("\nsnapshots:")[0].match(/^  '@fips\/core@/gm) ?? []
if (corePackages.length !== 1) {
  throw new Error("All peer transports must share one FIPS core package")
}

// The on-device search model is shipped with the app and loaded on demand.
const searchAssets = {
  "search-tag-head.json":
    "7abebd58ec9bf8b94322a362236ee0a983cf0dae1cf590efcea60c98777a8442",
  "search-minilm-gpu.onnx":
    "92c024a385492196a88dd8043617176929952ece58f763683c3eeec7902856d4",
  "search-minilm-q8.onnx":
    "b190f50dd46296b9895ae8f274c3455762d08610f8788f4a9bd15019f4f7160c",
  "search-tokenizer.json":
    "2fc687b11de0bc1b3d8348f92e3b49ef1089a621506c7661fbf3248fcd54947e",
  "tokenizer_config.json":
    "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3",
  "search-keywords.bin":
    "445e2f19b506873911325f594bb620dd156ac0c7ced05e1dbfba34a7814ed866",
}
for (const [name, expected] of Object.entries(searchAssets)) {
  const bytes = await readFile(new URL(`src/lib/post-search/model/${name}`, root))
  if (createHash("sha256").update(bytes).digest("hex") !== expected) {
    throw new Error(`Search asset integrity mismatch: ${name}`)
  }
}

console.log("Verified immutable shared runtime releases and search assets")
