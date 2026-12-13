// Place next to commerce.mjs in lab/pilot. Run with node --test lab/pilot/shared-course.test.mjs.
// In-memory synthetic orders only. No database or network access.
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {init, act, view} from './commerce.mjs'

test('both tiers grant the same configured course content, only plus adds a review', () => {
  const db = {}
  const now = Date.parse('2026-12-13T10:00:00Z')
  init(db, now)
  // Match the service-center route for a fresh signed-in pilot.
  db.shop.grants = []
  db.shop.orders = []
  db.shop.prior = []
  const base = db.shop.products.find(p => p.id === 'group')
  const content = {
    webinarIds: ['group-meeting-1'],
    resources: [{title: 'جزوهٔ مشترک', url: '/handout', archive: false}]
  }
  act(db, 'admin', {action: 'save', product: {...base, ...structuredClone(content)}}, now)
  function buy(product) {
    const member = randomUUID()
    const order = act(db, member, {action: 'order', product}, now)
    act(db, member, {action: 'pay', order: order.id, mode: 'normal'}, now)
    const {course, review} = view(db, member, now).rights
    assert.ok(course)
    return {webinarIds: course.webinarIds, resources: course.resources, personal: !!review}
  }
  const group = buy('group')
  const plus = buy('plus')
  assert.deepEqual(group, {...content, personal: false})
  assert.deepEqual(plus, {...content, personal: true})
})

