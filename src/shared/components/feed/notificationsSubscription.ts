import {getSocialGraph, socialGraphLoaded} from "@/utils/socialGraph"
import {useSocialGraphStore} from "@/stores/socialGraph"
import {shouldHideUnsolicitedEvent} from "@/utils/visibility"
import {getZappingUser, getZapAmount} from "@/utils/nostr.ts"
import {getNotificationTarget} from "@/utils/threadReferences"
import {
  notifications,
  Notification as IrisNotification,
  type NotificationEvent,
} from "@/utils/notifications"
import {SortedMap} from "@/utils/SortedMap/SortedMap"
import {useNotificationsStore} from "@/stores/notifications"
import {useUserStore} from "@/stores/user"
import {useSettingsStore} from "@/stores/settings"
import {allowsBulkPost, immediateReplyTag, isBulkPost} from "@/utils/bulkNotifications"
import {watchParentAuthors} from "@/utils/bulkNotificationCache"
import {savePushFollows} from "@/utils/notificationPushContext"
import {cacheEvent, getEventSync} from "@/utils/eventCache"
import debounce from "lodash/debounce"
import {nostr} from "@/utils/nostrClient"
import {AppEvent, EventSubscription} from "@/lib/nostr"
import {
  KIND_REACTION,
  KIND_REPOST,
  KIND_TEXT_NOTE,
  KIND_ZAP_RECEIPT,
  KIND_HIGHLIGHT,
  KIND_PICTURE_FIRST,
  DEBUG_NAMESPACES,
} from "@/utils/constants"
import {createDebugLogger} from "@/utils/createDebugLogger"

function rememberLatestActorEvent(
  notification: IrisNotification,
  {user, time, content, event}: NotificationEvent
) {
  const previous = notification.users.get(user)
  if (
    !previous ||
    time > previous.time ||
    (time === previous.time && event.id < (previous.eventId ?? ""))
  ) {
    notification.users.set(user, {time, content, eventId: event.id})
  }
}

const {log, warn} = createDebugLogger(DEBUG_NAMESPACES.UI_FEED)

let sub: EventSubscription | undefined
let unsubscribeFromGraph: (() => void) | undefined
let unsubscribeFromSettings: (() => void) | undefined
let unsubscribeFromAuth: (() => void) | undefined
let cancelPendingReadyWait: (() => void) | undefined
let subscriptionGeneration = 0
let notificationsSubscriptionEnabled = false

const hasReadyGraphFor = (publicKey: string) =>
  useSocialGraphStore.getState().isReady && getSocialGraph().getRoot() === publicKey

const resetLatestNotification = () => {
  let latest = 0
  for (const notification of notifications.values()) {
    latest = Math.max(latest, notification.time)
  }
  const store = useNotificationsStore.getState()
  store.setLatestNotification(latest)
  store.updateRefreshRouteSignal()
  return latest
}

const clearNotificationCollection = () => {
  notifications.clear()
  const store = useNotificationsStore.getState()
  store.setLatestNotification(0)
  store.updateRefreshRouteSignal()
}

const disposeActiveSubscription = () => {
  const previousSub = sub
  const previousGraphUnsubscribe = unsubscribeFromGraph
  const previousSettingsUnsubscribe = unsubscribeFromSettings
  sub = undefined
  unsubscribeFromGraph = undefined
  unsubscribeFromSettings = undefined
  previousGraphUnsubscribe?.()
  previousSettingsUnsubscribe?.()
  previousSub?.stop()
}

const cancelPendingAndActiveSubscription = () => {
  subscriptionGeneration += 1
  scheduleNotificationsSubscription.cancel()
  cancelPendingReadyWait?.()
  disposeActiveSubscription()
}

// Clean up notifications from muted users by filtering out muted events
const cleanupHiddenNotifications = (allowsPost: (event: AppEvent) => boolean) => {
  let cleanedCount = 0
  const toRemove: string[] = []
  const toReinsert: Array<[string, IrisNotification]> = []

  for (const [key, notification] of notifications) {
    // Skip if no events array (old cached notifications)
    if (!notification.events || notification.events.length === 0) {
      continue
    }

    // Filter with the same sender-aware policy used when admitting live events.
    // In particular, zap receipts are signed by a service while `user` is the
    // actual zap sender whose visibility must be checked.
    const cleanedEvents = notification.events.filter((notifEvent) => {
      if (
        shouldHideUnsolicitedEvent(notifEvent.event, notifEvent.user) ||
        !allowsPost(notifEvent.event)
      ) {
        cleanedCount++
        return false
      }
      return true
    })

    if (cleanedEvents.length === 0) {
      // No valid events left, remove entire notification
      toRemove.push(key)
    } else if (cleanedEvents.length !== notification.events.length) {
      // Some events were filtered, update the notification
      notification.events = cleanedEvents

      const latestEvent = cleanedEvents.reduce((latest, current) =>
        current.time > latest.time ? current : latest
      )
      notification.time = latestEvent.time
      notification.id = latestEvent.event.id
      notification.tags = latestEvent.event.tags
      if (
        notification.kind === KIND_TEXT_NOTE ||
        notification.kind === KIND_PICTURE_FIRST
      ) {
        notification.content = latestEvent.content || ""
      }

      // Rebuild users map from cleaned events for backward compatibility
      notification.users.clear()
      for (const event of cleanedEvents) rememberLatestActorEvent(notification, event)
      toReinsert.push([key, notification])
    }
  }

  // SortedMap derives order when an entry is inserted. Remove changed entries
  // before re-adding them so a newly exposed older event moves to its true slot.
  const changedKeys = [...toRemove, ...toReinsert.map(([key]) => key)]
  changedKeys.forEach((key) => notifications.delete(key))
  toReinsert.forEach(([key, notification]) => notifications.set(key, notification))
  const latest = resetLatestNotification()

  if (cleanedCount > 0 || toRemove.length > 0) {
    log(`Cleaned ${cleanedCount} events and removed ${toRemove.length} notifications`)
  }
  return latest
}

const waitForReadyGraph = async (myPubKey: string, generation: number) => {
  await socialGraphLoaded
  if (
    generation !== subscriptionGeneration ||
    useUserStore.getState().publicKey !== myPubKey
  ) {
    return false
  }
  if (hasReadyGraphFor(myPubKey)) return true

  return new Promise<boolean>((resolve) => {
    let settled = false
    const unsubscribeWaiters: Array<() => void> = []

    function finish(ready: boolean) {
      if (settled) return
      settled = true
      if (cancelPendingReadyWait === cancelThisWait) {
        cancelPendingReadyWait = undefined
      }
      unsubscribeWaiters.forEach((unsubscribe) => unsubscribe())
      resolve(ready)
    }
    const cancelThisWait = () => finish(false)
    const check = () => {
      if (
        generation !== subscriptionGeneration ||
        useUserStore.getState().publicKey !== myPubKey
      ) {
        finish(false)
      } else if (hasReadyGraphFor(myPubKey)) {
        finish(true)
      }
    }

    unsubscribeWaiters.push(
      useSocialGraphStore.subscribe(check),
      useUserStore.subscribe(check)
    )
    cancelPendingReadyWait = cancelThisWait
    check()
  })
}

const startNotificationsSubscriptionNow = async (
  myPubKey: string,
  generation: number
) => {
  if (!(await waitForReadyGraph(myPubKey, generation))) return
  if (generation !== subscriptionGeneration || !hasReadyGraphFor(myPubKey)) return

  disposeActiveSubscription()
  if (generation !== subscriptionGeneration || !hasReadyGraphFor(myPubKey)) return

  // Keep a bounded replay window for bulk posts. Following the sender or learning
  // the immediate parent's author can make an already received event eligible.
  const bulkPosts = new Map<string, AppEvent>()
  const parentAuthors = new WeakMap<AppEvent, string>()
  function rememberBulk(event: AppEvent) {
    bulkPosts.set(event.id, event)
    if (bulkPosts.size > 100) bulkPosts.delete(bulkPosts.keys().next().value!)
  }
  const allowsPost = (event: AppEvent) => {
    if (!isBulkPost(event)) return true
    const parent = immediateReplyTag(event)
    if (parent && !parentAuthors.has(event)) {
      const cached = getEventSync(parent[1])
      if (cached?.id === parent[1] && cached.isValid)
        parentAuthors.set(event, cached.pubkey)
    }
    return allowsBulkPost(
      event,
      myPubKey,
      getSocialGraph().isFollowing(myPubKey, event.pubkey),
      parentAuthors.get(event)
    )
  }
  for (const notification of notifications.values()) {
    for (const {event} of notification.events ?? []) {
      if (isBulkPost(event)) rememberBulk(event)
    }
  }
  let latest = cleanupHiddenNotifications(allowsPost)
  savePushFollows(myPubKey)

  const kinds: number[] = [
    KIND_REACTION,
    KIND_REPOST,
    KIND_TEXT_NOTE, // replies
    KIND_ZAP_RECEIPT,
    KIND_HIGHLIGHT,
    KIND_PICTURE_FIRST, // when tagged
  ]

  const filters = {
    kinds: kinds,
    ["#p"]: [myPubKey],
    limit: 100,
  }

  const nextSub = nostr().subscribe(filters)
  if (generation !== subscriptionGeneration || !hasReadyGraphFor(myPubKey)) {
    nextSub.stop()
    return
  }
  sub = nextSub
  const isCurrent = () =>
    generation === subscriptionGeneration && sub === nextSub && hasReadyGraphFor(myPubKey)
  let stopParents: (() => void) | undefined
  let parentKey = ""
  let scheduled = false
  function refreshParentWatch() {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      if (!isCurrent()) return
      const ids = [
        ...new Set(
          Array.from(bulkPosts.values(), (item) => immediateReplyTag(item)?.[1]).filter(
            (id): id is string => !!id
          )
        ),
      ].sort()
      const key = ids.join(",")
      if (key === parentKey) return
      parentKey = key
      stopParents?.()
      stopParents = ids.length
        ? watchParentAuthors(ids, (authors) => {
            if (!isCurrent()) return
            for (const event of bulkPosts.values()) {
              const parent = immediateReplyTag(event)
              const author = parent && authors.get(parent[1])
              if (author) parentAuthors.set(event, author)
            }
            recheck()
          })
        : undefined
    })
  }
  function recheck() {
    latest = cleanupHiddenNotifications(allowsPost)
    for (const event of bulkPosts.values()) {
      if (!allowsPost(event)) continue
      const key = `${getNotificationTarget(event)}-${event.kind}`
      if (
        !notifications
          .get(key)
          ?.events.some(
            (item) => item.user === event.pubkey && item.time >= event.created_at
          )
      )
        void acceptEvent(event)
    }
  }
  refreshParentWatch()

  const graphUnsubscribe = useSocialGraphStore.subscribe((state, previousState) => {
    if (generation !== subscriptionGeneration || sub !== nextSub) return

    // Events received while the graph is being re-rooted/hydrated are rejected.
    // Reopen the subscription once the stable snapshot is ready so its history
    // query recovers anything that arrived during that interval.
    if (!previousState.isReady && state.isReady && hasReadyGraphFor(myPubKey)) {
      const nextGeneration = ++subscriptionGeneration
      cancelPendingReadyWait?.()
      scheduleNotificationsSubscription(myPubKey, nextGeneration)
      return
    }
    if (!hasReadyGraphFor(myPubKey)) return

    if (
      state.version !== previousState.version ||
      state.muteListVersion !== previousState.muteListVersion
    ) {
      savePushFollows(myPubKey)
      recheck()
    }
  })
  unsubscribeFromGraph = graphUnsubscribe
  const settingsUnsubscribe = useSettingsStore.subscribe((state, previousState) => {
    if (generation !== subscriptionGeneration || sub !== nextSub) return
    if (
      state.content.maxFollowDistanceForReplies !==
      previousState.content.maxFollowDistanceForReplies
    ) {
      // Tightening removes newly hidden senders immediately. Loosening does not
      // resurrect historical entries; the next graph/subscription refresh will.
      latest = cleanupHiddenNotifications(allowsPost)
    }
  })
  unsubscribeFromSettings = settingsUnsubscribe
  nextSub.on("close", () => {
    stopParents?.()
    if (sub === nextSub) sub = undefined
    if (unsubscribeFromGraph === graphUnsubscribe) {
      unsubscribeFromGraph = undefined
      graphUnsubscribe()
    }
    if (unsubscribeFromSettings === settingsUnsubscribe) {
      unsubscribeFromSettings = undefined
      settingsUnsubscribe()
    }
  })

  async function acceptEvent(event: AppEvent) {
    const user = event.kind === KIND_ZAP_RECEIPT ? getZappingUser(event) : event.pubkey
    if (!user) {
      warn("no user for event", event)
      return
    }

    const eTag = getNotificationTarget(event)
    if (!eTag || !event.created_at) return

    const canUseEvent = () =>
      generation === subscriptionGeneration &&
      sub === nextSub &&
      hasReadyGraphFor(myPubKey) &&
      (event.kind === KIND_ZAP_RECEIPT || event.pubkey !== myPubKey) &&
      !shouldHideUnsolicitedEvent(event, user) &&
      allowsPost(event)

    if (!canUseEvent()) return

    let content: string | undefined = undefined
    if (event.kind === KIND_TEXT_NOTE || event.kind === KIND_REACTION) {
      content = event.content
    } else if (event.kind === KIND_ZAP_RECEIPT) {
      const zapAmount = await getZapAmount(event)
      if (zapAmount <= 0) return
      content = zapAmount.toString()
    } else if (event.kind === KIND_PICTURE_FIRST) {
      content = event.content
    }

    // Zap amount parsing is asynchronous. Recheck auth generation, graph
    // readiness, and current visibility immediately before every mutation.
    if (!canUseEvent()) return

    cacheEvent(event)

    {
      const key = `${eTag}-${event.kind}`

      const notification =
        notifications.get(key) ||
        ({
          id: event.id,
          originalEventId: eTag,
          users: new SortedMap([], "time"),
          events: [], // Initialize events array
          kind: event.kind,
          time: event.created_at,
          content: event.content,
          tags: event.tags,
        } as IrisNotification)
      // Add event to the events array
      const existingEventIndex = notification.events.findIndex((e) =>
        event.kind === KIND_REACTION ? e.event.id === event.id : e.user === user
      )
      if (
        existingEventIndex === -1 ||
        notification.events[existingEventIndex].time < event.created_at
      ) {
        const notificationEvent = {
          event,
          user,
          time: event.created_at,
          content,
        }

        if (existingEventIndex !== -1) {
          notification.events[existingEventIndex] = notificationEvent
        } else {
          notification.events.push(notificationEvent)
        }

        rememberLatestActorEvent(notification, notificationEvent)
      }
      if (event.created_at > notification.time) {
        notification.time = event.created_at
        // Update notification content with the latest reply/reaction
        if (event.kind === KIND_TEXT_NOTE && event.content) {
          // For text notes (replies), update the notification content and ID to show the latest reply
          notification.content = event.content
          notification.id = event.id
        } else if (event.kind === KIND_PICTURE_FIRST && event.content) {
          // For picture-first posts, update the notification content
          notification.content = event.content
        }
      }

      notifications.set(key, notification)

      const store = useNotificationsStore.getState()
      if (event.created_at > latest) {
        latest = event.created_at
        store.setLatestNotification(latest)
      } else {
        store.updateRefreshRouteSignal()
      }
    }
  }
  nextSub.on("event", (event: AppEvent) => {
    if (isBulkPost(event) && !bulkPosts.has(event.id)) {
      rememberBulk(event)
      refreshParentWatch()
    }
    void acceptEvent(event)
  })
}

const scheduleNotificationsSubscription = debounce(
  (myPubKey: string, generation: number) => {
    void startNotificationsSubscriptionNow(myPubKey, generation)
  },
  500
)

const ensureAuthSubscription = () => {
  if (unsubscribeFromAuth) return
  unsubscribeFromAuth = useUserStore.subscribe((state, previousState) => {
    if (state.publicKey === previousState.publicKey) return

    clearNotificationCollection()
    cancelPendingAndActiveSubscription()
    if (notificationsSubscriptionEnabled && state.publicKey) {
      const generation = ++subscriptionGeneration
      cancelPendingReadyWait?.()
      scheduleNotificationsSubscription(state.publicKey, generation)
    }
  })
}

export const startNotificationsSubscription = (myPubKey?: string) => {
  notificationsSubscriptionEnabled = true
  ensureAuthSubscription()
  if (!myPubKey || typeof myPubKey !== "string") {
    clearNotificationCollection()
    cancelPendingAndActiveSubscription()
    return
  }

  const generation = ++subscriptionGeneration
  cancelPendingReadyWait?.()
  scheduleNotificationsSubscription(myPubKey, generation)
}

export const stopNotificationsSubscription = () => {
  notificationsSubscriptionEnabled = false
  cancelPendingAndActiveSubscription()
  const previousAuthUnsubscribe = unsubscribeFromAuth
  unsubscribeFromAuth = undefined
  previousAuthUnsubscribe?.()
}
