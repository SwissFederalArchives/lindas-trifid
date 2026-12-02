import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createRequestAbort } from '../../lib/requestAbort.js'

test('a completed HTTP response releases listeners without aborting', () => {
  const request = { raw: new EventEmitter() }
  const reply = { raw: Object.assign(new EventEmitter(), { writableFinished: true }) }
  const scope = createRequestAbort(request, reply, 100)
  reply.raw.emit('finish')
  reply.raw.emit('close')
  assert.equal(scope.signal.aborted, false)
  assert.equal(request.raw.listenerCount('aborted'), 0)
  assert.equal(reply.raw.listenerCount('close'), 0)
})

test('disconnects cancel downstream work and clear the deadline', () => {
  const request = { raw: new EventEmitter() }
  const reply = { raw: new EventEmitter() }
  const scope = createRequestAbort(request, reply, 100)
  reply.raw.emit('close')
  assert.equal(scope.signal.aborted, true)
  assert.equal(scope.signal.reason.name, 'AbortError')
  assert.equal(request.raw.listenerCount('aborted'), 0)
})

test('the total request deadline is distinct from disconnects', async () => {
  const scope = createRequestAbort({}, {}, 10)
  await delay(20)
  assert.equal(scope.signal.reason.statusCode, 504)
  scope.dispose()
})
