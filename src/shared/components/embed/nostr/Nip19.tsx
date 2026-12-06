import {parseNostrEntityInput} from "@iris/nostr-content/references"
import {nip19} from "nostr-tools"
import {useState, useEffect, type ReactNode} from "react"

import {Name} from "@/shared/components/user/Name.tsx"
import {ProfileLink} from "@/shared/components/user/ProfileLink"

import FeedItem from "@/shared/components/event/FeedItem/FeedItem.tsx"

import {AppEvent} from "@/lib/nostr"
import type {Rumor} from "nostr-double-ratchet"
import {watchLatestEvent} from "@/utils/watchLatestEvent"

type EmbedEvent = AppEvent | Rumor

type Embed = {
  regex: RegExp
  component: (props: {
    match: string
    index?: number
    event?: EmbedEvent
    key: string
    truncated?: boolean
  }) => ReactNode
  settingsKey?: string
  inline?: boolean
}

function Naddr({naddr, data}: {naddr: string; data: nip19.AddressPointer}) {
  const [event, setEvent] = useState<AppEvent | null>(null)
  useEffect(
    () =>
      watchLatestEvent(
        {authors: [data.pubkey], kinds: [data.kind], "#d": [data.identifier]},
        setEvent,
        {relayHints: data.relays}
      ),
    [data.pubkey, data.kind, data.identifier]
  )

  if (!event) {
    return (
      <div className="flex relative flex-col pt-3 px-4 min-h-[186px] pb-0 transition-colors duration-200 ease-in-out border-custom cursor-pointer border-2 pt-3 pb-3 my-2 rounded hover:bg-[var(--note-hover-color)] break-all">
        Loading naddr:{naddr}
      </div>
    )
  }

  return (
    <div className="px-4">
      <FeedItem event={event} key={event.id} asEmbed={true} />
    </div>
  )
}

const NostrUser: Embed = {
  regex:
    /((?:(?<![a-zA-Z0-9_])nostr:@?|(?<![a-zA-Z0-9._+/-])@|(?<![a-zA-Z0-9_@:/.-]))n(?:event|profile|addr)1[023456789acdefghjklmnpqrstuvwxyz]{8,})(?![a-zA-Z0-9])/gi,
  component: ({match, event}) => {
    const decoded = parseNostrEntityInput(match)
    if (decoded?.type === "nprofile") {
      return (
        <ProfileLink pubKey={decoded.pubkey} className="link link-info">
          <Name pubKey={decoded.pubkey} />
        </ProfileLink>
      )
    } else if (decoded?.type === "nevent") {
      // same as note
      const authorHints = decoded.author ? [decoded.author] : undefined
      return (
        <div className="px-4">
          <FeedItem
            eventId={decoded.id}
            authorHints={authorHints}
            relayHints={[
              ...decoded.relays,
              ...(event?.tags
                .filter((tag) => ["e", "q"].includes(tag[0]) && tag[1] === decoded.id)
                .map((tag) => tag[2])
                .filter(Boolean) ?? []),
            ]}
            showActions={false}
            showRepliedTo={false}
            asEmbed={true}
          />
        </div>
      )
    } else if (decoded?.type === "naddr") {
      const data: nip19.AddressPointer = {
        identifier: decoded.identifier,
        pubkey: decoded.pubkey,
        kind: decoded.kind,
        relays: decoded.relays,
      }
      return <Naddr key={decoded.bech32} data={data} naddr={decoded.bech32} />
    }
    return <span>{match}</span>
  },
  inline: true,
}

export default NostrUser
