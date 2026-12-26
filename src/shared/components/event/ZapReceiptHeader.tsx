import {UserRow} from "@/shared/components/user/UserRow"
import {RiFlashlightFill, RiMoreLine} from "@remixicon/react"
import {AppEvent} from "@/lib/nostr"
import {useState} from "react"
import {useZapReceipt} from "@/shared/hooks/useZapReceipt"
import {formatAmount} from "@/utils/utils"
import {ReactionContent} from "@/shared/components/event/reactions/ReactionContent"
import Dropdown from "@/shared/components/ui/Dropdown.tsx"
import FeedItemDropdown from "./reactions/FeedItemDropdown.tsx"

interface ZapReceiptHeaderProps {
  event: AppEvent
  referredEvent?: AppEvent
  showAuthor?: boolean
}

function ZapReceiptHeader({
  event,
  referredEvent,
  showAuthor = true,
}: ZapReceiptHeaderProps) {
  const receipt = useZapReceipt(event)
  const zappedAmount = receipt?.amount
  const zapComment = receipt?.comment
  const [showDropdown, setShowDropdown] = useState(false)
  const [dropdownPosition, setDropdownPosition] = useState<{clientY?: number}>({})
  const zappingUser = receipt?.pubkey

  if (!zappingUser) {
    return null
  }

  const zapRecipient = event.tagValue("p")

  return (
    <div className="flex items-center gap-1 text-sm flex-wrap justify-between w-full">
      <div className="flex items-center gap-1 flex-wrap">
        <RiFlashlightFill className="w-4 h-4 text-yellow-500" />
        <span className="text-yellow-600 font-semibold">
          {formatAmount(zappedAmount || 0)}₿
        </span>
        {showAuthor && <UserRow pubKey={zappingUser} avatarWidth={20} />}
        <span className="text-base-content/50">→</span>
        {zapRecipient && (
          <UserRow pubKey={zapRecipient} avatarWidth={20} showAvatar={!referredEvent} />
        )}
        {zapComment && (
          <>
            <span className="text-base-content/50">:</span>
            <span className="break-words italic">
              &ldquo;
              <ReactionContent content={zapComment} event={event} />
              &rdquo;
            </span>
          </>
        )}
      </div>
      {!referredEvent && (
        <div
          tabIndex={0}
          role="button"
          className="p-2"
          onClick={(e) => {
            e.stopPropagation()
            const buttonRect = e.currentTarget.getBoundingClientRect()
            setDropdownPosition({clientY: buttonRect.top})
            setShowDropdown(true)
          }}
        >
          <RiMoreLine className="h-6 w-6 cursor-pointer text-base-content/50" />
        </div>
      )}
      {showDropdown && (
        <div className="z-40">
          <Dropdown
            onClose={() => setShowDropdown(false)}
            position={{
              clientY: dropdownPosition.clientY,
              alignRight: true,
            }}
          >
            <FeedItemDropdown onClose={() => setShowDropdown(false)} event={event} />
          </Dropdown>
        </div>
      )}
    </div>
  )
}

export default ZapReceiptHeader
