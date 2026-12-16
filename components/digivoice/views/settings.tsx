"use client"

import * as React from "react"
import { useTheme } from "next-themes"
import {
  BadgeIndianRupee,
  Check,
  Database,
  Languages,
  Moon,
  Palette,
  RotateCcw,
  Save,
  ShieldAlert,
  Store,
  Sun,
} from "lucide-react"

import AvatarPicker, {
  avatarSeed,
  type AvatarValue,
} from "@/components/kokonutui/avatar-picker"
import HoldButton from "@/components/kokonutui/hold-button"
import SaveStatus from "@/components/kokonutui/save-status"
import SwitchButton from "@/components/kokonutui/switch-button"
import { PwaInstallCard } from "@/components/digivoice/pwa"
import { LabelChip, Panel, SectionHeader } from "@/components/digivoice/ui"
import {
  ActionButton,
  Field,
  inputClass,
  reportResult,
} from "@/components/digivoice/view-kit"
import { buildInvoiceNumber, formatINR } from "@/lib/digivoice/billing"
import { useDigiVoice } from "@/lib/digivoice/store"
import type { Shop } from "@/lib/digivoice/types"
import { cn } from "@/lib/utils"

function parseAvatar(
  seed: string,
  fallbackName: string,
  fallbackVariant: number
): AvatarValue {
  const [name, variant] = seed.split(":")
  return {
    displayName: name?.trim() || fallbackName,
    variant: Number.isFinite(Number(variant))
      ? Number(variant)
      : fallbackVariant,
  }
}

export function shopSettingsFields(shop: Shop) {
  return {
    name: shop.name,
    ownerName: shop.ownerName,
    phone: shop.phone,
    email: shop.email,
    address: shop.address,
    gstin: shop.gstin,
    upiId: shop.upiId,
    taxPercent: String(shop.taxPercent),
    taxLabel: shop.taxLabel,
    invoicePrefix: shop.invoicePrefix,
    maxActiveCarts: String(shop.maxActiveCarts ?? 5),
  }
}

type ShopField = keyof ReturnType<typeof shopSettingsFields>
export type ShopSettingsDraft = Partial<
  Record<ShopField, { base: string; value: string }>
>
const FIELD_NAMES: Record<ShopField, string> = {
  name: "shop name",
  ownerName: "owner name",
  phone: "phone",
  email: "email",
  address: "address",
  gstin: "GSTIN",
  upiId: "UPI ID",
  taxPercent: "tax percent",
  taxLabel: "tax label",
  invoicePrefix: "invoice prefix",
  maxActiveCarts: "maximum active carts",
}

export function reviewedShopSettingsPatch(
  shop: Shop,
  drafts: ShopSettingsDraft
): Partial<Shop> {
  const live = shopSettingsFields(shop)
  const patch: Partial<Shop> = {}
  const fields = Object.keys(drafts) as ShopField[]
  for (const field of fields) {
    const edit = drafts[field]
    if (!edit) continue
    let value = edit.value.trim()
    if (field === "name" && !value) throw Error("The shop needs a name.")
    if (field === "ownerName" && !value) continue
    if (field === "gstin") value = value.toUpperCase()
    if (field === "invoicePrefix") {
      value = value
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "")
        .slice(0, 8)
      if (!value)
        throw Error("Give the invoice prefix at least one letter or digit.")
    }
    if (field === "maxActiveCarts" || field === "taxPercent") {
      const amount = value ? Number(value) : NaN
      if (
        field === "taxPercent" &&
        (!Number.isFinite(amount) || amount < 0 || amount > 100)
      )
        throw Error("Tax must be between 0 and 100.")
      if (
        field === "maxActiveCarts" &&
        (!Number.isInteger(amount) || amount < 1 || amount > 100)
      )
        throw Error(
          "Maximum active carts must be a whole number from 1 to 100."
        )
      value = String(amount)
      if (value === live[field]) continue
      if (live[field] !== edit.base)
        throw Error(
          "The " +
            FIELD_NAMES[field] +
            " changed while you were editing. Review the latest saved value."
        )
      patch[field] = amount
      continue
    }
    if (field === "taxLabel" && !value) {
      const chosenTax = drafts.taxPercent?.value.trim()
      const displayedTax =
        chosenTax && Number.isFinite(Number(chosenTax))
          ? Number(chosenTax)
          : shop.taxPercent
      value = "GST " + displayedTax + "%"
    }
    if (value === live[field]) continue
    if (live[field] !== edit.base)
      throw Error(
        "The " +
          FIELD_NAMES[field] +
          " changed while you were editing. Review the latest saved value."
      )
    patch[field] = value
  }
  return patch
}

export default function SettingsView() {
  const {
    state,
    shared,
    getWorkspaceSnapshot,
    getWorkspaceOwner,
    waitForWorkspaceSave,
    historyKey,
    updateShop,
    resetDemo,
    notify,
    todayRevenue,
  } = useDigiVoice()
  const { theme, setTheme } = useTheme()
  const shop = state.shop

  const currentFields = shopSettingsFields(shop)
  const [staged, setStaged] = React.useState<{
    owner: string
    fields: ShopSettingsDraft
  }>({ owner: historyKey, fields: {} })
  const [saving, setSaving] = React.useState(false)
  const saveInProgress = React.useRef(false)
  const fields = staged.owner === historyKey ? staged.fields : {}
  const fieldValue = (field: ShopField) =>
    fields[field]?.value ?? currentFields[field]
  const editField = (field: ShopField, value: string) => {
    const latest = shopSettingsFields(getWorkspaceSnapshot().shop)
    setStaged((old) => {
      const next = { ...(old.owner === historyKey ? old.fields : {}) }
      if (value === latest[field]) delete next[field]
      else next[field] = { base: next[field]?.base ?? latest[field], value }
      return { owner: historyKey, fields: next }
    })
  }
  const conflicts = (Object.keys(fields) as ShopField[]).filter((field) => {
    const draft = fields[field]
    return (
      draft &&
      draft.base !== currentFields[field] &&
      draft.value !== currentFields[field]
    )
  })
  const clearConflicts = () => {
    setStaged((old) => {
      if (old.owner !== historyKey) return old
      const next = { ...old.fields }
      conflicts.forEach((key) => delete next[key])
      return { owner: historyKey, fields: next }
    })
  }

  const [avatar, setAvatar] = React.useState<AvatarValue>(() =>
    parseAvatar(shop.avatarSeed, shop.ownerName, shop.avatarVariant)
  )

  const preview = buildInvoiceNumber(
    (fieldValue("invoicePrefix") || "INV").toUpperCase(),
    state.invoices
  )

  return (
    <div className="space-y-4">
      <SectionHeader
        description="Manage the shop details and billing defaults used for new invoices."
        eyebrow="Settings"
        title="Shop setup"
      />

      <PwaInstallCard />

      <div className="grid gap-4 xl:grid-cols-[1.4fr_0.9fr]">
        <Panel className="p-4">
          <SectionHeader
            action={
              <LabelChip>
                {shared ? "Shared shop" : "Browser storage"}
              </LabelChip>
            }
            description="These details appear on invoices, emails and printed receipts."
            eyebrow="Identity"
            title="Shop details"
          />

          <form
            className="mt-3 space-y-3"
            onSubmit={async (event) => {
              event.preventDefault()
              if (saveInProgress.current || staged.owner !== historyKey) return
              const owner = getWorkspaceOwner()
              const submitted = staged.fields
              let patch: Partial<Shop>
              try {
                patch = reviewedShopSettingsPatch(
                  getWorkspaceSnapshot().shop,
                  submitted
                )
              } catch (error) {
                notify(
                  error instanceof Error
                    ? error.message
                    : "Review the shop settings and try again.",
                  "error"
                )
                return
              }
              if (!Object.keys(patch).length) {
                notify("No shop details changed.", "info")
                return
              }
              saveInProgress.current = true
              setSaving(true)
              try {
                const outcome = updateShop(patch)
                if (!outcome.ok) {
                  notify(outcome.message, "error")
                  return
                }
                if (
                  !(await waitForWorkspaceSave()) ||
                  getWorkspaceOwner() !== owner ||
                  (Object.keys(patch) as (keyof Shop)[]).some(
                    (key) => getWorkspaceSnapshot().shop[key] !== patch[key]
                  )
                ) {
                  notify(
                    "Shop settings could not be verified in storage. Check your saved changes before retrying.",
                    "error"
                  )
                  return
                }
                const committed = shopSettingsFields(
                  getWorkspaceSnapshot().shop
                )
                setStaged((old) => {
                  if (old.owner !== historyKey) return old
                  const next = { ...old.fields }
                  for (const field of Object.keys(submitted) as ShopField[]) {
                    const draft = next[field]
                    if (draft === submitted[field]) delete next[field]
                    else if (
                      draft &&
                      patch[field] !== undefined &&
                      draft.base === submitted[field]?.base
                    )
                      next[field] = { ...draft, base: committed[field] }
                  }
                  return { owner: historyKey, fields: next }
                })
                notify("Shop settings saved.", "success")
              } catch {
                notify(
                  "Shop settings could not be verified in storage. Check your saved changes before retrying.",
                  "error"
                )
              } finally {
                saveInProgress.current = false
                setSaving(false)
              }
            }}
          >
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Field label="Shop name">
                <input
                  className={inputClass}
                  onChange={(event) => editField("name", event.target.value)}
                  value={fieldValue("name")}
                />
              </Field>
              <Field label="Owner name">
                <input
                  className={inputClass}
                  onChange={(event) =>
                    editField("ownerName", event.target.value)
                  }
                  value={fieldValue("ownerName")}
                />
              </Field>
              <Field label="Phone">
                <input
                  className={inputClass}
                  onChange={(event) => editField("phone", event.target.value)}
                  value={fieldValue("phone")}
                />
              </Field>
              <Field label="Email">
                <input
                  className={inputClass}
                  onChange={(event) => editField("email", event.target.value)}
                  type="email"
                  value={fieldValue("email")}
                />
              </Field>
            </div>

            <Field label="Address">
              <textarea
                className="min-h-16 w-full resize-y rounded-xl border border-border bg-background/80 px-3 py-2 text-sm transition outline-none placeholder:text-muted-foreground/70 focus:border-ring focus:ring-2 focus:ring-ring/20"
                onChange={(event) => editField("address", event.target.value)}
                value={fieldValue("address")}
              />
            </Field>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <Field label="GSTIN">
                <input
                  className={cn(inputClass, "tabular")}
                  onChange={(event) => editField("gstin", event.target.value)}
                  value={fieldValue("gstin")}
                />
              </Field>
              <Field label="UPI ID">
                <input
                  className={inputClass}
                  onChange={(event) => editField("upiId", event.target.value)}
                  value={fieldValue("upiId")}
                />
              </Field>
              <Field label="Tax percent" hint="Applied to every new line item.">
                <input
                  className={inputClass}
                  max={100}
                  min={0}
                  onChange={(event) =>
                    editField("taxPercent", event.target.value)
                  }
                  step="0.01"
                  type="number"
                  value={fieldValue("taxPercent")}
                />
              </Field>
              <Field label="Tax label" hint="Shown on invoices and receipts.">
                <input
                  className={inputClass}
                  onChange={(event) =>
                    editField("taxLabel", event.target.value)
                  }
                  value={fieldValue("taxLabel")}
                />
              </Field>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <Field
                label="Invoice prefix"
                hint={`Next bill looks like ${preview}.`}
              >
                <input
                  className={cn(inputClass, "tabular uppercase")}
                  maxLength={8}
                  onChange={(event) =>
                    editField("invoicePrefix", event.target.value)
                  }
                  value={fieldValue("invoicePrefix")}
                />
              </Field>
              <div className="flex items-end">
                <div className="w-full rounded-xl border border-border/60 bg-muted/35 px-3 py-2">
                  <p className="text-[9px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
                    Today so far
                  </p>
                  <p className="tabular font-display text-lg leading-tight">
                    {formatINR(todayRevenue)}
                  </p>
                </div>
              </div>
            </div>

            <label className="block text-xs">
              Maximum active carts
              <input
                type="number"
                min={1}
                max={100}
                required
                className={inputClass}
                value={fieldValue("maxActiveCarts")}
                onChange={(e) => editField("maxActiveCarts", e.target.value)}
              />
            </label>
            {conflicts.length > 0 && (
              <div
                className="rounded-xl border border-border bg-muted/40 p-3 text-xs"
                role="status"
              >
                Saved elsewhere while you were editing:{" "}
                {conflicts.map((key) => FIELD_NAMES[key]).join(", ")}.
                <button
                  className="ml-2 underline"
                  type="button"
                  onClick={clearConflicts}
                >
                  Use latest saved values
                </button>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
              <p className="text-[11px] text-muted-foreground">
                Existing invoices keep their original shop details.
              </p>
              <ActionButton type="submit" disabled={saving}>
                <Save className="size-4" />
                Save shop details
              </ActionButton>
            </div>
          </form>
        </Panel>

        <div className="space-y-4">
          <Panel className="overflow-hidden p-4">
            <SectionHeader
              description="Used on the profile menu and as the shop's face."
              eyebrow="Avatar"
              title="Owner identity"
            />
            <div className="mt-2">
              <AvatarPicker
                description="Spin the coin to pick a face, or edit the name."
                onChange={(value) => setAvatar(value)}
                onComplete={(value) => {
                  const seed = avatarSeed(value.displayName, value.variant)
                  reportResult(
                    notify,
                    updateShop({
                      avatarSeed: seed,
                      avatarVariant: value.variant,
                    })
                  )
                }}
                submitLabel="Use this face"
                title="Pick an avatar"
                value={avatar}
              />
            </div>
          </Panel>

          <Panel className="p-4">
            <SectionHeader
              description="The shop's standing note. Saves automatically after you pause."
              eyebrow="Notes"
              title="Counter memo"
            />
            <div className="mt-3">
              <SaveStatus
                defaultText={shop.notes}
                idleMs={800}
                onSave={async (text) => {
                  updateShop({ notes: text })
                }}
                title="Shop notes"
              />
            </div>
          </Panel>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Panel className="p-4">
          <SectionHeader
            description="Switch the full interface, including charts and receipts."
            eyebrow="Appearance"
            title="Theme"
          />
          <div className="mt-3 flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-2xl bg-primary/10 text-primary-text">
              {theme === "dark" ? (
                <Moon className="size-5" />
              ) : (
                <Sun className="size-5" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {theme === "dark" ? "Dark counter" : "Warm daylight"}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Saved by the theme provider.
              </p>
            </div>
            <SwitchButton
              onThemeChange={(next) => setTheme(next)}
              size="lg"
              theme={theme === "dark" ? "dark" : "light"}
            />
          </div>
        </Panel>

        <Panel className="p-4">
          <SectionHeader
            description="The parser handles these without a network call."
            eyebrow="Language"
            title="Voice input"
          />
          <div className="mt-3 flex flex-wrap gap-1.5">
            {["English", "हिंदी", "Hinglish"].map((language) => (
              <span
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card/70 px-3 text-xs font-medium"
                key={language}
              >
                <Languages className="size-3.5 text-saffron" />
                {language}
              </span>
            ))}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            Examples: “add 2 kg basmati rice”, “do kilo chawal”, “aaj kitna
            becha?”, “mark Imran urgent”.
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <LabelChip>Rule-based</LabelChip>
            <LabelChip>On-device</LabelChip>
            <LabelChip>Paise-exact</LabelChip>
          </div>
        </Panel>

        {!shared && (
          <Panel className="border-red-200/70 bg-red-50/35 p-4 dark:border-red-500/25 dark:bg-red-500/[0.06]">
            <SectionHeader
              description="Restores the seeded shop, carts, invoices and history."
              eyebrow="Danger zone"
              title="Reset the demo"
            />
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-200/80 bg-card/70 px-2.5 py-2 dark:border-red-500/25">
              <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-red-600 dark:text-red-300" />
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                This clears every local change, including new products, carts
                and email events. Hold the button to confirm.
              </p>
            </div>
            <div className="mt-3">
              <HoldButton
                holdDuration={1400}
                holdingLabel="Keep holding to reset…"
                onHoldComplete={() => resetDemo()}
                resetAfter={0}
                variant="red"
              >
                <RotateCcw className="size-4" />
                Hold to reset demo
              </HoldButton>
            </div>
          </Panel>
        )}
      </div>

      <Panel className="bg-muted/25 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex size-10 items-center justify-center rounded-2xl bg-primary/10 text-primary-text">
              <Database className="size-5" />
            </span>
            <div>
              <p className="text-sm font-medium">
                {shared ? "Shared shop storage" : "Local demo store"}
              </p>
              <p className="mt-0.5 max-w-xl text-xs leading-relaxed text-muted-foreground">
                {shared
                  ? "Shop records save to the owner’s database."
                  : "Shop records save in this browser."}{" "}
                Invoice emails open in Gmail for review.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <LabelChip>
              <Store className="mr-1 size-3" />
              {state.products.length} products
            </LabelChip>
            <LabelChip>
              <BadgeIndianRupee className="mr-1 size-3" />
              {state.invoices.length} invoices
            </LabelChip>
            <LabelChip>
              <Palette className="mr-1 size-3" />
              {state.orders.length} orders
            </LabelChip>
          </div>
        </div>
        <p className="mt-3 flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <Check className="size-3 text-emerald-600 dark:text-emerald-300" />
          Demo data is reproducible: the reset recreates a known seed.
        </p>
      </Panel>
    </div>
  )
}
