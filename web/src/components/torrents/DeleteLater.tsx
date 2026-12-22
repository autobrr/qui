/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"

import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { DeleteLaterState } from "@/hooks/useDeleteLater"

export function DeleteLaterFields({
  state,
  ratioMayNeverFire,
  replacedNotice,
}: {
  state: DeleteLaterState
  ratioMayNeverFire: boolean
  replacedNotice?: string | null
}) {
  const { t } = useTranslation("torrents")
  const { later, settled, setLater, values, setValues } = state
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Checkbox id="deleteLater" checked={later} disabled={!settled} onCheckedChange={checked => setLater(checked === true)} />
        <label htmlFor="deleteLater" className="text-sm font-medium">{t("scheduledDelete.deleteLater")}</label>
      </div>
      {later && (
        <div className="ml-2 space-y-3 border-l pl-4">
          <div className="flex flex-wrap items-center gap-2">
            <Label size="sm" htmlFor="deleteLaterDays" className="w-24">{t("scheduledDelete.afterSeeding")}</Label>
            <Input
              id="deleteLaterDays"
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={values.days}
              onChange={event => setValues({ ...values, days: event.target.value })}
              className="h-8 w-20"
            />
            <span className="text-xs text-muted-foreground">{t("scheduledDelete.daysUnit")}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label size="sm" htmlFor="deleteLaterRatio" className="w-24">{t("scheduledDelete.orAtRatio")}</Label>
            <Input
              id="deleteLaterRatio"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.1"
              value={values.ratio}
              onChange={event => setValues({ ...values, ratio: event.target.value })}
              className="h-8 w-20"
            />
            <span className="text-xs text-muted-foreground">{t("scheduledDelete.whicheverFirst")}</span>
          </div>
          {ratioMayNeverFire && <p className="text-xs text-warning">{t("scheduledDelete.infiniteRatio")}</p>}
          {replacedNotice && <p className="text-xs text-warning text-pretty">{replacedNotice}</p>}
          <p className="text-xs text-muted-foreground">{t("scheduledDelete.noNewCrossSeeds")}</p>
        </div>
      )}
    </div>
  )
}
