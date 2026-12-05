/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { RemoteAccessIndicator } from "@/components/instances/RemoteAccessIndicator"
import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { useSSHSetup } from "@/hooks/useSSHSetup"
import { formatErrorMessage } from "@/lib/format-error-message"
import { useIncognitoMode } from "@/lib/incognito"
import type { Instance } from "@/types"
import { useForm } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { PreferencesFormShell } from "./PreferencesFormShell"
import { Fingerprints, SSHTestResult } from "./SSHTestResult"

interface InstanceSSHPanelProps {
  instance: Instance
}

function sshDefaults(instance: Instance) {
  return {
    host: instance.sshHost ?? "",
    port: instance.sshPort ?? 22,
    username: instance.sshUsername ?? "",
    privateKey: "",
  }
}

const endpointOf = ({ host, port, username }: { host: string; port: number | undefined; username: string }) => `${host}:${port ?? ""}:${username}`

export function InstanceSSHPanel({ instance }: InstanceSSHPanelProps) {
  const queryClient = useQueryClient()
  const onChanged = useCallback(() => queryClient.invalidateQueries({ queryKey: ["instances"] }), [queryClient])
  const setup = useSSHSetup({ instanceId: instance.id, onChanged })
  const endpoint = endpointOf({ host: instance.sshHost ?? "", port: instance.sshPort, username: instance.sshUsername ?? "" })
  const [seen, setSeen] = useState<{ endpoint: string; saving: string | null }>({ endpoint, saving: null })

  if (seen.endpoint !== endpoint) {
    if (seen.saving !== endpoint) setup.reset()
    setSeen({ endpoint, saving: null })
  }

  return (
    <SSHCredentialsForm
      key={`${instance.id}:${endpoint}`}
      instance={instance}
      setup={setup}
      onSaving={(saving) => setSeen(previous => ({ ...previous, saving }))}
    />
  )
}

interface SSHCredentialsFormProps extends InstanceSSHPanelProps {
  setup: ReturnType<typeof useSSHSetup>
  onSaving: (endpoint: string) => void
}

function SSHCredentialsForm({ instance, setup, onSaving }: SSHCredentialsFormProps) {
  const { t } = useTranslation("instances")
  const [incognitoMode] = useIncognitoMode()
  const { state, test, save, clear, pin } = setup
  const [replaceOpen, setReplaceOpen] = useState(false)
  const [removeOpen, setRemoveOpen] = useState(false)

  const stored = !!instance.sshUsername
  const busy = state.kind !== "idle"
  const result = state.result

  const endpointChanged = (value: { host: string; port: number; username: string }) =>
    !stored || value.host.trim() !== instance.sshHost || value.port !== instance.sshPort || value.username.trim() !== instance.sshUsername
  const hasUnsavedEdits = (value: { host: string; port: number; username: string; privateKey: string }) =>
    value.privateKey !== "" || (stored && endpointChanged(value))

  const form = useForm({
    defaultValues: sshDefaults(instance),
    onSubmit: async ({ value }) => {
      const needsKey = endpointChanged(value)
      if (!needsKey && value.privateKey === "") {
        return
      }
      const credentials = { host: value.host.trim(), port: value.port, username: value.username.trim(), privateKey: value.privateKey }
      onSaving(endpointOf(credentials))
      if (await save(credentials)) {
        form.reset({ ...form.state.values, privateKey: "" })
        toast.success(t("preferences.ssh.toast.saved"))
      }
    },
  })

  const handleClear = async () => {
    if (await clear()) {
      toast.success(t("preferences.ssh.toast.cleared"))
    }
  }

  const blur = incognitoMode ? "blur-sm select-none" : ""

  return (
    <>
      <PreferencesFormShell
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          form.handleSubmit()
        }}
        footer={(
          <div className="flex w-full items-center justify-between gap-2">
            <div>
              {stored && (
                <Button type="button" variant="outline" disabled={busy} onClick={() => setRemoveOpen(true)}>
                  {t("preferences.ssh.buttons.clear")}
                </Button>
              )}
            </div>
            <form.Subscribe selector={(s) => [s.canSubmit, s.isSubmitting]}>
              {([canSubmit, isSubmitting]) => (
                <Button type="submit" pending={state.kind === "saving"} disabled={!canSubmit || isSubmitting || busy} className="min-w-32">
                  {t("preferences.ssh.buttons.save")}
                </Button>
              )}
            </form.Subscribe>
          </div>
        )}
      >
        <fieldset disabled={busy} className="space-y-6">
          {instance.hasLocalFilesystemAccess && (
            <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground" role="status">
              {stored ? t("preferences.ssh.localWins") : t("preferences.ssh.localOnNotNeeded")}
            </p>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <form.Field
              name="host"
              validators={{ onChange: ({ value }) => value.trim() === "" ? t("preferences.ssh.validation.hostRequired") : undefined }}
            >
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor="ssh-host" className="flex items-center gap-2">
                    {t("preferences.ssh.labels.host")} <span className="text-destructive" aria-hidden="true">*</span>
                    <FieldHelp>{t("preferences.ssh.labels.hostDescription")}</FieldHelp>
                  </Label>
                  <Input
                    id="ssh-host"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    placeholder={t("preferences.ssh.placeholders.host")}
                    className={blur}
                    autoComplete="off"
                    aria-required="true"
                    aria-invalid={field.state.meta.isTouched && !!field.state.meta.errors[0]}
                  />
                  {field.state.meta.isTouched && field.state.meta.errors[0] && (
                    <p className="text-sm text-destructive" role="alert">{field.state.meta.errors[0]}</p>
                  )}
                </div>
              )}
            </form.Field>

            <form.Field
              name="port"
              validators={{ onChange: ({ value }) => Number.isInteger(value) && value >= 1 && value <= 65535 ? undefined : t("preferences.ssh.validation.portRange") }}
            >
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor="ssh-port">{t("preferences.ssh.labels.port")}</Label>
                  <Input
                    id="ssh-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(Number(e.target.value))}
                    aria-invalid={field.state.meta.isTouched && !!field.state.meta.errors[0]}
                  />
                  {field.state.meta.isTouched && field.state.meta.errors[0] && (
                    <p className="text-sm text-destructive" role="alert">{field.state.meta.errors[0]}</p>
                  )}
                </div>
              )}
            </form.Field>

            <form.Field
              name="username"
              validators={{ onChange: ({ value }) => value.trim() === "" ? t("preferences.ssh.validation.usernameRequired") : undefined }}
            >
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor="ssh-username">
                    {t("preferences.ssh.labels.username")} <span className="text-destructive" aria-hidden="true">*</span>
                  </Label>
                  <Input
                    id="ssh-username"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    className={blur}
                    autoComplete="off"
                    aria-required="true"
                    aria-invalid={field.state.meta.isTouched && !!field.state.meta.errors[0]}
                  />
                  {field.state.meta.isTouched && field.state.meta.errors[0] && (
                    <p className="text-sm text-destructive" role="alert">{field.state.meta.errors[0]}</p>
                  )}
                </div>
              )}
            </form.Field>
          </div>

          <form.Field
            name="privateKey"
            validators={{
              onChangeListenTo: ["host", "port", "username"],
              onChange: ({ value, fieldApi }) => {
                const { host, port, username } = fieldApi.form.state.values
                return value === "" && endpointChanged({ host, port, username }) ? t("preferences.ssh.validation.keyRequired") : undefined
              },
            }}
          >
            {(field) => (
              <div className="space-y-2">
                <Label htmlFor="ssh-private-key" className="flex items-center gap-2">
                  {t("preferences.ssh.labels.privateKey")}
                  <FieldHelp>{t("preferences.ssh.labels.privateKeyDescription")}</FieldHelp>
                </Label>
                <Textarea
                  id="ssh-private-key"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder={stored ? t("preferences.ssh.placeholders.privateKeyStored") : t("preferences.ssh.placeholders.privateKey")}
                  rows={5}
                  spellCheck={false}
                  className={`font-mono text-xs ${blur}`}
                  autoComplete="off"
                  aria-invalid={!!field.state.meta.errors[0]}
                />
                {field.state.meta.errors[0] && (
                  <p className="text-sm text-destructive" role="alert">{field.state.meta.errors[0]}</p>
                )}
              </div>
            )}
          </form.Field>

          {state.kind === "idle" && state.error && (
            <p className="text-sm text-destructive" role="alert">{formatErrorMessage(state.error)}</p>
          )}

          {stored && (
            <form.Subscribe selector={(s) => hasUnsavedEdits(s.values)}>
              {(isDirty) => (
                <div className="space-y-4 rounded-lg border bg-muted/40 p-4">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-sm font-medium">{t("preferences.ssh.test.title")}</span>
                    <Button type="button" variant="outline" size="sm" pending={state.kind === "testing"} disabled={isDirty} onClick={() => test()}>
                      {state.kind === "testing" ? t("preferences.ssh.buttons.testing") : t("preferences.ssh.buttons.test")}
                    </Button>
                  </div>
                  {isDirty ? (
                    <p className="text-sm text-muted-foreground">{t("preferences.ssh.test.saveFirst")}</p>
                  ) : result ? (
                    <SSHTestResult
                      result={result}
                      instance={instance}
                      pinning={state.kind === "pinning"}
                      onConfirm={() => pin(false)}
                      onReplace={() => setReplaceOpen(true)}
                    />
                  ) : (
                    <>
                      <p className="text-sm text-muted-foreground">
                        {instance.sshHostKeyPinned ? t("preferences.ssh.test.pinnedAtRest") : t("preferences.ssh.test.unpinnedAtRest")}
                      </p>
                      {instance.sshHostKeyPinned && <RemoteAccessIndicator instance={instance} variant="inline" />}
                    </>
                  )}
                </div>
              )}
            </form.Subscribe>
          )}
        </fieldset>
      </PreferencesFormShell>

      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title={t("preferences.ssh.removeDialog.title")}
        description={t("preferences.ssh.removeDialog.description")}
        confirmLabel={t("preferences.ssh.removeDialog.confirm")}
        onConfirm={handleClear}
      />

      <AlertDialog open={replaceOpen} onOpenChange={setReplaceOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("preferences.ssh.replaceDialog.title")}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3">
                <p>{t("preferences.ssh.replaceDialog.description")}</p>
                {result && <Fingerprints result={result} />}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("preferences.ssh.replaceDialog.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => pin(true)}
              variant="destructive"
            >
              {t("preferences.ssh.replaceDialog.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
