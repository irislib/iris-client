import {useSubscriptionStatus} from "@/shared/hooks/useSubscriptionStatus"
import {ChangeEvent, useState, useEffect, useRef, useSyncExternalStore} from "react"
import {useUserStore} from "@/stores/user"
import {useSettingsStore} from "@/stores/settings"
import {stripHttps} from "./mediaservers-utils"
import {SettingsGroup} from "@/shared/components/settings/SettingsGroup"
import {SettingsGroupItem} from "@/shared/components/settings/SettingsGroupItem"
import {SettingsInputItem} from "@/shared/components/settings/SettingsInputItem"
import {DefaultImgProxy, DefaultVidProxy} from "@/shared/utils/imgproxy"
import {
  clearHashtreeUploadFailure,
  getHashtreeUploadFailure,
  subscribeHashtreeUploadFailure,
} from "@/lib/hashtree"
import {toSafeHttpUrl} from "@/utils/utils"

function MediaServers() {
  const {
    mediaservers,
    defaultMediaserver,
    discoverOwnBlossomServers,
    ownBlossomServers,
    mediaserversCustomized,
    setDefaultMediaserver,
    addMediaserver,
    removeMediaserver,
    restoreDefaultMediaservers,
    setDiscoverOwnBlossomServers,
    ensureDefaultMediaserver,
    publicKey,
  } = useUserStore()
  const {imgproxy, updateImgproxy} = useSettingsStore()
  const [newServer, setNewServer] = useState("")
  const [newProtocol, setNewProtocol] = useState<"blossom" | "nip96">("blossom")
  const {isSubscriber, isLoading} = useSubscriptionStatus(publicKey)
  const prevIsSubscriber = useRef(isSubscriber)
  const uploadFailure = useSyncExternalStore(
    subscribeHashtreeUploadFailure,
    getHashtreeUploadFailure
  )

  useEffect(() => {
    if (!isLoading && !mediaserversCustomized) {
      ensureDefaultMediaserver(isSubscriber)
    }
  }, [isSubscriber, isLoading, mediaserversCustomized, ensureDefaultMediaserver])

  useEffect(() => {
    if (!isLoading && prevIsSubscriber.current !== isSubscriber) {
      if (!mediaserversCustomized) {
        restoreDefaultMediaservers(isSubscriber)
      }
      prevIsSubscriber.current = isSubscriber
    }
  }, [isSubscriber, isLoading, mediaserversCustomized, restoreDefaultMediaservers])

  function handleDefaultServerChange(e: ChangeEvent<HTMLSelectElement>) {
    const selectedServer = mediaservers.find((s) => s.url === e.target.value)
    if (selectedServer) {
      setDefaultMediaserver(selectedServer)
    }
  }

  function handleAddServer() {
    const trimmed = newServer.trim()
    if (!trimmed) return
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    const safeUrl = toSafeHttpUrl(candidate)?.replace(/\/+$/, "")
    if (safeUrl && !mediaservers.some((s) => s.url.replace(/\/+$/, "") === safeUrl)) {
      addMediaserver({
        url: safeUrl,
        protocol: newProtocol,
        isDefault: false,
      })
      setNewServer("")
    }
  }

  function handleRemoveServer(url: string) {
    removeMediaserver(url)
    if (defaultMediaserver?.url === url) {
      const remainingServers = mediaservers.filter((s) => s.url !== url)
      setDefaultMediaserver(remainingServers[0] || null)
    }
  }

  function handleRestoreDefaults() {
    restoreDefaultMediaservers(isSubscriber)
  }

  const serverErrorEntries = uploadFailure
    ? Object.entries(uploadFailure.serverErrors)
    : []

  return (
    <div className="bg-base-200 min-h-full">
      <div className="p-4">
        <div className="space-y-6">
          {uploadFailure && (
            <div
              role="alert"
              className={`alert ${uploadFailure.exhausted ? "alert-error" : "alert-warning"} text-sm`}
            >
              <div className="flex-1 min-w-0">
                <div className="font-medium">
                  Encrypted Blossom upload failed: {uploadFailure.message}
                </div>
                {serverErrorEntries.length > 0 && (
                  <div className="text-xs opacity-80 mt-1 break-words">
                    {serverErrorEntries
                      .map(([server, err]) => `${stripHttps(server)}: ${err}`)
                      .join(" · ")}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={clearHashtreeUploadFailure}
              >
                Dismiss
              </button>
            </div>
          )}

          <SettingsGroup title="Default Server">
            <SettingsGroupItem>
              <div className="flex justify-between items-center">
                <span>Media Server</span>
                <select
                  aria-label="Select default server"
                  className="select select-sm bg-base-200 border-base-content/20"
                  value={defaultMediaserver?.url || ""}
                  onChange={handleDefaultServerChange}
                >
                  {mediaservers.map((server) => (
                    <option key={server.url} value={server.url}>
                      {stripHttps(server.url)} ({server.protocol})
                    </option>
                  ))}
                </select>
              </div>
            </SettingsGroupItem>

            <SettingsGroupItem isLast>
              <div className="flex flex-col gap-1">
                <div className="flex justify-between items-center gap-4">
                  <span>Use Nostr Blossom servers (kind 10063)</span>
                  <input
                    type="checkbox"
                    aria-label="Use Nostr Blossom servers (kind 10063)"
                    className="toggle toggle-primary"
                    checked={discoverOwnBlossomServers}
                    onChange={(e) => setDiscoverOwnBlossomServers(e.target.checked)}
                  />
                </div>
                <div className="text-xs text-base-content/70">
                  Discover your published Blossom servers from Nostr for uploads.
                  {discoverOwnBlossomServers && ownBlossomServers.length > 0
                    ? ` Discovered: ${ownBlossomServers.map(stripHttps).join(", ")}`
                    : ""}
                </div>
              </div>
            </SettingsGroupItem>
          </SettingsGroup>

          <SettingsGroup title="Add Server">
            <SettingsGroupItem>
              <div className="flex flex-col space-y-3">
                <div className="flex gap-2">
                  <input
                    type="url"
                    className="bg-base-200 rounded-lg px-3 py-2 text-sm border border-base-content/20 flex-1"
                    placeholder="server.example.com"
                    value={newServer}
                    onChange={(e) => setNewServer(e.target.value)}
                  />
                  <select
                    className="select select-sm bg-base-200 border-base-content/20"
                    value={newProtocol}
                    onChange={(e) =>
                      setNewProtocol(e.target.value as "blossom" | "nip96")
                    }
                  >
                    <option value="blossom">Blossom</option>
                    <option value="nip96">NIP-96</option>
                  </select>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={handleAddServer}
                    disabled={!newServer}
                  >
                    Add
                  </button>
                </div>
              </div>
            </SettingsGroupItem>

            <SettingsGroupItem>
              <div className="text-sm text-base-content/70">
                <a
                  href="https://github.com/hzrd149/blossom"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link"
                >
                  Blossom
                </a>{" "}
                is a specification for storing content addressed files on media servers.
              </div>
            </SettingsGroupItem>

            <SettingsGroupItem isLast>
              <div className="text-sm text-base-content/70">
                <a
                  href="https://github.com/nostr-protocol/nips/blob/master/96.md"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link"
                >
                  NIP-96
                </a>{" "}
                is a Nostr protocol extension for file uploads.
              </div>
            </SettingsGroupItem>
          </SettingsGroup>

          <SettingsGroup title="Configured Servers">
            <SettingsGroupItem isLast={mediaservers.length === 0}>
              <div className="flex justify-between items-center">
                <span className="text-sm text-base-content/70">
                  {mediaservers.length} server{mediaservers.length !== 1 ? "s" : ""}
                </span>
                <button
                  className="btn btn-sm btn-outline"
                  onClick={handleRestoreDefaults}
                >
                  Restore Defaults
                </button>
              </div>
            </SettingsGroupItem>

            {mediaservers.map((server, index) => (
              <SettingsGroupItem
                key={server.url}
                isLast={index === mediaservers.length - 1}
              >
                <div className="flex items-center justify-between">
                  {(() => {
                    const safeServerUrl = toSafeHttpUrl(server.url)
                    return safeServerUrl ? (
                      <a
                        href={safeServerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 link link-primary"
                      >
                        {stripHttps(server.url)} ({server.protocol})
                      </a>
                    ) : (
                      <span className="flex-1 text-base-content/70">
                        {stripHttps(server.url)} ({server.protocol})
                      </span>
                    )
                  })()}
                  <button
                    className="btn btn-sm btn-error ml-4"
                    onClick={() => handleRemoveServer(server.url)}
                  >
                    Remove
                  </button>
                </div>
              </SettingsGroupItem>
            ))}
          </SettingsGroup>

          <SettingsGroup title="Image Proxy">
            <SettingsGroupItem>
              <div className="flex justify-between items-center">
                <span>Load images via proxy</span>
                <input
                  type="checkbox"
                  className="toggle toggle-primary"
                  checked={imgproxy.enabled}
                  onChange={(e) => updateImgproxy({enabled: e.target.checked})}
                />
              </div>
            </SettingsGroupItem>

            <SettingsGroupItem>
              <div className="flex justify-between items-center">
                <span>Fallback to original source</span>
                <input
                  type="checkbox"
                  className="toggle toggle-primary"
                  checked={imgproxy.fallbackToOriginal}
                  onChange={(e) => updateImgproxy({fallbackToOriginal: e.target.checked})}
                />
              </div>
            </SettingsGroupItem>

            <SettingsInputItem
              label="Image Proxy URL"
              value={imgproxy.url}
              placeholder={DefaultImgProxy.url}
              onChange={(value) => updateImgproxy({url: value})}
              type="url"
            />

            <SettingsInputItem
              label="Video Proxy URL"
              value={imgproxy.vidproxyUrl}
              placeholder={DefaultVidProxy.url}
              onChange={(value) => updateImgproxy({vidproxyUrl: value})}
              type="url"
            />

            <SettingsInputItem
              label="Key"
              value={imgproxy.key}
              placeholder={`Default: ${DefaultImgProxy.key.slice(0, 16)}...`}
              onChange={(value) => updateImgproxy({key: value})}
            />

            <SettingsInputItem
              label="Salt"
              value={imgproxy.salt}
              placeholder={`Default: ${DefaultImgProxy.salt.slice(0, 16)}...`}
              onChange={(value) => updateImgproxy({salt: value})}
            />

            <SettingsGroupItem isLast>
              <div className="text-sm text-base-content/70">
                <a
                  href="https://github.com/imgproxy/imgproxy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link"
                >
                  imgproxy
                </a>{" "}
                is a server for resizing and converting remote images.
              </div>
            </SettingsGroupItem>
          </SettingsGroup>
        </div>
      </div>
    </div>
  )
}

export default MediaServers
