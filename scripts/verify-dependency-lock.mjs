import {createHash} from "node:crypto"
import {readFile} from "node:fs/promises"

const root = new URL("../", import.meta.url)
const manifest = JSON.parse(await readFile(new URL("package.json", root), "utf8"))
const lockfile = await readFile(new URL("pnpm-lock.yaml", root), "utf8")
const packages = lockfile.split("\npackages:\n")[1]?.split("\nsnapshots:\n")[0] ?? ""

const releases = {
  "@iris/identity": {
    url: "https://github.com/mmalmi/iris-kit/releases/download/runtime-v0.2.30/iris-identity-0.5.5.tgz",
    integrity:
      "sha512-iaDVolfkja8mxBIxcvXwaevT0TbnYdAKufQAPxqX6zlP4Mv1o+1pxCeLj+pMuU21xTx9VBxSQ7A5h9go7FWJfw==",
  },
  "@iris/nostr-content": {
    url: "https://github.com/mmalmi/iris-kit/releases/download/runtime-v0.2.24/iris-nostr-content-0.1.0.tgz",
    integrity:
      "sha512-UQRfMcVvjc9FwjrABC0CB3YAw5lr/iBCUAHGrORqxM7R71SNownFlCi8UrTr4aPA9e1DR176DoLrDPI6mAEr4g==",
  },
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
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.70/fips-core-0.0.65.tgz",
    integrity:
      "sha512-TMJyKDXPvti83C1Im0h96a/ysf9Cz47jnfFAt3RfVb2KnQ6F3xejnjihzvPPN+T0gFVK6bWnYVdWBCgMIzds5g==",
  },
  "@fips/transport-webrtc": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.70/fips-transport-webrtc-0.0.69.tgz",
    integrity:
      "sha512-o0DkazRYhOkh8LerHBXIbFG6timejigDD8331py5VFGxSOOeu6yUDkQbhH4GJwA1rF8pRaqIHcV1L6pDnEzANQ==",
  },
  "@fips/transport-websocket": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.70/fips-transport-websocket-0.0.23.tgz",
    integrity:
      "sha512-UZy48N4j7GZVYkdwH0frLXgLiOIfB7XsUSo67ef6NdHrb3vjgNFF7vIRUH5nthEPHwn6WH1TiCiEYTofFndnlQ==",
  },
  "nostr-pubsub": {
    url: "https://github.com/mmalmi/nostr-pubsub/releases/download/nostr-pubsub-ts-v0.5.50/nostr-pubsub-0.5.50.tgz",
    integrity:
      "sha512-aKdeuCT203ciEiJ4Xn9VDIvBVCyBEOjWnczx054AOt5I/6OwwbTm2xyOi4nMQs7yUbR6r6C9kXOQg8WlWT7Wtw==",
  },
  "@hashtree/nostr": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.71/hashtree-nostr-0.2.15.tgz",
    integrity:
      "sha512-/aMg17PV6wyOK0Swerd9FJr9idI65FFChSfHHK9HICZfgvJMhbHlFUXdAKizX9fECEA+Dw+AHVtrKvWBOPImLQ==",
  },
  "@hashtree/nostr-pubsub": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.75/hashtree-nostr-pubsub-0.1.22.tgz",
    integrity:
      "sha512-IrnhcDe1FsrU7pTn1HR8TnyeE26cd1SRjRY7lcMhCSZgrnrw9f/Dn8C9qiHuJODYZumEy3F3fT0AZW4bDjf4zA==",
  },
  "@hashtree/worker": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.75/hashtree-worker-0.4.44.tgz",
    integrity:
      "sha512-EyQZZtjahmk8rYtry1ZA8gxtd622vT3LQLkYKxRprfVUFQKweONpqwwD9bB1mOOUVVN+jFYywpp716Wf0CbSfg==",
  },
  "@hashtree/fips-transport": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.75/hashtree-fips-transport-0.5.11.tgz",
    integrity:
      "sha512-VFc7/I3gOJ90v84FJwjepUio0vVQjXifwOck652CGCBN4lz07RqPNKCtsl8S/B4gOrAdFFRT1t0Bq5K9ser+/Q==",
  },
  "@hashtree/dexie": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.72/hashtree-dexie-0.1.18.tgz",
    integrity:
      "sha512-hOtLKDVpyjfCTc3psPzxCbZvNNIpSFajqoOQ7Wvql5AIusY90OEkX7MeSNwy8ui+Nf4n+WwzWTmjeyQ7CLx7+A==",
  },
  "@hashtree/core": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.71/hashtree-core-0.4.6.tgz",
    integrity:
      "sha512-TEj6L70hZrOkymftVo08UQSd0HQHz+R7BFYel1XrL/RJTnq2hAmbRYMVSHhCzyh2HPK489hO4GlYwP7Jubqlvg==",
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
    url: "https://github.com/mmalmi/nostr-social-graph/releases/download/v4.2.10/nostr-social-graph-4.2.10.tgz",
    integrity:
      "sha512-/zhmWzwf++mvZrNfBLZsf8zuLxNibNu1ry2F6we+b6hxfIk1jiuIMn/3zfQuFDDawsTUq7ilFMuKdAqpcyV0yg==",
  },
  "@hashtree/collection": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.66/hashtree-collection-0.2.15.tgz",
    integrity:
      "sha512-mrMmBT8kubM0NnYQm8ecobsEDS0eHZWW+ALnn9vvJYkIW1uf9eRu4ijNokiVwhg1tOSf4AMk0w+97y9pLM/UwA==",
  },
  "@hashtree/mesh": {
    url: "https://github.com/mmalmi/hashtree/releases/download/hashtree-ts-runtime-v0.5.71/hashtree-mesh-0.3.5.tgz",
    integrity:
      "sha512-XkfW9Z+9TYSIzcpRGHtMXhoUm+Ol2N1RtUiZXxoEmaDUaVaLlpgGBNaujpcRmeDYX0IoGmYQ8v2eqOe7pTJjGg==",
  },
  "@fips/browser": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.70/fips-browser-0.0.30.tgz",
    integrity:
      "sha512-h3vpF9wDh2Exn3Ifv2rajGIa8qpyi/MMQkn6Z2CqWnQwIWMethYVqMmlW/htwtJ2pKeqgJBwEMSQ7BDcmFnl1w==",
  },
  "@fips/transport-ethernet": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.70/fips-transport-ethernet-0.0.47.tgz",
    integrity:
      "sha512-4on1oCLIU63sK9qezr1OkAQkkXCuFIqffqqEF9M6zboy1Y/zBt/IP9jJYcvGhCw5rCq7YpICUou/g5NGuW5ykg==",
  },
  "@fips/transport-memory": {
    url: "https://github.com/mmalmi/fips-ts/releases/download/runtime-v0.0.70/fips-transport-memory-0.0.25.tgz",
    integrity:
      "sha512-TSmHvGnoYSuhN5DQD9wOxmUdXEWkVNNU8eEEEOLQYRuzpatg2eN4U96jIRmle6nDBiXFbo6RpgFwrCpLI6tLFA==",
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
