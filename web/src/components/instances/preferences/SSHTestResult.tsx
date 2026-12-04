/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { RemoteAccessIndicator } from "@/components/instances/RemoteAccessIndicator"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { FieldHelp } from "@/components/ui/field-help"
import { formatErrorMessage } from "@/lib/format-error-message"
import { useIncognitoMode } from "@/lib/incognito"
import type { Instance, SSHProbe, SSHTestResponse } from "@/types"
import { Check, X } from "lucide-react"
import { useTranslation } from "react-i18next"

interface SSHTestResultProps {
  result: SSHTestResponse
  instance: Instance
  pinning: boolean
  onConfirm: () => void
  onReplace: () => void
}

export function SSHTestResult({ result, instance, pinning, onConfirm, onReplace }: SSHTestResultProps) {
  const { t } = useTranslation("instances")
  const tier = instance.sshTier

  switch (result.status) {
    case "unpinned":
      return (
        <div className="space-y-3" data-ssh-status="unpinned">
          <p className="text-sm font-medium">{t("preferences.ssh.status.unpinned.title")}</p>
          <p className="text-sm text-muted-foreground">{t("preferences.ssh.status.unpinned.text")}</p>
          <Fingerprints result={result} />
          <ProbeTable probe={result.capabilities} tier={tier} />
          <Button type="button" size="sm" pending={pinning} disabled={!result.hostKey} onClick={onConfirm}>
            {pinning ? t("preferences.ssh.buttons.confirming") : t("preferences.ssh.buttons.confirm")}
          </Button>
        </div>
      )
    case "pinned":
      return (
        <div className="space-y-3" data-ssh-status="pinned">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Check className="h-4 w-4 text-success" aria-hidden="true" />
            {t("preferences.ssh.status.pinned.title")}
          </p>
          <ProbeTable probe={result.capabilities} tier={tier} />
          <RemoteAccessIndicator instance={result.capabilities ? { ...instance, sshHardlink: result.capabilities.hardlink } : instance} variant="inline" />
        </div>
      )
    case "mismatch":
      return (
        <div className="space-y-3" data-ssh-status="mismatch">
          <p className="text-sm font-medium text-destructive">{t("preferences.ssh.status.mismatch.title")}</p>
          <p className="text-sm">{t("preferences.ssh.status.mismatch.text")}</p>
          <Fingerprints result={result} />
          <Button type="button" size="sm" variant="destructive" disabled={!result.hostKey} onClick={onReplace}>
            {t("preferences.ssh.buttons.replace")}
          </Button>
        </div>
      )
    case "pin_unreadable":
      return (
        <div className="space-y-3" data-ssh-status="pin_unreadable">
          <p className="text-sm font-medium text-destructive">{t("preferences.ssh.status.pinUnreadable.title")}</p>
          <p className="text-sm">{t("preferences.ssh.status.pinUnreadable.text")}</p>
          {result.hostKey ? (
            <Fingerprints result={result} />
          ) : (
            <p className="text-sm text-muted-foreground">{t("preferences.ssh.status.pinUnreadable.noKey")}</p>
          )}
          <Button type="button" size="sm" variant="destructive" disabled={!result.hostKey} onClick={onReplace}>
            {t("preferences.ssh.buttons.replace")}
          </Button>
        </div>
      )
    case "error":
      return (
        <div className="space-y-2" data-ssh-status="error">
          <p className="text-sm font-medium text-destructive">{t("preferences.ssh.status.error.title")}</p>
          <p className="text-sm break-all" role="alert">{formatErrorMessage(result.error)}</p>
        </div>
      )
  }
}

export function Fingerprints({ result }: { result: SSHTestResponse }) {
  const { t } = useTranslation("instances")
  const [incognitoMode] = useIncognitoMode()
  const blur = incognitoMode ? "blur-sm select-none" : ""
  return (
    <div className="space-y-2">
      {result.pinnedFingerprint && (
        <FingerprintRow label={t("preferences.ssh.fingerprint.pinned")} keyType={result.pinnedKeyType} value={result.pinnedFingerprint} className={blur} />
      )}
      {result.fingerprint && (
        <FingerprintRow
          label={result.pinnedFingerprint ? t("preferences.ssh.fingerprint.presented") : t("preferences.ssh.fingerprint.label")}
          keyType={result.keyType}
          value={result.fingerprint}
          className={blur}
        />
      )}
    </div>
  )
}

function FingerprintRow({ label, keyType, value, className }: { label: string; keyType?: string; value: string; className: string }) {
  return (
    <div>
      <span className="text-xs uppercase text-muted-foreground">{label}{keyType ? ` · ${keyType}` : ""}</span>
      <div className="mt-1 flex items-center gap-2">
        <code className={`w-full flex-1 rounded bg-muted px-2 py-1.5 text-xs font-mono break-all ${className}`}>{value}</code>
        <CopyButton value={value} label={label} className="h-7 w-7" />
      </div>
    </div>
  )
}

function ProbeTable({ probe, tier }: { probe?: SSHProbe; tier: Instance["sshTier"] }) {
  const { t } = useTranslation("instances")
  if (!probe) {
    return null
  }
  const rows: { label: string; ok: boolean }[] = [
    { label: t("preferences.ssh.probes.sftp"), ok: probe.sftp },
    { label: t("preferences.ssh.probes.statvfs"), ok: probe.statvfs },
    { label: t("preferences.ssh.probes.hardlink"), ok: probe.hardlink },
    { label: t("preferences.ssh.probes.limits"), ok: probe.limits },
    { label: t("preferences.ssh.probes.exec"), ok: probe.exec },
    { label: t("preferences.ssh.probes.gnuUserland"), ok: probe.gnuUserland },
  ]
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-sm">
        {t("preferences.ssh.probes.tier", { tier: tier === "exec" ? t("preferences.ssh.probes.tierExec") : t("preferences.ssh.probes.tierSftp") })}
        <FieldHelp>{t("preferences.ssh.probes.tierHint")}</FieldHelp>
      </p>
      <ul className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
        {rows.map((row) => (
          <li key={row.label} className="flex items-center gap-2">
            {row.ok
              ? <Check className="h-4 w-4 text-success" aria-label={t("preferences.ssh.probes.yes")} />
              : <X className="h-4 w-4 text-muted-foreground" aria-label={t("preferences.ssh.probes.no")} />}
            {row.label}
          </li>
        ))}
      </ul>
    </div>
  )
}
