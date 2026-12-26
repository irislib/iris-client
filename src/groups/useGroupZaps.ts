import {useEffect, useState} from "react"
import {AppEvent} from "@/lib/nostr"
import {parseZapReceipt} from "@/utils/nostr"
import {useGroupAccess} from "./GroupContext"
import {isVisibleGroupZap} from "./activity"
import {useGroupEvents} from "./useGroupEvents"

/** Receipt signers are payment services; #P indexes the signed request's member. */
export function useGroupZaps(targetId: string, enabled = true) {
  const group = useGroupAccess()
  const authors = group && enabled ? [...group.visiblePubkeys].sort() : []
  const retainedPerAuthor = Math.max(
    1,
    Math.min(32, Math.floor(8192 / Math.max(1, authors.length)))
  )
  const filter = {kinds: [9735], "#e": [targetId]}
  const source = useGroupEvents(
    authors.map((author) => ({...filter, "#P": [author], limit: retainedPerAuthor})),
    Math.max(1, Math.min(8192, authors.length * retainedPerAuthor)),
    {
      liveFilters: authors.length ? [{...filter, "#P": authors}] : [],
      perAuthorCap: retainedPerAuthor,
      ...(group ? {zap: {ref: group.ref, targetId, authors}} : {}),
    }
  )
  const [snapshot, setSnapshot] = useState<{
    source: typeof source.events
    zaps: NonNullable<Awaited<ReturnType<typeof parseZapReceipt>>>[]
  }>()
  useEffect(() => {
    let active = true
    void Promise.all(
      source.events.map((raw) => parseZapReceipt(new AppEvent(undefined, raw)))
    ).then((receipts) => {
      if (active)
        setSnapshot({source: source.events, zaps: receipts.filter((zap) => zap !== null)})
    })
    return () => {
      active = false
    }
  }, [source.events])
  return snapshot?.source === source.events
    ? snapshot.zaps.filter((zap) => isVisibleGroupZap(zap, targetId, group))
    : []
}
