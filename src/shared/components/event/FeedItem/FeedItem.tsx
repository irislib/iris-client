import {useZapReceipt} from "@/shared/hooks/useZapReceipt"
import {GroupEventScope} from "@/groups/GroupContext"
import {nip19} from "nostr-tools"
import {useEffect, useMemo, useState, useRef, memo} from "react"
import {AppEvent, EventSubscription} from "@/lib/nostr"
import classNames from "classnames"

import {isRepost} from "@/utils/nostr.ts"
import {getEventIdHex, handleEventContent} from "@/shared/components/event/utils.ts"
import RepostHeader from "@/shared/components/event/RepostHeader.tsx"
import FeedItemActions from "../reactions/FeedItemActions.tsx"
import ZapsBar from "../reactions/ZapsBar.tsx"
import ReactionsBar from "../reactions/ReactionsBar.tsx"
import {useSettingsStore} from "@/stores/settings"
import FeedItemPlaceholder from "./FeedItemPlaceholder.tsx"
import ErrorBoundary from "../../ui/ErrorBoundary.tsx"
import Feed from "@/shared/components/feed/Feed.tsx"
import FeedItemContent from "./FeedItemContent.tsx"
import {onClick, TRUNCATE_LENGTH} from "./utils.ts"
import FeedItemHeader from "./FeedItemHeader.tsx"
import FeedItemTitle from "./FeedItemTitle.tsx"
import {GeohashLocation} from "./GeohashLocation.tsx"
import {ExpirationDisplay} from "./ExpirationDisplay.tsx"
import {Link, useNavigate} from "@/navigation"
import LikeHeader from "../LikeHeader"
import ZapReceiptHeader from "../ZapReceiptHeader"
import ReplyHeader from "../ReplyHeader"
import {fetchEventReliable} from "@/utils/fetchEventsReliable"
import {KIND_REACTION, KIND_ZAP_RECEIPT} from "@/utils/constants"
import InlineNoteCreator from "@/shared/components/create/InlineNoteCreator"
import ViewedPostNotifications from "@/pages/thread/ViewedPostNotifications"
import {usePublicKey} from "@/stores/user"
import {
  buildReplyFeedFilter,
  buildReplySubscriptionFilters,
  getEventReplyReference,
  getEventRootReference,
  getHexEventIdFromThreadReference,
  getThreadReferenceRoute,
} from "@/utils/threadReferences"

type FeedItemProps = {
  event?: AppEvent
  eventId?: string
  authorHints?: string[]
  relayHints?: string[]
  truncate?: number
  standalone?: boolean
  showReplies?: number
  showRepliedTo?: boolean
  showActions?: boolean
  asEmbed?: boolean
  asRepliedTo?: boolean
  asReply?: boolean
  onEvent?: (event: AppEvent) => void
  borderTop?: boolean
  highlightAsNew?: boolean
  showAuthorInZapReceipts?: boolean
}

function FeedItem({
  event: initialEvent,
  eventId,
  authorHints,
  relayHints,
  standalone,
  showReplies = 0,
  truncate = standalone ? 0 : TRUNCATE_LENGTH,
  showRepliedTo = standalone,
  showActions = true,
  asEmbed = false,
  asRepliedTo = false,
  asReply = false,
  onEvent,
  borderTop,
  highlightAsNew = false,
  showAuthorInZapReceipts,
}: FeedItemProps) {
  const [expanded, setExpanded] = useState(false)
  const [hasActualReplies, setHasActualReplies] = useState(false)
  const navigate = useNavigate()
  const subscriptionRef = useRef<EventSubscription | null>(null)
  const {content} = useSettingsStore()
  const myPubKey = usePublicKey()

  // Handle highlight animation with lightning-like flash
  useEffect(() => {
    if (highlightAsNew && feedItemRef.current) {
      // Quick flash in (lightning-like)
      feedItemRef.current.style.transition = "background-color 0.05s ease-in"
      feedItemRef.current.style.backgroundColor = "rgba(59, 130, 246, 0.15)" // more transparent blue flash

      setTimeout(() => {
        if (feedItemRef.current) {
          // Slower fade out
          feedItemRef.current.style.transition = "background-color 1.5s ease-out"
          feedItemRef.current.style.backgroundColor = ""
        }
      }, 200)
    }
  }, [highlightAsNew])

  if ((!initialEvent || !initialEvent.id) && !eventId) {
    throw new Error(
      `FeedItem requires either an event or an eventId. Debug info: ${JSON.stringify(
        {
          hasInitialEvent: !!initialEvent,
          initialEventType: initialEvent?.constructor?.name,
          initialEventKeys: initialEvent ? Object.keys(initialEvent) : [],
          eventId,
          eventIdType: typeof eventId,
          eventIdValue: initialEvent?.id,
          eventKind: initialEvent?.kind,
          eventContent: initialEvent?.content,
          eventTags: initialEvent?.tags,
        },
        null,
        2
      )}`
    )
  }

  const eventIdHex = useMemo(() => {
    return getEventIdHex(initialEvent || eventId)
  }, [initialEvent, eventId])

  const pointer = useMemo(() => {
    if (!eventId?.startsWith("nevent1")) return undefined
    try {
      const decoded = nip19.decode(eventId)
      return decoded.type === "nevent" ? decoded.data : undefined
    } catch {
      return undefined
    }
  }, [eventId])
  const authorHintKey = (authorHints ?? (pointer?.author ? [pointer.author] : [])).join(
    ","
  )
  const relayHintKey = [...(relayHints ?? []), ...(pointer?.relays ?? [])].join(",")

  const [event, setEvent] = useState<AppEvent | undefined>(initialEvent)
  const [loadingEvent, setLoadingEvent] = useState<boolean>(!initialEvent && !!eventId)
  const [referredEvent, setReferredEvent] = useState<AppEvent | undefined>()
  const [optimisticReplies, setOptimisticReplies] = useState<AppEvent[]>([])

  const repliedToReference = useMemo(
    () => (event ? getEventReplyReference(event) : undefined),
    [event]
  )
  const repliedToEventId = useMemo(
    () => getHexEventIdFromThreadReference(repliedToReference),
    [repliedToReference]
  )
  const rootReference = useMemo(
    () => (event ? getEventRootReference(event) : undefined),
    [event]
  )
  const rootRoute = useMemo(() => getThreadReferenceRoute(rootReference), [rootReference])
  const showThreadRoot =
    standalone &&
    !!rootRoute &&
    !!rootReference &&
    rootReference !== event?.tagId() &&
    rootReference !== repliedToEventId
  const replyFeedConfig = useMemo(
    () =>
      event
        ? {
            name: "Replies",
            id: `replies-${event.id}`,
            repliesTo: event.tagId(),
            sortType: "followDistance" as const,
            showRepliedTo: false,
            filter: buildReplyFeedFilter(event),
            followDistance: content.maxFollowDistanceForReplies,
          }
        : undefined,
    [event, content.maxFollowDistanceForReplies]
  )
  const replySubscriptionFilters = useMemo(
    () => (event ? buildReplySubscriptionFilters(event) : []),
    [event]
  )

  const feedItemRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (event) {
      onEvent?.(event)
      // Add to event cache for instant loading when navigating to detail page
      import("@/utils/eventCache").then(({cacheEvent}) => cacheEvent(event))
    }
  }, [event, onEvent])

  useEffect(() => {
    if (subscriptionRef.current) {
      subscriptionRef.current.stop()
      subscriptionRef.current = null
    }

    let unsubscribe: (() => void) | undefined

    if (!event && eventIdHex) {
      // No timeout - keep subscription open until event arrives or component unmounts
      const {promise, unsubscribe: unsub} = fetchEventReliable(
        {
          ids: [eventIdHex],
          ...(authorHintKey ? {authors: authorHintKey.split(",")} : {}),
        },
        {relayHints: relayHintKey ? relayHintKey.split(",") : []}
      )
      unsubscribe = unsub

      promise
        .then((fetchedEvent) => {
          if (fetchedEvent) {
            setEvent(fetchedEvent)
            setLoadingEvent(false)
          }
        })
        .catch((err) => {
          console.error("Error fetching event:", err)
          setLoadingEvent(false)
        })
    } else {
      setLoadingEvent(false)
    }

    return () => {
      if (unsubscribe) unsubscribe()
      if (subscriptionRef.current) {
        subscriptionRef.current.stop()
        subscriptionRef.current = null
      }
    }
  }, [event, eventIdHex, authorHintKey, relayHintKey])

  useEffect(() => {
    if (event) {
      const cleanup = handleEventContent(event, (referred) => {
        setReferredEvent(referred)
      })

      return cleanup
    }
  }, [event, eventIdHex])

  const wrapperClasses = classNames("relative max-w-[100vw] overflow-x-clip", {
    "h-[200px] overflow-hidden": asEmbed && !expanded,
  })

  const expandOverlay = asEmbed && !expanded && (
    <>
      <div className="absolute bottom-0 left-0 right-0 h-20 bg-gradient-to-t from-base-100 to-transparent" />
      <button
        className="absolute bottom-2 left-1/2 -translate-x-1/2 text-sm text-primary hover:underline"
        onClick={(e) => {
          e.stopPropagation()
          setExpanded(true)
        }}
      >
        Show More
      </button>
    </>
  )

  const verifiedZap = useZapReceipt(event ?? undefined)

  if (!event && loadingEvent && eventIdHex) {
    return (
      <div className={wrapperClasses}>
        <FeedItemPlaceholder
          standalone={standalone}
          asEmbed={asEmbed}
          eventIdHex={eventIdHex}
          onClick={(e) => onClick(e, event, referredEvent, eventId, navigate)}
        />
        {expandOverlay}
      </div>
    )
  }

  if (!event) {
    return (
      <div className="p-8 flex flex-col items-center justify-center text-base-content/50">
        <div className="text-sm">Event not found</div>
      </div>
    )
  }

  // Receipts become visible only after verifying the recipient service and invoice.
  if (event.kind === KIND_ZAP_RECEIPT && !verifiedZap) {
    return null
  }

  return (
    <GroupEventScope event={referredEvent || event}>
      <ErrorBoundary>
        {standalone && (
          <ViewedPostNotifications postId={event.id} postRef={feedItemRef} />
        )}
        {showThreadRoot && (
          <div className="px-4 py-2 text-sm text-base-content/70">
            <Link
              to={rootRoute!}
              onClick={(e) => e.stopPropagation()}
              className="hover:underline"
            >
              View thread root →
            </Link>
          </div>
        )}
        {showRepliedTo && repliedToEventId && (
          <>
            <FeedItem
              borderTop={borderTop}
              asRepliedTo={true}
              eventId={repliedToEventId}
              truncate={truncate}
              onEvent={onEvent}
            />
          </>
        )}
        <div className={wrapperClasses}>
          <div
            ref={feedItemRef}
            className={classNames(
              "flex flex-col border-custom pt-3 pb-0 transition-colors duration-200 ease-in-out relative",
              {
                "cursor-pointer": !standalone,
                "border-b": !asRepliedTo && !asEmbed && !(asReply && hasActualReplies),
                "border-t":
                  !asReply &&
                  borderTop &&
                  (asRepliedTo || !(showRepliedTo && repliedToEventId)),
                "border pt-3 pb-3 my-2 rounded": asEmbed,
                "hover:bg-[var(--note-hover-color)]": !standalone,
              }
            )}
            data-testid="feed-item"
            data-event-id={event.id}
            onClick={(e) =>
              !standalone && onClick(e, event, referredEvent, eventId, navigate)
            }
          >
            {asRepliedTo && (
              <div className="h-full w-0.5 bg-base-300 absolute top-12 left-9" />
            )}
            {asReply && hasActualReplies && (
              <div className="h-full w-0.5 bg-base-300 absolute top-12 left-9" />
            )}
            {isRepost(event) && (
              <div className="flex flex-row select-none mb-2 px-4">
                <RepostHeader event={event} />
              </div>
            )}
            {event.kind === KIND_REACTION && (
              <div className="flex flex-row select-none mb-2 px-4">
                <LikeHeader event={event} />
              </div>
            )}
            {event.kind === KIND_ZAP_RECEIPT && (
              <div className="flex flex-row select-none mb-2 px-4">
                <ZapReceiptHeader
                  event={event}
                  referredEvent={referredEvent}
                  showAuthor={showAuthorInZapReceipts}
                />
              </div>
            )}
            {!standalone &&
              !asReply &&
              repliedToEventId &&
              !(showRepliedTo && repliedToEventId) && (
                <div className="flex flex-row select-none mb-2 px-4">
                  <ReplyHeader repliedToEventId={repliedToEventId} />
                </div>
              )}
            <div className={classNames("flex-1 w-full", {"text-lg": standalone})}>
              <FeedItemHeader
                event={event}
                referredEvent={referredEvent}
                tight={asReply || asRepliedTo}
              />
              {(() => {
                const targetEvent = referredEvent || event
                const hasGeohash = targetEvent.tags.some(
                  (tag) => tag[0] === "g" && tag[1]
                )
                const hasLocation = targetEvent.tags.some(
                  (tag) => tag[0] === "location" && tag[1]
                )
                const hasExpiration = targetEvent.tags.some(
                  (tag) => tag[0] === "expiration" && tag[1]
                )

                if (!hasGeohash && !hasLocation && !hasExpiration) return null

                return (
                  <div
                    className={classNames(
                      "flex items-center justify-between px-4 -mt-1 mb-2",
                      {
                        "pl-16": asReply || asRepliedTo,
                      }
                    )}
                  >
                    {hasGeohash || hasLocation ? (
                      <GeohashLocation event={targetEvent} className="" />
                    ) : (
                      <div />
                    )}
                    <ExpirationDisplay event={targetEvent} className="" />
                  </div>
                )
              })()}
              <div className={classNames({"pl-12": asReply || asRepliedTo})}>
                <FeedItemContent
                  event={event}
                  referredEvent={referredEvent}
                  standalone={standalone}
                  truncate={truncate}
                />
              </div>
            </div>
            <div
              className={classNames("px-4", {
                "pl-14": asRepliedTo || asReply,
              })}
            >
              {showActions &&
                ((event.kind !== KIND_REACTION &&
                  event.kind !== KIND_ZAP_RECEIPT &&
                  !isRepost(event)) ||
                  referredEvent) && (
                  <>
                    {standalone && content.showReactionsBar && (
                      <>
                        {content.showZaps && !content.hideZapsBarInStandalone && (
                          <ZapsBar event={referredEvent || event} />
                        )}
                        {content.showLikes && !content.hideReactionsBarInStandalone && (
                          <ReactionsBar event={referredEvent || event} />
                        )}
                      </>
                    )}
                    <FeedItemActions
                      feedItemRef={feedItemRef}
                      event={referredEvent ? undefined : event}
                      eventId={referredEvent?.id}
                      standalone={standalone}
                    />
                  </>
                )}
            </div>
          </div>
          {expandOverlay}
        </div>
        {showReplies > 0 && (eventId || event?.id) && (
          <div className="flex flex-col justify-center">
            {standalone && myPubKey && event && (
              <InlineNoteCreator
                repliedEvent={event}
                placeholder="Reply to this post..."
                onPublish={(publishedEvent) => {
                  setOptimisticReplies((prev) =>
                    prev.some((existingEvent) => existingEvent.id === publishedEvent.id)
                      ? prev
                      : [...prev, publishedEvent]
                  )
                  setHasActualReplies(true)
                  onEvent?.(publishedEvent)
                }}
              />
            )}
            {replyFeedConfig && (
              <Feed
                asReply={true}
                feedConfig={replyFeedConfig}
                subscriptionFilters={replySubscriptionFilters}
                injectedEvents={optimisticReplies}
                onEvent={(e) => {
                  onEvent?.(e)
                  setHasActualReplies(true)
                }}
                borderTopFirst={false}
                emptyPlaceholder={null}
                showReplies={showReplies}
                showDisplayAsSelector={false}
                displayAs="list"
              />
            )}
            <FeedItemTitle event={event} />
          </div>
        )}
      </ErrorBoundary>
    </GroupEventScope>
  )
}

export default memo(FeedItem)
