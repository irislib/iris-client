import {describe, expect, it, vi} from "vitest"
import {
  getPeerNetworkSnapshot,
  observePeerNetwork,
  subscribePeerNetwork,
} from "./peerNetworkStats"
import type {BrowserHashtreeFipsProvider} from "@hashtree/fips-transport/browser"
import type {Transport, TransportContext} from "@fips/core"
import {BrowserNetworkStats} from "../../node_modules/@hashtree/fips-transport/dist/browserStats.js"

async function transportFixture(stats: BrowserNetworkStats, type = "webrtc") {
  let context!: TransportContext
  const send = vi.fn(async () => {})
  const transport: Transport = {
    type,
    mtu: 1400,
    start: async (value) => {
      context = value
    },
    stop: async () => {},
    connect: async () => {},
    send,
  }
  const observed = stats.observe(transport)
  const onPacket = vi.fn()
  const onConnectionState = vi.fn()
  await observed.start({onPacket, onConnectionState} as unknown as TransportContext)
  const address = {transport: type, addr: "address"}
  return {context, observed, send, address, onPacket, onConnectionState}
}

describe("peer transport telemetry", () => {
  it("measures actual packet bytes, preserves delivery, and excludes failed sends", async () => {
    const stats = new BrowserNetworkStats()
    const {context, observed, send, address, onPacket} = await transportFixture(stats)
    stats.peer({remoteAddr: address, remotePubkey: "peer", state: "connected"})
    const packet = {
      transportType: "webrtc",
      remoteAddr: address,
      data: new Uint8Array(120),
      receivedAtMs: 1,
    }
    context.onPacket(packet)
    expect(onPacket).toHaveBeenCalledWith(packet)
    await observed.send(address, new Uint8Array(64))
    send.mockRejectedValueOnce(new Error("closed"))
    await expect(observed.send(address, new Uint8Array(200))).rejects.toThrow("closed")
    const snapshot = stats.snapshot()
    expect(snapshot.transports.webrtc).toEqual({bytesSent: 64, bytesReceived: 120})
    expect(snapshot.peers[0]).toMatchObject({
      peerId: "peer",
      bytesSent: 64,
      bytesReceived: 120,
    })
    snapshot.transports.webrtc.bytesSent = 1000
    snapshot.peers[0].peerId = "changed"
    expect(stats.snapshot().peers[0].peerId).toBe("peer")
    expect(stats.snapshot().transports.webrtc.bytesSent).toBe(64)
  })

  it("keeps seed and WebRTC paths distinct and removes stale peers without losing session totals", async () => {
    const stats = new BrowserNetworkStats()
    const rtc = await transportFixture(stats)
    const ws = await transportFixture(stats, "websocket")
    for (const {address} of [rtc, ws]) {
      stats.peer({remoteAddr: address, remotePubkey: "same-peer", state: "connected"})
    }
    await rtc.observed.send(rtc.address, new Uint8Array(50))
    await ws.observed.send(ws.address, new Uint8Array(70))
    const event = {remoteAddr: rtc.address, state: "disconnected" as const}
    rtc.context.onConnectionState?.(event)
    expect(rtc.onConnectionState).toHaveBeenCalledWith(event)
    expect(stats.snapshot().peers.map((peer) => peer.transport)).toEqual(["websocket"])
    expect(stats.snapshot().transports.webrtc.bytesSent).toBe(50)
    stats.peer({remoteAddr: rtc.address, remotePubkey: "same-peer", state: "connected"})
    expect(
      stats.snapshot().peers.find((peer) => peer.transport === "webrtc")?.bytesSent
    ).toBe(0)
    stats.clearPeers()
    expect(stats.snapshot().peers).toEqual([])
    expect(stats.snapshot().transports.websocket.bytesSent).toBe(70)
  })

  it("displays the same identity on opposite-parity seed and WebRTC paths", async () => {
    const stats = new BrowserNetworkStats()
    const peerId = "ab".repeat(32)
    const rtc = await transportFixture(stats)
    const ws = await transportFixture(stats, "websocket")
    stats.peer({remotePubkey: `02${peerId}`, remoteAddr: rtc.address, state: "connected"})
    stats.peer({remotePubkey: `03${peerId}`, remoteAddr: ws.address, state: "connected"})
    const stop = observePeerNetwork(
      {
        getNetworkStats: () => stats.snapshot(),
        node: {on: () => () => {}},
      } as unknown as BrowserHashtreeFipsProvider,
      () => []
    )
    try {
      expect(getPeerNetworkSnapshot().peers.map((peer) => peer.peerId)).toEqual([
        peerId,
        peerId,
      ])
    } finally {
      stop()
    }
  })

  it("does not present unauthenticated transport traffic as a connected peer", async () => {
    const stats = new BrowserNetworkStats()
    const {context, address} = await transportFixture(stats)
    context.onConnectionState?.({remoteAddr: address, state: "connected"})
    context.onPacket({
      transportType: "webrtc",
      remoteAddr: address,
      data: new Uint8Array(20),
      receivedAtMs: 1,
    })
    expect(stats.snapshot().peers).toEqual([])
    expect(stats.snapshot().transports.webrtc.bytesReceived).toBe(20)
  })

  it("pauses 1s polling while tab is hidden and dedupes unchanged idle snapshots", async () => {
    vi.useFakeTimers()
    let visibilityState: DocumentVisibilityState = "visible"
    const listeners = new Set<() => void>()
    const fakeDocument = {
      get visibilityState() {
        return visibilityState
      },
      addEventListener: (event: string, fn: () => void) => {
        if (event === "visibilitychange") listeners.add(fn)
      },
      removeEventListener: (event: string, fn: () => void) => {
        if (event === "visibilitychange") listeners.delete(fn)
      },
    }
    vi.stubGlobal("document", fakeDocument)
    const stats = new BrowserNetworkStats()
    const rtc = await transportFixture(stats)
    const getNetworkStats = vi.fn(() => stats.snapshot())
    const stopObserve = observePeerNetwork(
      {
        getNetworkStats,
        node: {on: () => () => {}},
      } as unknown as BrowserHashtreeFipsProvider,
      () => []
    )
    const onChange = vi.fn()
    const unsubscribe = subscribePeerNetwork(onChange)
    try {
      const initialCalls = onChange.mock.calls.length
      // Idle ticks with identical snapshot must not re-publish to subscribers.
      vi.advanceTimersByTime(5000)
      expect(onChange.mock.calls.length).toBe(initialCalls)

      // Actual traffic change publishes cleanly.
      await rtc.observed.send(rtc.address, new Uint8Array(128))
      vi.advanceTimersByTime(1000)
      expect(onChange.mock.calls.length).toBeGreaterThan(initialCalls)
      const afterTraffic = onChange.mock.calls.length

      // Hiding tab stops 1s polling altogether.
      const readsBeforeHide = getNetworkStats.mock.calls.length
      visibilityState = "hidden"
      listeners.forEach((fn) => fn())
      vi.advanceTimersByTime(5000)
      expect(getNetworkStats.mock.calls.length).toBe(readsBeforeHide)
      expect(onChange.mock.calls.length).toBe(afterTraffic)

      // Returning visible resumes polling immediately.
      visibilityState = "visible"
      listeners.forEach((fn) => fn())
      expect(getNetworkStats.mock.calls.length).toBeGreaterThan(readsBeforeHide)
    } finally {
      unsubscribe()
      stopObserve()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })
})
