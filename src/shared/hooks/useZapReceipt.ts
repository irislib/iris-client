import {useEffect, useState} from "react"
import type {AppEvent} from "@/lib/nostr"
import {parseZapReceipt} from "@/utils/zapUtils"

type Receipt = Awaited<ReturnType<typeof parseZapReceipt>>

export function useZapReceipt(event?: AppEvent) {
  const [result, setResult] = useState<{event: AppEvent; receipt: Receipt}>()
  useEffect(() => {
    if (!event || event.kind !== 9735) return
    let active = true
    void parseZapReceipt(event).then((receipt) => {
      if (active) setResult({event, receipt})
    })
    return () => {
      active = false
    }
  }, [event])
  return result?.event === event ? result?.receipt : null
}
