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
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.69/fips-core-0.0.64.tgz",
    integrity:
      "sha512-5xxSTUR9/CLXlsk/N6XDtXnL7fwisgytfNF6gf9J7Jj28aroXcMivd/f8g1gUMfmZuyAZf5Lhfakh2H3qigMrw==",
  },
  "@fips/transport-webrtc": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.69/fips-transport-webrtc-0.0.68.tgz",
    integrity:
      "sha512-woi2NpwbgFRg/AK9mXi6WWlbnvzIK1EGwvqQEUYGfHD2RvTK7IAxeXxSEwRnJnpffUdP05hdvVOv4y0e/mKULw==",
  },
  "@fips/transport-websocket": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.69/fips-transport-websocket-0.0.22.tgz",
    integrity:
      "sha512-UrcCGMzlnt568WYGiwMZBxQo2WoAkUawefqTF9KgJz+hvUNpKmmBfREj9eV+/0LEGxOyYMRFuhnF+FPFAend1w==",
  },
  "nostr-pubsub": {
    url: "https://github.com/mmalmi/nostr-pubsub/releases/download/nostr-pubsub-ts-v0.5.45/nostr-pubsub-0.5.45.tgz",
    integrity:
      "sha512-OkqVide3b2jFxH5G0SDzQ35eRxDme1xDXkAL8Y85i2cWUEufb9qF0rcTVHbGSjh/sSys8V1HSX8qyu+boTWfIg==",
  },
  "@hashtree/nostr": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.66/hashtree-nostr-0.2.14.tgz",
    integrity:
      "sha512-gOmPIWQOD9wqEU2D5IMFDUeEDOeLmekBfRmSZfeKxgG1+dBoRDcLpZKQPYSXBzXbEjpJ9/wDLkmxO8T8QgOZhw==",
  },
  "@hashtree/nostr-pubsub": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.66/hashtree-nostr-pubsub-0.1.20.tgz",
    integrity:
      "sha512-3m1ghJbzpFc++N9o5thucT+ueZwO4R9iPlZ3TVrKAKV2MJY0CvYwdAXD7pIt+MULiOf7RL+n6ouwO/0n2h+koQ==",
  },
  "@hashtree/worker": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.67/hashtree-worker-0.4.38.tgz",
    integrity:
      "sha512-IyKFURj8G8iN7Vg1wcCrtfZt4hHeZoxPLfQOMcHXH4K1Xdymj/lJtbL5mxoCN2g8gsjAYJDuCkNocpdfP2vWPw==",
  },
  "@hashtree/fips-transport": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.69/hashtree-fips-transport-0.5.10.tgz",
    integrity:
      "sha512-1USJwgvu5kSGxfiuTxWak0s2zlfpAWqwNwsohODYV6hial7P/++qqo6tc/jmf8gX942TYkETbq4j5AJ8zQ7Q4Q==",
  },
  "@hashtree/dexie": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.66/hashtree-dexie-0.1.16.tgz",
    integrity:
      "sha512-nB7j5A2zmxspqds0g7eYW7Bcs31RN+lNs74PxpciINOwbCd2v4EwCjrCGUvkIMfMFHaf2PaBlAyvS7nRxkMurg==",
  },
  "@hashtree/core": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.66/hashtree-core-0.4.4.tgz",
    integrity:
      "sha512-Sh/YAsJ9mLzxijY2GCXppkVaxRdFrIg/xtMybJ4Finv/BS81UBeCFtjwU35scB2BPgemACQQ4+u+qp1Zcsy1Eg==",
  },
  "@hashtree/index": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.66/hashtree-index-0.1.23.tgz",
    integrity:
      "sha512-+Pf/5tEuPKnhIy+TxkN2TXAemwggTmsaXb3VTLRg3VzDsuROTEXJSAQYG82r4oGhbNvcXACOk7t1oP7ccoAIBA==",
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
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.66/hashtree-collection-0.2.15.tgz",
    integrity:
      "sha512-mrMmBT8kubM0NnYQm8ecobsEDS0eHZWW+ALnn9vvJYkIW1uf9eRu4ijNokiVwhg1tOSf4AMk0w+97y9pLM/UwA==",
  },
  "@hashtree/mesh": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.66/hashtree-mesh-0.3.4.tgz",
    integrity:
      "sha512-Hd4A4xsX4Yt3oAaSBY79K7dVSsTDB52T10IO87RODV6DUAutgxqALIV4//xkgt4bevB9q1lIACLjSB3Ry5b0Kg==",
  },
  "@fips/browser": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.69/fips-browser-0.0.29.tgz",
    integrity:
      "sha512-nZ3a0mXV6W9VcCPa/lwV1nnpAMCo+UMK19iDL9ChGqY02nFjvWiVB4lOxgBHWN5mPorKKfFrUNB3wcxVD5FGFQ==",
  },
  "@fips/transport-ethernet": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.69/fips-transport-ethernet-0.0.46.tgz",
    integrity:
      "sha512-T6wd1+6ZQ54/sf4i+ppaGq6eYvNKr53pWHkwO/7sgGWDm3QzZjtjqJs+g2Fx1Jw9N4OMq2XzjgeC+Bv2lS94Yw==",
  },
  "@fips/transport-memory": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.69/fips-transport-memory-0.0.24.tgz",
    integrity:
      "sha512-3U4JERiu2ft18wtMu3wNExJ5RiRGiBag1dz+98lnHF3+8vehqc3H1UprgNE1sKZNBdm3212Q55YMDwtIFKnhuA==",
  },
  "@fips/tcp": {
    url: "https://github.com/mmalmi/fips-tcp/releases/download/fips-tcp-ts-v0.2.9/fips-tcp-0.2.9.tgz",
    integrity:
      "sha512-Nw4UVlH20mUXZSN0I5YcilDMA3zaYKx+etTx0+RNm1xCiwlFKnbP0yfqd4eygZWhxbQj1TFC5nFhS6xsMJ2N/w==",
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
