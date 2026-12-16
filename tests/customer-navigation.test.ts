import assert from "node:assert/strict"
import test from "node:test"
import { findCustomerForNavigation, focusedCustomer, parseCustomerNavigation } from "../lib/digi-ai/customer-navigation"
import { buildCustomerProfiles } from "../lib/digivoice/customer-360"
import type { AppState } from "../lib/digivoice/types"
import { createSeedState } from "../lib/digivoice/seed"

test("Customer 360 accepts a full selector and preserves general tab opening", () => {
  assert.deepEqual(parseCustomerNavigation("Hey Digi, open customer Priya Rao"), { kind: "name", value: "Priya Rao" })
  assert.deepEqual(parseCustomerNavigation("ग्राहक फोन ९२०००१००४२ खोलो"), { kind: "phone", value: "९२०००१००४२" })
  assert.equal(parseCustomerNavigation("Open customer 360"), null)
  assert.equal(parseCustomerNavigation("Open customers"), null)
})

function fixture(): AppState {
  const seed = createSeedState()
  return {
    ...seed, payments: [], customers: [], orders: [],
    invoices: [
      { ...seed.invoices[0], customerName: "Test Buyer", customerPhone: "9100010042" },
      { ...seed.invoices[1], customerName: "Test Buyer", customerPhone: "9200010042" },
    ],
  }
}
const byName = { kind: "name", value: "test buyer" } as const
const byPhone = { kind: "phone", value: "+91 92000 10042" } as const
const profiles = (s: ReturnType<typeof fixture>) => buildCustomerProfiles(s.invoices, s.payments, s.orders, s.customers)

test("namesakes, partial numbers and stale scope cannot misroute Customer 360", () => {
  const s = fixture()
  const list = profiles(s)
  assert.match(findCustomerForNavigation(s, list, byName).error ?? "", /More than one/)
  assert.match(findCustomerForNavigation(s, list, { kind: "phone", value: "0042" }).error ?? "", /full 10-digit/)
  const match = findCustomerForNavigation(s, list, byPhone)
  assert.equal(match.profile?.phone, "9200010042")
  assert.deepEqual(match.profile?.purchases.map(p => p.invoiceId), [s.invoices[1].id])
  const focus = { token: 1, key: match.profile!.key, scope: "shop", owner: "owner", selector: byPhone }
  assert.equal(focusedCustomer(s, list, focus, "shop", "owner")?.key, focus.key)
  assert.equal(focusedCustomer(s, list, focus, "shop", "different-owner"), undefined)
  s.invoices.pop()
  assert.equal(focusedCustomer(s, profiles(s), focus, "shop", "owner"), undefined)
})

test("legacy shared phone keys with conflicting names or country codes are refused", () => {
  const s = fixture()
  s.invoices[0].customerPhone = "+44 92000 10042"
  assert.match(findCustomerForNavigation(s, profiles(s), byPhone).error ?? "", /conflicting|Could not find/)
  s.invoices[0].customerPhone = "9200010042"
  s.invoices[0].customerName = "Another Buyer"
  assert.match(findCustomerForNavigation(s, profiles(s), byPhone).error ?? "", /conflicting/)
})

test("voice focus does not display a phone-less cart attached to the first namesake", () => {
  const s = fixture()
  const seed = createSeedState()
  const order = { ...seed.orders[0], id: "ambiguous-cart", status: seed.orders.find(row => row.id === seed.activeOrderId)!.status,
    customerName: "Test Buyer", customerPhone: undefined }
  s.orders = [order]
  const list = profiles(s)
  const first = list.find(row => row.phone === "9100010042")!
  assert.ok(first.openOrders.some(row => row.id === order.id))
  const selected = findCustomerForNavigation(s, list, { kind: "phone", value: "9100010042" })
  assert.equal(selected.profile?.key, first.key)
  assert.deepEqual(selected.profile?.openOrders, [])
})
