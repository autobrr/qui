/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { useHandoff } from "@/components/kit/use-handoff"
import { useReturnFocus } from "@/components/kit/use-return-focus"
import { LicenseError, LicensePortalLink } from "@/components/themes/LicenseError"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { useActivateLicense, useDeleteLicense, useHasPremiumAccess, useLicenseDetails } from "@/hooks/useLicense"
import { useIsPhone } from "@/hooks/useMediaQuery"
import { isDemo } from "@/lib/demo"
import {
  DODO_CUSTOMER_PORTAL_URL,
  DODO_LIFETIME_CHECKOUT_URL,
  DODO_LIFETIME_PLANS,
  DODO_SUPPORTER_PLANS,
  SUPPORTER_PRODUCT_NAME,
  THEME_LICENSE_MIN_PRICE
} from "@/lib/dodo-constants"
import { themeLicenseCheckoutUrl } from "@/lib/license-checkout"
import { RELEASE_MAP_DAYS } from "@/lib/release-days"
import { cn } from "@/lib/utils"
import { ArrowUpRight, Check, Heart } from "lucide-react"
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from "react"
import { Trans, useTranslation } from "react-i18next"
import { answerReminder, hideShortcut, turnOffReminder, useSupportReminder } from "./reminder"

type SupportDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

type ConfirmPhase =
  | { step: "idle" }
  | { step: "closingMain" }
  | { step: "open"; key: string }
  | { step: "closingConfirm" }

const LICENSE_PLAN = "license"
const LINK = "-my-2 py-2 underline underline-offset-4 hover:text-foreground"

function focusContent(event: Event) {
  event.preventDefault()
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
}

export function SupportDialog({ open, onOpenChange }: SupportDialogProps) {
  const { t } = useTranslation("common")
  const phone = useIsPhone()
  const { isSupporter } = useHasPremiumAccess()
  const deleteLicense = useDeleteLicense()
  const state = useSupportState(open)
  const [confirmPhase, setConfirmPhase] = useState<ConfirmPhase>({ step: "idle" })
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (confirmPhase.step !== "idle") setConfirmPhase({ step: "idle" })
  }

  const returnFocus = useReturnFocus()
  const removeKeyRef = useRef<HTMLButtonElement>(null)
  const returningFromConfirm = useRef(false)

  const mainHandoff = useHandoff((next) => {
    if (!next) setConfirmPhase({ step: "closingMain" })
  })
  const confirmHandoff = useHandoff((next) => {
    if (!next) setConfirmPhase({ step: "closingConfirm" })
  })

  const close = () => onOpenChange(false)
  const requestRemoveKey = (licenseKey: string) => {
    mainHandoff.handOff(() => setConfirmPhase({ step: "open", key: licenseKey }))
  }
  const handleConfirmOpenChange = (next: boolean) => {
    if (next) return
    confirmHandoff.handOff(() => {
      returningFromConfirm.current = true
      setConfirmPhase({ step: "idle" })
    })
  }

  const mainOpen = open && confirmPhase.step === "idle"
  const confirmOpen = open && confirmPhase.step === "open"
  const confirmingKey = confirmPhase.step === "open" ? confirmPhase.key : null
  const title = isSupporter ? t("support.supporter.title") : state.addingKey ? t("support.addKey") : t("support.heading")
  const description = isSupporter ? t("support.supporter.thanks") : state.addingKey ? t("support.key.help") : t("support.intro")

  return (
    <>
      <ResponsiveDialog
        kind="quick"
        size="default"
        closeButton
        open={mainOpen}
        onOpenChange={(next) => {
          if (!next) {
            mainHandoff.cancel()
            onOpenChange(false)
          }
        }}
        headerStart={isSupporter ? <Heart className="size-4 shrink-0 fill-current text-red-500" /> : undefined}
        title={title}
        description={description}
        onOpenAutoFocus={(event) => {
          if (returningFromConfirm.current) {
            returningFromConfirm.current = false
            event.preventDefault()
            if (removeKeyRef.current?.isConnected) removeKeyRef.current.focus()
            else if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
            return
          }
          returnFocus.remember()
          focusContent(event)
        }}
        onCloseAutoFocus={(event) => {
          if (open) mainHandoff.onCloseAutoFocus(event)
          else mainHandoff.cancel()
          if (!event.defaultPrevented) returnFocus.restore(event)
        }}
        footer={phone && !isSupporter && !state.addingKey ? <Checkout planId={state.planId} onAddKey={() => state.setAddingKey(true)} /> : undefined}
      >
        <SupportBody
          state={state}
          inlineCheckout={!phone}
          onClose={close}
          removeKeyRef={removeKeyRef}
          removePending={deleteLicense.isPending}
          onRequestRemoveKey={requestRemoveKey}
        />
      </ResponsiveDialog>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={handleConfirmOpenChange}
        onCloseAutoFocus={(event) => {
          if (open) confirmHandoff.onCloseAutoFocus(event)
          else confirmHandoff.cancel()
        }}
        title={t("support.removeKeyConfirm.title")}
        description={t("support.removeKeyConfirm.description")}
        confirmLabel={t("support.removeKeyConfirm.confirm")}
        onConfirm={() => (confirmingKey ? deleteLicense.mutateAsync(confirmingKey) : undefined)}
      />
    </>
  )
}

type SupportState = {
  planId: string
  setPlanId: (planId: string) => void
  addingKey: boolean
  setAddingKey: (addingKey: boolean) => void
  reminderDays: number | null
}

function useSupportState(open: boolean): SupportState {
  const reminder = useSupportReminder()
  const [planId, setPlanId] = useState<string>(DODO_SUPPORTER_PLANS[0].id)
  const [addingKey, setAddingKey] = useState(false)
  const [reminderDays, setReminderDays] = useState<number | null>(() => (open && reminder.due ? reminder.days : null))
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setPlanId(DODO_SUPPORTER_PLANS[0].id)
      setAddingKey(false)
      setReminderDays(reminder.due ? reminder.days : null)
    }
  }
  return { planId, setPlanId, addingKey, setAddingKey, reminderDays }
}

function useSupporterPlan(planId: string) {
  const { hasPremiumAccess } = useHasPremiumAccess()
  const { data: licenses } = useLicenseDetails()
  const themeLicense = licenses?.find((license) => license.productName !== SUPPORTER_PRODUCT_NAME)
  const licensed = hasPremiumAccess || Boolean(themeLicense)
  const selectedId = licensed && planId === LICENSE_PLAN ? DODO_SUPPORTER_PLANS[0].id : planId
  const yearlyPlan = DODO_SUPPORTER_PLANS.find((plan) => plan.id === selectedId)
  const lifetimePlan = DODO_LIFETIME_PLANS.find((plan) => plan.id === selectedId)
  return { licenses, licensed, selectedId, yearlyPlan, lifetimePlan }
}

function Checkout({ planId, onAddKey }: { planId: string; onAddKey: () => void }) {
  const { t } = useTranslation("common")
  const { licenses, yearlyPlan, lifetimePlan } = useSupporterPlan(planId)
  const supporterPlan = yearlyPlan ?? lifetimePlan
  const openKeyForm = isDemo ? undefined : onAddKey

  return (
    <div className="space-y-2">
      <Button className="h-12 w-full justify-between px-4 aria-disabled:pointer-events-none aria-disabled:opacity-50 sm:h-11" asChild>
        {supporterPlan ? (
          <a href={supporterPlan.url} target="_blank" rel="noopener noreferrer" onClick={openKeyForm}>
            <span className="font-medium">{t("support.checkout")}</span>
            <span className="tabular-nums opacity-90">
              {t(yearlyPlan ? "support.plans.yearly" : "support.plans.once", { price: supporterPlan.price })}
            </span>
          </a>
        ) : (
          <a href={licenses ? themeLicenseCheckoutUrl() : undefined} aria-disabled={!licenses || undefined}>
            <span className="font-medium">{t("support.checkout")}</span>
            <span className="tabular-nums opacity-90">{t("support.fromPrice", { price: THEME_LICENSE_MIN_PRICE })}</span>
          </a>
        )}
      </Button>
      <p className="text-xs leading-5 text-muted-foreground">
        {yearlyPlan && t("support.terms.yearly", { price: yearlyPlan.price })}
        {lifetimePlan && (
          <Trans
            ns="common"
            i18nKey="support.terms.once"
            values={{ price: lifetimePlan.price }}
            components={{
              amount: <a href={DODO_LIFETIME_CHECKOUT_URL} target="_blank" rel="noopener noreferrer" className={LINK} onClick={openKeyForm} />,
            }}
          />
        )}
        {!supporterPlan && t("support.terms.license", { price: THEME_LICENSE_MIN_PRICE })}
      </p>
    </div>
  )
}

function ReleaseMap({ days }: { days: number[] }) {
  const { t } = useTranslation("common")
  const releaseDays = new Set(days)

  return (
    <section className="space-y-2">
      <p className="text-sm leading-6">{t("support.releases", { count: days.length })}</p>
      <div
        className="grid grid-flow-col grid-cols-[repeat(52,minmax(0,1fr))] grid-rows-7 gap-[2px]"
        role="img"
        aria-label={t("support.releaseMap")}
      >
        {Array.from({ length: RELEASE_MAP_DAYS }, (_, day) => (
          <span key={day} className={cn("aspect-square rounded-[1.5px]", releaseDays.has(day) ? "bg-foreground/90" : "bg-foreground/12")} />
        ))}
      </div>
      <p className="flex items-center gap-1.5 text-xs leading-5 text-muted-foreground">
        <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-[1.5px] bg-foreground/90" />
        {t("support.releaseDay")}
      </p>
    </section>
  )
}

function SupportBody({
  state,
  inlineCheckout,
  onClose,
  removeKeyRef,
  removePending,
  onRequestRemoveKey,
}: {
  state: SupportState
  inlineCheckout: boolean
  onClose: () => void
  removeKeyRef: RefObject<HTMLButtonElement | null>
  removePending: boolean
  onRequestRemoveKey: (licenseKey: string) => void
}) {
  const { t } = useTranslation("common")
  const { isSupporter } = useHasPremiumAccess()
  const reminder = useSupportReminder()
  const { planId, setPlanId, addingKey, setAddingKey, reminderDays } = state
  const { licenses, licensed, selectedId, yearlyPlan, lifetimePlan } = useSupporterPlan(planId)

  useEffect(() => {
    if (reminder.due) answerReminder()
  }, [reminder.due])

  const supporterKey = licenses?.find((license) => license.productName === SUPPORTER_PRODUCT_NAME)
  const removeKey = supporterKey && (
    <button
      ref={removeKeyRef}
      type="button"
      className={LINK}
      disabled={removePending}
      onClick={() => onRequestRemoveKey(supporterKey.licenseKey)}
    >
      {t("support.removeKey")}
    </button>
  )

  if (isSupporter) {
    return (
      <div className="space-y-4">
        <p className="text-xs leading-5 text-muted-foreground max-sm:text-13">
          <Trans ns="common" i18nKey="support.supporter.detail" components={{ portal: <LicensePortalLink /> }} />
        </p>
        <Button variant="outline" className="h-11 w-full justify-between px-4 sm:h-10" asChild>
          <a href={DODO_CUSTOMER_PORTAL_URL} target="_blank" rel="noopener noreferrer">
            {t("support.supporter.manage")}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        </Button>
        {removeKey && <p className="text-xs leading-5 text-muted-foreground max-sm:text-13">{removeKey}</p>}
      </div>
    )
  }

  if (addingKey) {
    return <SupporterKeyForm onDone={() => setAddingKey(false)} />
  }

  const releaseDays = import.meta.env.VITE_RELEASE_DAYS ?? []

  const row = (id: string, title: string, note: string) => (
    <label
      key={id}
      className={cn(
        "flex min-h-[3.25rem] cursor-pointer items-center gap-3 border-b px-3.5 py-1.5 last:border-b-0 sm:min-h-0 sm:py-2",
        id === selectedId ? "bg-accent/60" : "hover:bg-muted/40"
      )}
    >
      <RadioGroupItem value={id} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium tabular-nums">{title}</span>
        <span className="block text-xs leading-5 text-muted-foreground">{note}</span>
      </span>
    </label>
  )

  return (
    <div className="flex flex-col gap-4">
      {(reminderDays !== null || licensed || supporterKey?.status === "invalid") && (
        <div className="space-y-2">
          {reminderDays !== null && (
            <p className="text-xs leading-5 text-muted-foreground">{t("support.reminder.serverDays", { count: reminderDays })}</p>
          )}
          {licensed && (
            <p className="flex items-start gap-2 text-sm leading-5 sm:leading-6">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-success sm:mt-1" />
              {t("support.licensed")}
            </p>
          )}
          {supporterKey?.status === "invalid" && (
            <div className="space-y-1.5 rounded-md border px-3 py-2 text-xs leading-5 text-muted-foreground max-sm:text-13">
              <p>
                <Trans ns="common" i18nKey="support.ended" components={{ portal: <LicensePortalLink /> }} />
              </p>
              <p className="flex flex-wrap gap-x-4">
                <a href={DODO_CUSTOMER_PORTAL_URL} target="_blank" rel="noopener noreferrer" className={LINK}>
                  {t("support.supporter.manage")}
                </a>
                {removeKey}
              </p>
            </div>
          )}
        </div>
      )}

      {releaseDays.length > 0 && <ReleaseMap days={releaseDays} />}

      <RadioGroup value={selectedId} onValueChange={setPlanId} className="gap-0 overflow-hidden rounded-md border">
        {DODO_SUPPORTER_PLANS.map((plan) => row(
          plan.id,
          t("support.plans.yearly", { price: plan.price }),
          t(licensed ? "support.plans.yearlyNote" : "support.plans.yearlyNoteWithLicense", { price: plan.monthlyPrice })
        ))}
        {DODO_LIFETIME_PLANS.map((plan) => row(
          plan.id,
          t("support.plans.once", { price: plan.price }),
          t(licensed ? "support.plans.lifetimeNote" : "support.plans.lifetimeNoteWithLicense")
        ))}
        {!licensed && row(
          LICENSE_PLAN,
          t("support.plans.license", { price: THEME_LICENSE_MIN_PRICE }),
          t("support.plans.licenseNote")
        )}
      </RadioGroup>

      {inlineCheckout && <Checkout planId={planId} onAddKey={() => setAddingKey(true)} />}

      <div className="space-y-2.5 text-xs leading-5 text-muted-foreground max-sm:space-y-3 max-sm:text-13">
        <p>{yearlyPlan || lifetimePlan ? t("support.perks.yearly") : t("support.perks.license")}</p>
        {!isDemo && (
          <p>
            {t("support.existing")}{" "}
            <button type="button" className={LINK} onClick={() => setAddingKey(true)}>
              {t("support.addKey")}
            </button>
          </p>
        )}
        {supporterKey && supporterKey.status !== "invalid" && <p>{removeKey}</p>}
        {!isDemo && reminder.settled && !reminder.shortcutHidden && (
          <p>
            <Trans
              ns="common"
              i18nKey={reminder.reminderOff ? "support.reminder.notForYouHeart" : "support.reminder.notForYou"}
              components={{
                reminder: <button type="button" className={LINK} onClick={() => turnOffReminder(t)} />,
                heart: (
                  <button
                    type="button"
                    className={LINK}
                    onClick={() => {
                      onClose()
                      hideShortcut(t)
                    }}
                  />
                ),
              }}
            />
          </p>
        )}
      </div>
    </div>
  )
}

function SupporterKeyForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation("common")
  const activateLicense = useActivateLicense()
  const [key, setKey] = useState("")
  const inputId = useId()

  const submit = (event: FormEvent) => {
    event.preventDefault()
    activateLicense.mutate(key.trim(), { onSuccess: onDone })
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <div className="space-y-2">
        <Label htmlFor={inputId}>{t("support.key.label")}</Label>
        <Input
          id={inputId}
          value={key}
          onChange={(event) => setKey(event.target.value)}
          className="font-mono"
          autoComplete="off"
          spellCheck={false}
        />
        {activateLicense.isError && <LicenseError error={activateLicense.error} className="text-xs" />}
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-11 flex-1 sm:h-10" disabled={activateLicense.isPending} onClick={onDone}>
          {t("support.key.back")}
        </Button>
        <Button type="submit" className="h-11 flex-1 sm:h-10" disabled={!key.trim()} pending={activateLicense.isPending}>
          {activateLicense.isPending ? t("support.key.activating") : t("support.key.submit")}
        </Button>
      </div>
    </form>
  )
}
