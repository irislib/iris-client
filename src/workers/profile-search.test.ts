import {beforeEach, describe, expect, it, vi} from "vitest"
import {finalizeEvent, generateSecretKey, getEventHash, getPublicKey} from "nostr-tools"

function signedProfileEvent(
  secretKey: Uint8Array,
  created_at: number,
  profile: Record<string, unknown>
) {
  return finalizeEvent(
    {
      kind: 0,
      created_at,
      tags: [],
      content: JSON.stringify(profile),
    },
    secretKey
  )
}

function encodeEventBytes(event: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(event))
}

import {
  buildProfileSearchResult,
  hasProfileSearchExactMatch,
  hasProfileSearchTextMatch,
} from "../utils/profileSearchData"

const searchMock = vi.fn()
const searchLinksMock = vi.fn()
const readFileMock = vi.fn()
const listDirectoryMock = vi.fn()
const cacheGetMock = vi.fn()
const cachePutMock = vi.fn()
const profilesPutMock = vi.fn()
const nhashDecodeMock = vi.fn()
const nhashEncodeMock = vi.fn()

vi.mock("@hashtree/index", () => ({
  SearchIndex: vi.fn().mockImplementation(function () {
    return {
      parseKeywords: (query: string) => [query.toLowerCase()],
      search: searchMock,
      searchLinks: searchLinksMock,
    }
  }),
}))

vi.mock("@hashtree/core", () => ({
  BlossomStore: vi.fn().mockImplementation(function () {
    return {}
  }),
  MemoryStore: vi.fn().mockImplementation(function () {
    return {}
  }),
  FallbackStore: vi.fn().mockImplementation(function ({
    fallbacks,
  }: {
    fallbacks: unknown[]
  }) {
    return fallbacks[0] ?? {}
  }),
  LinkType: {
    Blob: "blob",
    File: "file",
    Dir: "dir",
  },
  HashTree: vi.fn().mockImplementation(function () {
    return {
      readFile: readFileMock,
      listDirectory: listDirectoryMock,
    }
  }),
  nhashDecode: nhashDecodeMock,
  nhashEncode: nhashEncodeMock,
}))

vi.mock("@/lib/nostr/cache", () => ({
  db: {
    profiles: {
      put: profilesPutMock,
    },
    cacheData: {
      get: cacheGetMock,
      put: cachePutMock,
    },
  },
}))

async function loadProfileSearchModule() {
  return import("./profile-search")
}

describe("profile search index", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.unstubAllEnvs()
    searchMock.mockReset()
    searchMock.mockResolvedValue([])
    searchLinksMock.mockReset()
    searchLinksMock.mockResolvedValue([])
    readFileMock.mockReset()
    readFileMock.mockResolvedValue(null)
    listDirectoryMock.mockReset()
    listDirectoryMock.mockResolvedValue([])
    cacheGetMock.mockReset()
    cacheGetMock.mockResolvedValue(undefined)
    cachePutMock.mockReset()
    cachePutMock.mockResolvedValue(undefined)
    profilesPutMock.mockReset()
    profilesPutMock.mockResolvedValue(undefined)
    nhashDecodeMock.mockReset()
    nhashDecodeMock.mockImplementation((value: string) => ({
      hash: new Uint8Array([value === "nhash1live" ? 9 : 1]),
      key: new Uint8Array([value === "nhash1live" ? 8 : 2]),
    }))
    nhashEncodeMock.mockReset()
    nhashEncodeMock.mockImplementation((cid: {hash: Uint8Array}) =>
      cid.hash[0] === 9 ? "nhash1live" : "nhash1snapshot"
    )
  })

  it("indexes alias name variants alongside the primary name", async () => {
    const {initSearchIndex, searchProfiles} = await loadProfileSearchModule()

    initSearchIndex([
      {
        pubKey: "pubkey-1",
        name: "sirius",
        aliases: ["Martti Malmi"],
      },
    ])

    const results = await searchProfiles("martti")

    expect(results[0]?.item.pubKey).toBe("pubkey-1")
    expect(results[0]?.item.name).toBe("sirius")
  })

  it("keeps Fuse fuzzy local matches for previously cached profiles", async () => {
    const {initSearchIndex, searchProfiles} = await loadProfileSearchModule()

    initSearchIndex([
      {
        pubKey: "pubkey-mikko",
        name: "Mikko Koljander",
        created_at: 200,
      },
    ])

    const results = await searchProfiles("kajan")

    expect(results[0]?.item.pubKey).toBe("pubkey-mikko")
    expect(results[0]?.item.name).toBe("Mikko Koljander")
  })

  it("does not let an older profile event replace a newer cached name", async () => {
    const {initSearchIndex, searchProfiles, updateSearchIndex} =
      await loadProfileSearchModule()

    initSearchIndex([
      {
        pubKey: "pubkey-1",
        name: "sirius",
        created_at: 200,
      },
    ])

    updateSearchIndex({
      pubKey: "pubkey-1",
      name: "Martti Malmi",
      created_at: 100,
    })

    expect((await searchProfiles("sirius"))[0]?.item.pubKey).toBe("pubkey-1")
    expect(await searchProfiles("martti")).toHaveLength(0)
  })

  it("replaces a cached profile with a newer event and indexes unseen profiles", async () => {
    const {initSearchIndex, searchLocalProfiles, updateSearchIndex} =
      await loadProfileSearchModule()

    initSearchIndex([{pubKey: "pubkey-1", name: "sirius", created_at: 100}])
    updateSearchIndex({pubKey: "pubkey-1", name: "Martti Malmi", created_at: 200})
    updateSearchIndex({pubKey: "pubkey-2", name: "Satoshi", created_at: 50})

    expect(searchLocalProfiles("sirius")).toHaveLength(0)
    expect(searchLocalProfiles("martti").map((hit) => hit.item.pubKey)).toEqual([
      "pubkey-1",
    ])
    expect(searchLocalProfiles("satoshi").map((hit) => hit.item.pubKey)).toEqual([
      "pubkey-2",
    ])
  })

  it("ranks names without regard to the letters in a public key", async () => {
    const {initSearchIndex, searchLocalProfiles} = await loadProfileSearchModule()
    const plainKey = "7".repeat(64)
    const lookalikeKey = "da0e" + "7".repeat(60)

    initSearchIndex([
      {pubKey: plainKey, name: "dave"},
      {pubKey: lookalikeKey, name: "dave"},
      {pubKey: "dafe" + "1".repeat(60), name: "zzzz qqqq"},
    ])

    const hits = searchLocalProfiles("dave")
    expect(hits.map((hit) => hit.item.pubKey).sort()).toEqual([plainKey, lookalikeKey])
    expect(hits[0].score).toBe(hits[1].score)
  })

  it("finds a profile by the start of its hex public key", async () => {
    const {initSearchIndex, searchLocalProfiles} = await loadProfileSearchModule()
    const pubKey = "deadbeef" + "12".repeat(28)

    initSearchIndex([
      {pubKey, name: "Carol"},
      {pubKey: "12" + pubKey.slice(2), name: "Mallory"},
    ])

    expect(searchLocalProfiles("DEADBEEF12").map((hit) => hit.item.pubKey)).toEqual([
      pubKey,
    ])
    expect(searchLocalProfiles("deadbee")).toHaveLength(0)
  })

  it("uses all supported profile name fields while keeping the best display name", () => {
    const searchProfile = buildProfileSearchResult(
      "pubkey-1",
      {
        display_name: "sirius",
        displayName: "Sirius",
        name: "Martti Malmi",
        username: "mmalmi",
        nip05: "siriusdev@iris.to",
        picture: "https://cdn.iris.to/sirius.png",
      },
      200
    )

    expect(searchProfile).toEqual({
      pubKey: "pubkey-1",
      name: "sirius",
      aliases: ["Martti Malmi", "mmalmi"],
      nip05: "siriusdev",
      picture: "https://cdn.iris.to/sirius.png",
      created_at: 200,
    })
  })

  it("treats exact profile term matches as stronger than generic prefix matches", () => {
    expect(
      hasProfileSearchExactMatch(
        {
          name: "jack",
          aliases: ["Jack Dorsey"],
          nip05: "jack",
        },
        "jack"
      )
    ).toBe(true)
    expect(
      hasProfileSearchExactMatch(
        {
          name: "Jackless",
          aliases: ["jackson"],
          nip05: "jackson",
        },
        "jack"
      )
    ).toBe(false)
  })

  it("filters unrelated fuzzy matches that do not actually contain the query text", () => {
    expect(
      hasProfileSearchTextMatch(
        {
          name: "Sirius",
          aliases: ["Martti Malmi"],
          nip05: "siriusdev",
          pubKey: "pubkey-1",
        },
        "petri"
      )
    ).toBe(false)
    expect(
      hasProfileSearchTextMatch(
        {
          name: "Petri Lampinen",
          aliases: ["Petri"],
          nip05: "petri",
          pubKey: "pubkey-2",
        },
        "petri"
      )
    ).toBe(true)
  })

  it("uses index keys when no inline profile metadata is available", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "nhash1testprofileindex")

    listDirectoryMock.mockImplementation(async (cid: {hash: Uint8Array}) => {
      if (cid.hash[0] !== 1) {
        return []
      }

      return [
        {
          name: "p:mikko:pubkey-mikko",
          type: "blob",
          cid: {hash: new Uint8Array([3]), key: new Uint8Array([4])},
          size: 123,
        },
        {
          name: "p:mila:pubkey-mila",
          type: "blob",
          cid: {hash: new Uint8Array([5]), key: new Uint8Array([6])},
          size: 123,
        },
      ]
    })

    const {initSearchIndex, searchProfiles} = await loadProfileSearchModule()
    initSearchIndex([])

    const results = await searchProfiles("mi")

    expect(results.map((result) => result.item.pubKey)).toEqual([
      "pubkey-mila",
      "pubkey-mikko",
    ])
    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          item: expect.objectContaining({
            pubKey: "pubkey-mikko",
            name: "",
            aliases: ["mikko"],
          }),
        }),
      ])
    )
    expect(readFileMock).not.toHaveBeenCalled()
    expect(searchMock).toHaveBeenCalledTimes(1)
  })

  it("queries remote hashtree profile search results when the local cache misses", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "nhash1testprofileindex")

    const remoteKey = generateSecretKey()
    const remotePubKey = getPublicKey(remoteKey)
    searchLinksMock.mockResolvedValue([
      {
        id: remotePubKey,
        cid: {hash: new Uint8Array([3]), key: new Uint8Array([4])},
        score: 2,
      },
    ])
    readFileMock.mockResolvedValue(
      encodeEventBytes(
        signedProfileEvent(remoteKey, 321, {
          display_name: "Remote Sirius",
          nip05: "remote@iris.to",
        })
      )
    )

    const {initSearchIndex, searchProfiles} = await loadProfileSearchModule()
    initSearchIndex([])

    const first = await searchProfiles("remote")
    const second = await searchProfiles("remote")

    expect(first[0]?.item).toMatchObject({
      pubKey: remotePubKey,
      name: "Remote Sirius",
      created_at: 321,
    })
    expect(second[0]?.item.pubKey).toBe(remotePubKey)
    expect(readFileMock).toHaveBeenCalledTimes(1)
  })

  it("keeps indexed names available for ranking even when matching keys exist", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "nhash1testprofileindex")
    listDirectoryMock.mockResolvedValue([
      {
        name: "p:ben:pubkey-ben",
        type: "blob",
        cid: {hash: new Uint8Array([3])},
        size: 123,
      },
    ])
    searchMock.mockResolvedValue([
      {id: "pubkey-ben", value: JSON.stringify({name: "Ben"}), score: 1},
    ])
    const {searchRemoteProfiles} = await loadProfileSearchModule()
    expect(await searchRemoteProfiles("ben")).toMatchObject([
      {item: {pubKey: "pubkey-ben", name: "Ben"}},
    ])
  })

  it("uses a cached tree snapshot first, then refreshes npub/treeName roots when newer data exists", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "npub1owner/profile-search")

    cacheGetMock.mockResolvedValue({
      key: "profile-search-root:npub1owner/profile-search",
      data: {
        nhash: "nhash1snapshot",
        eventId: "event-old",
        createdAt: 100,
      },
      cachedAt: Date.now(),
    })

    const liveKey = generateSecretKey()
    const livePubKey = getPublicKey(liveKey)
    searchLinksMock.mockImplementation(async (root: {hash: Uint8Array}) => {
      if (root.hash[0] === 1) {
        return []
      }

      return [
        {
          id: livePubKey,
          cid: {hash: new Uint8Array([3]), key: new Uint8Array([4])},
          score: 1,
        },
      ]
    })
    readFileMock.mockResolvedValue(
      encodeEventBytes(
        signedProfileEvent(liveKey, 456, {
          display_name: "Live Derek",
        })
      )
    )

    const {initSearchIndex, searchProfiles, setRemoteProfileSearchTreeResolver} =
      await loadProfileSearchModule()

    setRemoteProfileSearchTreeResolver(async () => ({
      root: {hash: new Uint8Array([9]), key: new Uint8Array([8])},
      eventId: "event-new",
      createdAt: 200,
    }))
    initSearchIndex([])

    const results = await searchProfiles("derek")

    expect(results[0]?.item).toMatchObject({
      pubKey: livePubKey,
      name: "Live Derek",
      created_at: 456,
    })
    expect(searchLinksMock).toHaveBeenCalledTimes(2)
    expect(searchLinksMock.mock.calls[0]?.[0]).toMatchObject({
      hash: new Uint8Array([1]),
      key: new Uint8Array([2]),
    })
    expect(searchLinksMock.mock.calls[1]?.[0]).toMatchObject({
      hash: new Uint8Array([9]),
      key: new Uint8Array([8]),
    })
    expect(cachePutMock).toHaveBeenCalledWith({
      key: "profile-search-root:npub1owner/profile-search",
      data: {
        nhash: "nhash1live",
        eventId: "event-new",
        createdAt: 200,
      },
      cachedAt: expect.any(Number),
    })
  })

  it("recovers from an unavailable snapshot through the current publication", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "npub1owner/profile-search")
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX_SNAPSHOT", "nhash1snapshot")
    listDirectoryMock.mockImplementation(async (root: {hash: Uint8Array}) => {
      if (root.hash[0] === 1) throw new Error("Snapshot unavailable")
      return []
    })
    searchMock.mockResolvedValue([
      {
        id: "pubkey-live",
        value: JSON.stringify({pubkey: "pubkey-live", name: "Derek"}),
        score: 1,
      },
    ])
    const {searchRemoteProfiles, setRemoteProfileSearchTreeResolver} =
      await loadProfileSearchModule()
    setRemoteProfileSearchTreeResolver(async () => ({
      root: {hash: new Uint8Array([9]), key: new Uint8Array([8])},
      eventId: "event-new",
      createdAt: 200,
    }))

    expect(await searchRemoteProfiles("derek")).toMatchObject([
      {item: {pubKey: "pubkey-live", name: "Derek"}, source: "remote"},
    ])
  })

  it("uses an env-provided snapshot root for npub/treeName when Dexie has no cached root yet", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "npub1owner/profile-search")
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX_SNAPSHOT", "nhash1snapshot")

    const snapshotKey = generateSecretKey()
    const snapshotPubKey = getPublicKey(snapshotKey)
    searchLinksMock.mockResolvedValue([
      {
        id: snapshotPubKey,
        cid: {hash: new Uint8Array([3]), key: new Uint8Array([4])},
        score: 1,
      },
    ])
    readFileMock.mockResolvedValue(
      encodeEventBytes(
        signedProfileEvent(snapshotKey, 789, {
          display_name: "Snapshot Sirius",
        })
      )
    )

    const {initSearchIndex, searchProfiles, setRemoteProfileSearchTreeResolver} =
      await loadProfileSearchModule()

    setRemoteProfileSearchTreeResolver(async () => null)
    initSearchIndex([])

    const results = await searchProfiles("sirius")

    expect(results[0]?.item).toMatchObject({
      pubKey: snapshotPubKey,
      name: "Snapshot Sirius",
      created_at: 789,
    })
    expect(searchLinksMock).toHaveBeenCalledTimes(1)
    expect(searchLinksMock.mock.calls[0]?.[0]).toMatchObject({
      hash: new Uint8Array([1]),
      key: new Uint8Array([2]),
    })
  })

  it("prefers the shipped snapshot over a stale cached root when no live binding is available", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "npub1owner/profile-search")
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX_SNAPSHOT", "nhash1snapshot-new")

    cacheGetMock.mockResolvedValue({
      key: "profile-search-root:npub1owner/profile-search",
      data: {
        nhash: "nhash1cached-old",
        eventId: "event-old",
        createdAt: 100,
      },
      cachedAt: Date.now(),
    })

    nhashDecodeMock.mockImplementation((value: string) => {
      if (value === "nhash1cached-old") {
        return {
          hash: new Uint8Array([7]),
          key: new Uint8Array([6]),
        }
      }

      if (value === "nhash1snapshot-new") {
        return {
          hash: new Uint8Array([1]),
          key: new Uint8Array([2]),
        }
      }

      return {
        hash: new Uint8Array([9]),
        key: new Uint8Array([8]),
      }
    })

    const petriKey = generateSecretKey()
    const petriPubKey = getPublicKey(petriKey)
    searchLinksMock.mockImplementation(async (root: {hash: Uint8Array}) => {
      if (root.hash[0] !== 1) {
        return []
      }

      return [
        {
          id: petriPubKey,
          cid: {hash: new Uint8Array([3]), key: new Uint8Array([4])},
          score: 1,
        },
      ]
    })
    readFileMock.mockResolvedValue(
      encodeEventBytes(
        signedProfileEvent(petriKey, 789, {
          display_name: "Petri",
        })
      )
    )

    const {initSearchIndex, searchProfiles, setRemoteProfileSearchTreeResolver} =
      await loadProfileSearchModule()

    setRemoteProfileSearchTreeResolver(async () => null)
    initSearchIndex([])

    const results = await searchProfiles("petri")

    expect(results[0]?.item).toMatchObject({
      pubKey: petriPubKey,
      name: "Petri",
      created_at: 789,
    })
    expect(searchLinksMock).toHaveBeenCalledTimes(1)
    expect(searchLinksMock.mock.calls[0]?.[0]).toMatchObject({
      hash: new Uint8Array([1]),
      key: new Uint8Array([2]),
    })
  })

  it("fetches a wider remote candidate set so jack is not dropped outside the first 20 hits", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "nhash1testprofileindex")

    const candidateKeys = Array.from({length: 64}, () => generateSecretKey())
    const candidatePubKeys = candidateKeys.map((key) => getPublicKey(key))
    const jackPubKey = candidatePubKeys[40]!

    searchLinksMock.mockImplementation(async (_root, _prefix, _query, options) => {
      expect(options).toEqual({limit: 64})

      return Array.from({length: 64}, (_, index) => ({
        id: candidatePubKeys[index]!,
        cid: {
          hash: new Uint8Array([index + 1]),
          key: new Uint8Array([index + 101]),
        },
        score: index,
      }))
    })

    readFileMock.mockImplementation(async (cid: {hash: Uint8Array}) => {
      const index = cid.hash[0] - 1
      if (index === 40) {
        return encodeEventBytes(
          signedProfileEvent(candidateKeys[40]!, 500, {
            display_name: "jack",
            name: "Jack Dorsey",
            nip05: "jack@cash.app",
          })
        )
      }

      return encodeEventBytes(
        signedProfileEvent(candidateKeys[index]!, 100, {
          display_name: `jack fan ${index}`,
        })
      )
    })

    const {initSearchIndex, searchProfiles} = await loadProfileSearchModule()
    initSearchIndex([])

    const results = await searchProfiles("jack")

    expect(results.some((result) => result.item.pubKey === jackPubKey)).toBe(true)
  })

  it("uses a smaller remote candidate window for very short queries", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "nhash1testprofileindex")

    searchMock.mockImplementation(async (_root, _prefix, query, options) => {
      if (query === "mi") {
        expect(options).toEqual({limit: 8})
      } else if (query === "mik") {
        expect(options).toEqual({limit: 16})
      } else {
        expect(options).toEqual({limit: 64})
      }

      return [
        {
          id: `pubkey-${query}`,
          value: JSON.stringify({
            pubkey: `pubkey-${query}`,
            name: `name-${query}`,
            created_at: 123,
          }),
          score: 1,
        },
      ]
    })

    const {initSearchIndex, searchProfiles} = await loadProfileSearchModule()
    initSearchIndex([])

    await searchProfiles("mi")
    await searchProfiles("mik")
    await searchProfiles("mikk")
  })

  it("emits local search results before the delayed remote lookup finishes", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "nhash1testprofileindex")

    let resolveRemoteProfile: ((value: Uint8Array) => void) | null = null

    const remoteMilKey = generateSecretKey()
    const remoteMilPubKey = getPublicKey(remoteMilKey)
    searchLinksMock.mockResolvedValue([
      {
        id: remoteMilPubKey,
        cid: {
          hash: new Uint8Array([1]),
          key: new Uint8Array([101]),
        },
        score: 2,
      },
    ])

    readFileMock.mockImplementation(
      async () =>
        new Promise<Uint8Array>((resolve) => {
          resolveRemoteProfile = resolve
        })
    )

    const {initSearchIndex, searchProfilesWithProgress} = await loadProfileSearchModule()
    initSearchIndex([
      {
        pubKey: "pubkey-local",
        name: "mil local",
        created_at: 50,
      },
    ])

    const updates: string[][] = []
    let completed = false
    const pending = searchProfilesWithProgress("mil", (results) => {
      updates.push(results.map((result) => result.item.pubKey))
    }).then((results) => {
      completed = true
      return results
    })

    await vi.waitFor(() => {
      expect(completed).toBe(false)
      expect(updates).toContainEqual(["pubkey-local"])
    })

    await vi.waitFor(() => {
      expect(readFileMock).toHaveBeenCalledTimes(1)
      expect(resolveRemoteProfile).toBeTypeOf("function")
    })

    resolveRemoteProfile!(
      encodeEventBytes(
        signedProfileEvent(remoteMilKey, 120, {
          display_name: "mil remote",
        })
      )
    )

    const results = await pending

    expect(results).toHaveLength(2)
    expect(results.map((result) => result.item.pubKey)).toEqual([
      "pubkey-local",
      remoteMilPubKey,
    ])
  })

  it("renders remote metadata hits immediately and hydrates mirrored events in the background", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "nhash1testprofileindex")

    let resolveRemoteEvent: ((value: Uint8Array) => void) | null = null

    const petriKey = generateSecretKey()
    const petriPubKey = getPublicKey(petriKey)
    searchMock.mockResolvedValue([
      {
        id: petriPubKey,
        value: JSON.stringify({
          pubkey: petriPubKey,
          name: "Petri",
          aliases: ["Petri Repo"],
          nip05: "petri",
          created_at: 111,
          event_nhash: "nhash1event",
        }),
        score: 2,
      },
    ])
    nhashDecodeMock.mockImplementation((value: string) => {
      if (value === "nhash1event") {
        return {
          hash: new Uint8Array([7]),
          key: new Uint8Array([8]),
        }
      }
      return {
        hash: new Uint8Array([1]),
        key: new Uint8Array([2]),
      }
    })
    readFileMock.mockImplementation(
      async () =>
        new Promise<Uint8Array>((resolve) => {
          resolveRemoteEvent = resolve
        })
    )

    const {initSearchIndex, searchProfilesWithProgress} = await loadProfileSearchModule()
    initSearchIndex([])

    const updates: Array<
      Array<{
        pubKey: string
        name: string
        picture?: string
        nip05?: string
        created_at?: number
      }>
    > = []
    const results = await searchProfilesWithProgress("petri", (hits) => {
      updates.push(
        hits.map((hit) => ({
          pubKey: hit.item.pubKey,
          name: hit.item.name,
          picture: hit.item.picture,
          nip05: hit.item.nip05,
          created_at: hit.item.created_at,
        }))
      )
    })

    expect(results).toHaveLength(1)
    expect(results[0]?.item).toMatchObject({
      pubKey: petriPubKey,
      name: "Petri",
      aliases: ["Petri Repo"],
      nip05: "petri",
      created_at: 111,
    })
    expect(updates).toContainEqual([
      {
        pubKey: petriPubKey,
        name: "Petri",
        picture: undefined,
        nip05: "petri",
        created_at: 111,
      },
    ])
    expect(readFileMock).toHaveBeenCalledTimes(1)

    resolveRemoteEvent!(
      encodeEventBytes(
        signedProfileEvent(petriKey, 222, {
          display_name: "Petri",
          name: "Petri Repo",
          nip05: "petri@example.com",
          picture: "https://cdn.iris.to/petri.png",
        })
      )
    )

    await vi.waitFor(() => {
      expect(updates).toContainEqual([
        {
          pubKey: petriPubKey,
          name: "Petri",
          picture: "https://cdn.iris.to/petri.png",
          nip05: "petri",
          created_at: 222,
        },
      ])
    })
  })

  it("rejects remote profile events with tampered hashes or invalid signatures", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "nhash1testprofileindex")

    const aliceKey = generateSecretKey()
    const bobKey = generateSecretKey()
    const alicePubKey = getPublicKey(aliceKey)
    const bobPubKey = getPublicKey(bobKey)

    const aliceSigned = signedProfileEvent(aliceKey, 300, {display_name: "Alice"})
    const aliceTamperedHash = {
      ...aliceSigned,
      content: JSON.stringify({display_name: "Mallory"}),
    }

    const bobSigned = signedProfileEvent(bobKey, 301, {display_name: "Bob"})
    const bobUnsigned = {
      pubkey: bobSigned.pubkey,
      created_at: bobSigned.created_at,
      kind: 0,
      tags: [],
      content: JSON.stringify({display_name: "Eve"}),
    }
    const bobBadSig = {
      ...bobUnsigned,
      id: getEventHash(bobUnsigned),
      sig: `${bobSigned.sig.slice(0, -1)}${bobSigned.sig.endsWith("0") ? "1" : "0"}`,
    }

    searchLinksMock.mockResolvedValue([
      {id: alicePubKey, cid: {hash: new Uint8Array([10])}, score: 2},
      {id: bobPubKey, cid: {hash: new Uint8Array([11])}, score: 2},
    ])
    readFileMock.mockImplementation(async (cid: {hash: Uint8Array}) => {
      return cid.hash[0] === 10
        ? encodeEventBytes(aliceTamperedHash)
        : encodeEventBytes(bobBadSig)
    })

    const {initSearchIndex, searchProfiles} = await loadProfileSearchModule()
    initSearchIndex([])

    await searchProfiles("mallory")
    expect(profilesPutMock).not.toHaveBeenCalled()
  })

  it("feeds remote metadata hits back into the local Fuse index for later fuzzy queries", async () => {
    vi.stubEnv("VITE_PROFILE_SEARCH_INDEX", "nhash1testprofileindex")

    searchMock.mockImplementation(async (_root, _prefix, query) => {
      if (query === "mikk") {
        return [
          {
            id: "pubkey-mikko",
            value: JSON.stringify({
              pubkey: "pubkey-mikko",
              name: "Mikko Koljander",
              created_at: 222,
            }),
            score: 2,
          },
        ]
      }
      return []
    })

    const {initSearchIndex, searchProfiles} = await loadProfileSearchModule()
    initSearchIndex([])

    const firstResults = await searchProfiles("mikk")
    expect(firstResults[0]?.item).toMatchObject({
      pubKey: "pubkey-mikko",
      name: "Mikko Koljander",
    })

    const fuzzyResults = await searchProfiles("kajan")
    expect(fuzzyResults[0]?.item).toMatchObject({
      pubKey: "pubkey-mikko",
      name: "Mikko Koljander",
    })
  })
})
