import {decodeNip19Public} from "@iris/nostr-content/bech32"
import {Name} from "@/shared/components/user/Name.tsx"
import {Link} from "@/navigation"
import Embed from "../index.ts"

const pubKeyRegex =
  /((?:(?:https?:\/\/[\w./]+)|iris\.to\/|snort\.social\/p\/|damus\.io\/)+@?npub1[023456789acdefghjklmnpqrstuvwxyz]{58}|(?:(?<![a-zA-Z0-9_])nostr:@?|(?<![a-zA-Z0-9._+/-])@)npub1[023456789acdefghjklmnpqrstuvwxyz]{58})(?![a-zA-Z0-9/])/gi

const NostrNpub: Embed = {
  regex: pubKeyRegex,
  component: ({match}) => {
    const npubMatch = match.match(/npub1[023456789acdefghjklmnpqrstuvwxyz]{58}/i)
    const decoded = npubMatch ? decodeNip19Public(npubMatch[0]) : null
    if (!decoded || decoded.type !== "npub") {
      return <span>{match}</span>
    }
    return (
      <Link to={`/${decoded.bech32}`} className="link link-info">
        <Name pubKey={decoded.bech32} className="inline" />
      </Link>
    )
  },
  inline: true,
}

export default NostrNpub
