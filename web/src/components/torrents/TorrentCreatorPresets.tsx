/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState } from "react"
import { useTranslation } from "react-i18next"
import { z } from "zod"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useClientSetting, useClientSettingsSettled } from "@/lib/client-settings"
import { announceHost, CREATOR_PRESETS_KEY, creatorSettingsSchema, type CreatorValues } from "./torrent-creator-fields"

const presetSchema = z.object({
  name: z.string().min(1),
  settings: creatorSettingsSchema,
  trackers: z.array(z.object({ host: z.string().min(1), source: z.string().optional(), useActive: z.boolean() })),
})

type CreatorPreset = z.infer<typeof presetSchema>
const presetsSchema = z.array(presetSchema)
const PRESETS_SETTING: { defaultValue: CreatorPreset[]; parse: (raw: string) => CreatorPreset[] } = {
  defaultValue: [],
  parse: (raw) => presetsSchema.parse(JSON.parse(raw)),
}

interface TorrentCreatorPresetsProps {
  activeTrackers?: Record<string, string>
  getValues: () => CreatorValues
  onApply: (preset: CreatorPreset) => void
}

export function TorrentCreatorPresets({ activeTrackers, getValues, onApply }: TorrentCreatorPresetsProps) {
  const { t } = useTranslation("torrents")
  const settled = useClientSettingsSettled()
  const [presets, setPresets] = useClientSetting(CREATOR_PRESETS_KEY, PRESETS_SETTING)
  const [selectedName, setSelectedName] = useState("")
  const [newName, setNewName] = useState("")
  const selected = presets.find((preset) => preset.name === selectedName)
  const name = newName.trim()
  const canSaveAs = settled && name !== "" && !presets.some((preset) => preset.name === name)

  function save(presetName: string) {
    const values = getValues()
    const knownURLs = Object.values(activeTrackers ?? {})
    const trackers = values.trackers.flatMap(({ announceURL, source, host, useActive, activeURLs }) => {
      const site = announceHost(announceURL) || host
      const trimmed = announceURL.trim()
      const isActive = trimmed ? knownURLs.includes(trimmed) || (activeURLs?.includes(trimmed) ?? false) : !!useActive
      return site ? [{ host: site, source, useActive: isActive }] : []
    })
    const preset = { name: presetName, settings: creatorSettingsSchema.parse(values), trackers }
    setPresets((previous) => previous.some((entry) => entry.name === presetName)
      ? previous.map((entry) => entry.name === presetName ? preset : entry)
      : [...previous, preset])
    setSelectedName(presetName)
    setNewName("")
  }

  return (
    <fieldset disabled={!settled} className="space-y-2">
      <legend className="text-sm font-medium">{t("creatorDialog.presets")}</legend>
      {presets.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <Select value="" disabled={!settled} onValueChange={(presetName) => {
            const preset = presets.find((entry) => entry.name === presetName)
            if (!preset) return
            onApply(preset)
            setSelectedName(presetName)
          }}>
            <SelectTrigger aria-label={t("creatorDialog.applyPreset")}>
              <SelectValue placeholder={selected?.name ?? t("creatorDialog.applyPreset")} />
            </SelectTrigger>
            <SelectContent>
              {presets.map(({ name: presetName }) => <SelectItem key={presetName} value={presetName}>{presetName}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" disabled={!selected} onClick={() => selected && save(selected.name)}>
            {t("creatorDialog.updatePreset")}
          </Button>
          <Button type="button" variant="outline" disabled={!selected} onClick={() => {
            setPresets((previous) => previous.filter((preset) => preset.name !== selectedName))
            setSelectedName("")
          }}>
            {t("creatorDialog.deletePreset")}
          </Button>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Label htmlFor="creator-preset-name" className="sr-only">{t("creatorDialog.presetName")}</Label>
        <Input id="creator-preset-name" value={newName} placeholder={t("creatorDialog.presetName")}
          onChange={(event) => setNewName(event.target.value)} onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return
            event.preventDefault()
            if (canSaveAs) save(name)
          }} />
        <Button type="button" variant="outline" disabled={!canSaveAs} onClick={() => save(name)}>
          {t("creatorDialog.savePreset")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("creatorDialog.presetHelp")}</p>
    </fieldset>
  )
}
