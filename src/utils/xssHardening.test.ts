import {describe, expect, it} from "vitest"
import {normalizeValidGeohash} from "./geohash"
import {getGeohashesFromEvent} from "./locationGeocoding"
import {getMimeType, isImageFile, toSafeBlobMediaMimeType} from "@/lib/hashtree"
import {toSafeHttpUrl} from "./utils"

describe("XSS hardening regressions", () => {
  it("validates geohash inputs and drops untrusted markup from event g tags", () => {
    expect(normalizeValidGeohash("u4pruyd")).toBe("u4pruyd")
    expect(normalizeValidGeohash(" U4PRU ")).toBe("u4pru")
    expect(normalizeValidGeohash("<b>bad</b>")).toBeNull()
    expect(normalizeValidGeohash("u4p<img src=x>")).toBeNull()
    expect(normalizeValidGeohash("a".repeat(20))).toBeNull()

    const tags = [
      ["g", "<b>markup</b>"],
      ["g", "u4pru"],
      ["g", "invalid-chars!"],
    ]
    expect(getGeohashesFromEvent(tags)).toEqual(["u4pru"])
  })

  it("blocks active SVG and HTML MIME types from same-origin hashtree blob URLs", () => {
    expect(isImageFile("diagram.svg")).toBe(false)
    expect(isImageFile("photo.png")).toBe(true)
    expect(isImageFile("photo.webp")).toBe(true)

    expect(getMimeType("diagram.svg")).toBe("application/octet-stream")
    expect(getMimeType("photo.png")).toBe("image/png")

    expect(toSafeBlobMediaMimeType("image/svg+xml")).toBe("application/octet-stream")
    expect(toSafeBlobMediaMimeType("text/html; charset=utf-8")).toBe(
      "application/octet-stream"
    )
    expect(toSafeBlobMediaMimeType("image/*")).toBe("application/octet-stream")
    expect(toSafeBlobMediaMimeType("image/png")).toBe("image/png")
    expect(toSafeBlobMediaMimeType("video/mp4")).toBe("video/mp4")
  })

  it("allows only clean http(s) URLs in toSafeHttpUrl", () => {
    expect(toSafeHttpUrl("https://iris.to/profile")).toBe("https://iris.to/profile")
    expect(toSafeHttpUrl("http://example.com")).toBe("http://example.com/")
    expect(toSafeHttpUrl("javascript:void(0)")).toBeNull()
    expect(toSafeHttpUrl("data:text/html,hello")).toBeNull()
    expect(toSafeHttpUrl("vbscript:msgbox(1)")).toBeNull()
    expect(toSafeHttpUrl("https://user:pass@example.com")).toBeNull()
    expect(toSafeHttpUrl("https://example.com/\nnewline")).toBeNull()
    expect(toSafeHttpUrl("not a url")).toBeNull()
  })
})
