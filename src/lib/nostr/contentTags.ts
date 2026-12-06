import {findNostrReferenceMatches} from "@iris/nostr-content/references"

/** NIP-27 mentions (`nostr:` and `@npub`/`@nprofile`) and NIP-18 quotes on public authored content. */
export function addContentTags(content: string, tags: string[][]): void {
  const add = (tag: string[]) => {
    if (!tags.some((existing) => existing[0] === tag[0] && existing[1] === tag[1]))
      tags.push(tag)
  }
  for (const {decoded} of findNostrReferenceMatches(content)) {
    if (decoded.type === "npub" || decoded.type === "nprofile") {
      add(["p", decoded.pubkey])
    } else if (decoded.type === "note") {
      add(["q", decoded.id])
    } else if (decoded.type === "nevent") {
      add(["q", decoded.id, decoded.relays[0] ?? "", decoded.author ?? ""])
      if (decoded.author) add(["p", decoded.author])
    } else if (decoded.type === "naddr") {
      add([
        "q",
        `${decoded.kind}:${decoded.pubkey}:${decoded.identifier}`,
        decoded.relays[0] ?? "",
        decoded.pubkey,
      ])
      add(["p", decoded.pubkey])
    }
  }
}
