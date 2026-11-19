/** One FIFO budget per Trifid instance, shared by every plugin query. */
export const createQueryLimiter = (concurrency = 8) => {
  concurrency = Number(concurrency)
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error('globals.queryConcurrency must be a positive integer')
  }
  let active = 0
  const waiting = new Set()
  const acquire = (signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const start = () => {
      signal?.removeEventListener('abort', cancel)
      active++
      let released = false
      resolve(() => {
        if (released) return
        released = true
        active--
        const next = waiting.values().next().value
        if (next) {
          waiting.delete(next)
          next.start()
        }
      })
    }
    const entry = { start }
    const cancel = () => {
      waiting.delete(entry)
      reject(signal.reason)
    }
    if (active < concurrency) return start()
    // Backpressure must also bound memory retained by queued requests.
    if (waiting.size >= concurrency * 8) {
      return reject(Object.assign(new Error('SPARQL query queue is full'), { statusCode: 503 }))
    }
    waiting.add(entry)
    signal?.addEventListener('abort', cancel, { once: true })
  })
  return { acquire }
}
