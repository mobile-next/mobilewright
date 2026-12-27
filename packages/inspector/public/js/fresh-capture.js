// Waiting for a screen capture that postdates an action. No DOM access, so tests can import this module.

const DEFAULT_TIMEOUT_MS = 5000
const DEFAULT_RETRY_DELAY_MS = 100

// Resolves true once a capture that was requested after this call has succeeded, false when the
// device goes away or none succeeds in time. A capture already in flight may predate the action
// it should show, and one that failed or was skipped shows nothing, so neither counts.
// `captures`: started() and lastSucceeded() number captures in the order they were requested,
// inFlight() is the running capture's promise or null, refresh() runs one, isActive() is false without a device.
export async function waitForCaptureFromNow(captures, {
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  now = () => performance.now(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  const firstFresh = captures.started() + 1
  const deadline = now() + timeoutMs
  const isFresh = () => captures.isActive() && captures.lastSucceeded() >= firstFresh
  while (captures.isActive() && !isFresh() && now() < deadline) {
    const inFlight = captures.inFlight()
    if (inFlight) {
      await Promise.race([inFlight, sleep(deadline - now())])
      continue
    }
    const succeededBefore = captures.lastSucceeded()
    await Promise.race([captures.refresh(), sleep(deadline - now())])
    if (captures.lastSucceeded() === succeededBefore) {
      await sleep(retryDelayMs)
    }
  }
  return isFresh()
}
