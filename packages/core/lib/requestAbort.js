/** Cancel downstream work when the caller disconnects or its deadline expires. */
export const createRequestAbort = (request, reply, timeout = 0) => {
  const controller = new AbortController()
  let timer
  const dispose = () => {
    clearTimeout(timer)
    request.raw?.removeListener('aborted', disconnected)
    reply.raw?.removeListener('close', disconnected)
    reply.raw?.removeListener('finish', dispose)
  }
  const disconnected = () => {
    if (!reply.raw?.writableFinished) {
      controller.abort(new DOMException('The client disconnected', 'AbortError'))
    }
    dispose()
  }
  request.raw?.once('aborted', disconnected)
  reply.raw?.once('close', disconnected)
  reply.raw?.once('finish', dispose)
  if (timeout > 0) {
    timer = setTimeout(() => controller.abort(Object.assign(new Error('Dereferencing timed out'), {
      name: 'TimeoutError', statusCode: 504,
    })), timeout)
    timer.unref?.()
  }
  if (request.raw?.aborted || reply.raw?.destroyed) disconnected()
  return { signal: controller.signal, dispose }
}
