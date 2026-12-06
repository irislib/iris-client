import {describe, expect, it} from "vitest"
import {nip19} from "nostr-tools"
import reactStringReplace from "react-string-replace"
import {addContentTags} from "./contentTags"
import {eventRegex} from "@/shared/components/embed/nostr/noteRegex"
import NostrNpub from "@/shared/components/embed/nostr/NostrNpub"
import Nip19 from "@/shared/components/embed/nostr/Nip19"

const ALICE = "a".repeat(64)
const BOB = "b".repeat(64)
const EVENT_ID = "1".repeat(64)
const ALICE_NPUB = nip19.npubEncode(ALICE)
const BOB_NPROFILE = nip19.nprofileEncode({pubkey: BOB, relays: ["wss://relay.iris.to"]})
const NOTE_REF = nip19.noteEncode(EVENT_ID)

describe("nostr @npub and @nprofile mention support", () => {
  it("adds p and q tags for @npub, @nprofile, @note, and nostr: references", () => {
    const tags: string[][] = []
    addContentTags(
      `gm @${ALICE_NPUB}, cc (@${BOB_NPROFILE}) and @${NOTE_REF} user@${ALICE_NPUB} https://iris.to/@${ALICE_NPUB}`,
      tags
    )
    expect(tags).toEqual([
      ["p", ALICE],
      ["p", BOB],
      ["q", EVENT_ID],
    ])
  })

  it("matches @npub and @nprofile cleanly without leaving stray @ characters or matching emails", () => {
    const npubMatches: string[] = []
    const npubReplaced = reactStringReplace(
      `gm @${ALICE_NPUB}! email user@${ALICE_NPUB}`,
      NostrNpub.regex,
      (match) => {
        npubMatches.push(match)
        return "[MENTION]"
      }
    )
    expect(npubMatches).toEqual([`@${ALICE_NPUB}`])
    expect(npubReplaced.join("")).toBe(`gm [MENTION]! email user@${ALICE_NPUB}`)

    const nprofileMatches: string[] = []
    const nprofileReplaced = reactStringReplace(
      `hi @${BOB_NPROFILE}! email user@${BOB_NPROFILE}`,
      Nip19.regex,
      (match) => {
        nprofileMatches.push(match)
        return "[PROFILE]"
      }
    )
    expect(nprofileMatches).toEqual([`@${BOB_NPROFILE}`])
    expect(nprofileReplaced.join("")).toBe(`hi [PROFILE]! email user@${BOB_NPROFILE}`)

    const noteMatches: string[] = []
    const noteReplaced = reactStringReplace(`see @${NOTE_REF}!`, eventRegex, (match) => {
      noteMatches.push(match)
      return "[NOTE]"
    })
    expect(noteMatches).toEqual([NOTE_REF])
    expect(noteReplaced.join("")).toBe("see [NOTE]!")
  })
})
