import {useEffect} from "react"

export function useZapReceiptPoller(
  showQRCode: boolean,
  fetchZapReceipt: () => (() => void) | undefined
) {
  useEffect(() => {
    if (!showQRCode) return
    // Keep one live subscription until payment, dismissal, or a changed invoice.
    return fetchZapReceipt()
  }, [showQRCode, fetchZapReceipt])
}
