"use client"
import { liveAdvanceApplications } from "@/lib/digivoice/billing"

import * as React from "react"
import {
  findCustomerForNavigation, focusedCustomer, type CustomerFocus, type CustomerSelector,
} from "@/lib/digi-ai/customer-navigation"
import { buildCustomerProfiles } from "@/lib/digivoice/customer-360"
import { useDigiVoice } from "@/lib/digivoice/store"

export function useCustomerFocus() {
  const { view, setView, historyKey, getWorkspaceOwner, getWorkspaceSnapshot } = useDigiVoice()
  const [focus, setFocus] = React.useState<CustomerFocus | null>(null)
  const sequence = React.useRef(0)
  const pending = React.useRef<{ token: number; finish: (ok: boolean) => void } | null>(null)
  const read = React.useCallback(() => {
    const state = getWorkspaceSnapshot()
    return { state, profiles: buildCustomerProfiles(state.invoices, state.payments, state.orders, state.customers, liveAdvanceApplications(state)) }
  }, [getWorkspaceSnapshot])
  const open = React.useCallback(async (selector: CustomerSelector) => {
    const { state, profiles } = read()
    const match = findCustomerForNavigation(state, profiles, selector)
    if (!match.profile) throw Error(match.error)
    pending.current?.finish(false)
    const target: CustomerFocus = {
      token: ++sequence.current, owner: getWorkspaceOwner(), scope: historyKey,
      key: match.profile.key, selector,
    }
    const ok = await new Promise<boolean>((resolve) => {
      const finish = (result: boolean) => {
        window.clearTimeout(timeout)
        if (pending.current?.token === target.token) pending.current = null
        resolve(result)
      }
      const timeout = window.setTimeout(() => finish(false), 1000)
      pending.current = { token: target.token, finish }
      setFocus(target)
      setView("customers")
    })
    if (!ok) throw Error("Could not verify that the requested customer profile opened. Check the register and try again.")
    return match.profile.name
  }, [getWorkspaceOwner, historyKey, read, setView])
  const confirmDetail = React.useCallback((target: CustomerFocus, shownKey?: string) => {
    const current = pending.current
    if (current?.token !== target.token) return
    const { state, profiles } = read()
    const verified = focusedCustomer(state, profiles, target, historyKey, getWorkspaceOwner())
    current.finish(Boolean(shownKey && verified?.key === shownKey))
  }, [getWorkspaceOwner, historyKey, read])
  const release = React.useCallback(() => {
    pending.current?.finish(false)
    setFocus(null)
  }, [])
  React.useLayoutEffect(() => {
    if (view !== "customers" && focus) release()
  }, [focus, release, view])
  React.useEffect(() => () => pending.current?.finish(false), [])
  return { focus, open, confirmDetail, release }
}
