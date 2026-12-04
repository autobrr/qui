/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useForm } from "@tanstack/react-form"
import { ChevronDown } from "lucide-react"
import { useRef, useState, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { useTranslation } from "react-i18next"

import { PublicPeerAddressField } from "@/components/instances/PublicPeerAddressField"
import { Field } from "@/components/kit/Field"
import { SwitchRow } from "@/components/kit/SwitchRow"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useIncognitoMode } from "@/lib/incognito"
import { instanceUrlSchema } from "@/lib/instance-validation"
import type { Instance, InstanceFormData } from "@/types"

import {
  hasAdvancedConnection,
  instanceAuthTypeOf,
  instanceFormDefaults,
  instanceSubmitData,
  isInstanceAuthType,
  REDACTED,
  type InstanceAuthType
} from "./instance-form-data"

const TEXT_FIELDS = ["name", "host", "username", "password", "apiKey", "basicUsername", "basicPassword"] as const
type TextField = typeof TEXT_FIELDS[number]

const ADVANCED_FIELDS = new Set<TextField>(["basicUsername", "basicPassword"])

interface InstanceConnectionFormProps {
  instance?: Instance
  onSave: (data: InstanceFormData) => void
  children: (form: { fields: ReactNode; submit: () => void }) => ReactNode
}

export function InstanceConnectionForm({ instance, onSave, children }: InstanceConnectionFormProps) {
  const { t } = useTranslation("instances")
  const [incognito] = useIncognitoMode()
  const [basicAuth, setBasicAuth] = useState(!!instance?.basicUsername)
  const [authType, setAuthType] = useState<InstanceAuthType>(() => instanceAuthTypeOf(instance))
  const [advancedOpen, setAdvancedOpen] = useState(() => hasAdvancedConnection(instance))
  const inputs = useRef<Partial<Record<TextField, HTMLInputElement | null>>>({})
  const hidden = !!instance && incognito
  const basicPasswordError = (value: string | undefined) =>
    basicAuth && value === "" ? t("form.validation.basicAuthPasswordRequired") : undefined

  const form = useForm({
    defaultValues: instanceFormDefaults(instance),
    validators: {
      onSubmit: ({ value }) => {
        const error = basicPasswordError(value.basicPassword)
        return error ? { fields: { basicPassword: error } } : undefined
      },
    },
    onSubmit: ({ value }) => onSave(instanceSubmitData(value, authType, basicAuth)),
    onSubmitInvalid: ({ formApi }) => {
      const invalid = TEXT_FIELDS.find((name) => formApi.getFieldMeta(name)?.errors.length)
      if (!invalid) return
      if (ADVANCED_FIELDS.has(invalid)) flushSync(() => setAdvancedOpen(true))
      inputs.current[invalid]?.focus()
    },
  })

  const inputRef = (name: TextField) => (input: HTMLInputElement | null) => {
    inputs.current[name] = input
  }
  const shownError = (meta: { isTouched: boolean; errors: unknown[] }) =>
    meta.isTouched && meta.errors[0] ? String(meta.errors[0]) : undefined

  const fields = (
    <>
      <form.Field
        name="name"
        validators={{ onChange: ({ value }) => !value ? t("form.validation.nameRequired") : undefined }}
      >
        {(field) => (
          <Field label={t("form.labels.instanceName")} error={shownError(field.state.meta)}>
            <Input
              ref={inputRef("name")}
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
              placeholder={t("form.placeholders.instanceName")}
              autoComplete="off"
            />
          </Field>
        )}
      </form.Field>

      <form.Field
        name="host"
        validators={{
          onChange: ({ value }) => {
            const result = instanceUrlSchema.safeParse(value)
            return result.success ? undefined : result.error.issues[0]?.message
          },
        }}
      >
        {(field) => (
          <Field label={t("form.labels.url")} error={shownError(field.state.meta)}>
            <Input
              ref={inputRef("host")}
              value={field.state.value}
              onBlur={() => {
                field.handleBlur()
                const parsed = instanceUrlSchema.safeParse(field.state.value)
                if (parsed.success && parsed.data !== field.state.value) {
                  field.handleChange(parsed.data)
                }
              }}
              onChange={(e) => field.handleChange(e.target.value)}
              placeholder={t("form.placeholders.url")}
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className={hidden ? "font-mono text-13 select-none blur-sm" : "font-mono text-13"}
            />
          </Field>
        )}
      </form.Field>

      <Field label={t("form.labels.authType")} help={t("form.labels.authTypeDescription")}>
        {(control) => (
          <Select value={authType} onValueChange={(value) => isInstanceAuthType(value) && setAuthType(value)}>
            <SelectTrigger {...control} className="w-full max-sm:data-[size=default]:h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("form.authType.none")}</SelectItem>
              <SelectItem value="usernamePassword">{t("form.authType.usernamePassword")}</SelectItem>
              <SelectItem value="apiKey">{t("form.authType.apiKey")}</SelectItem>
            </SelectContent>
          </Select>
        )}
      </Field>

      {authType === "usernamePassword" && (
        <div className="grid gap-5 sm:grid-cols-2">
          <form.Field
            name="username"
            validators={{ onChange: ({ value }) => !value?.trim() ? t("form.validation.usernameRequired") : undefined }}
          >
            {(field) => (
              <Field label={t("form.labels.username")} error={shownError(field.state.meta)}>
                <Input
                  ref={inputRef("username")}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder={t("form.placeholders.username")}
                  autoComplete="off"
                  autoCapitalize="off"
                  className={hidden ? "select-none blur-sm" : undefined}
                />
              </Field>
            )}
          </form.Field>

          <form.Field
            name="password"
            validators={{ onChange: ({ value }) => !value?.trim() && !instance?.username ? t("form.validation.passwordRequired") : undefined }}
          >
            {(field) => (
              <Field label={t("form.labels.password")} error={shownError(field.state.meta)}>
                <Input
                  ref={inputRef("password")}
                  type="password"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder={instance?.username ? t("form.placeholders.passwordExisting") : t("form.placeholders.passwordNew")}
                  autoComplete="off"
                />
              </Field>
            )}
          </form.Field>
        </div>
      )}

      {authType === "apiKey" && (
        <form.Field
          name="apiKey"
          validators={{
            onChange: ({ value }) => {
              const keepsSavedKey = instance?.hasApiKey && value === REDACTED
              return !keepsSavedKey && !value?.trim() ? t("form.validation.apiKeyRequired") : undefined
            },
          }}
        >
          {(field) => (
            <Field label={t("form.authType.apiKey")} error={shownError(field.state.meta)}>
              <Input
                ref={inputRef("apiKey")}
                type="password"
                value={field.state.value}
                onBlur={() => {
                  field.handleBlur()
                  if (instance?.hasApiKey && field.state.value === "") {
                    field.handleChange(REDACTED)
                  }
                }}
                onFocus={() => {
                  if (field.state.value === REDACTED) {
                    field.handleChange("")
                  }
                }}
                onChange={(e) => field.handleChange(e.target.value)}
                placeholder={instance?.hasApiKey ? t("form.placeholders.apiKeyExisting") : t("form.placeholders.apiKeyNew")}
                autoComplete="off"
              />
            </Field>
          )}
        </form.Field>
      )}

      <div className="space-y-5 border-t pt-5">
        <form.Field name="hasLocalFilesystemAccess">
          {(field) => (
            <SwitchRow
              label={t("form.labels.localFilesystemAccess")}
              help={t("form.labels.localFilesystemDescription")}
              description={instance ? undefined : t("form.sshAfterSave")}
              checked={field.state.value}
              onCheckedChange={field.handleChange}
            />
          )}
        </form.Field>

        <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
          <CollapsibleTrigger className="group inline-flex min-h-8 items-center gap-1 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-sm:min-h-10">
            {t("form.advancedConnection")}
            <ChevronDown aria-hidden="true" className="size-4 transition-transform group-data-[state=open]:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-5 pt-4">
            <SwitchRow
              label={t("form.labels.httpBasicAuth")}
              help={t("form.labels.httpBasicAuthDescription")}
              checked={basicAuth}
              onCheckedChange={setBasicAuth}
            />

            {basicAuth && (
              <div className="grid gap-5 sm:grid-cols-2">
                <form.Field name="basicUsername">
                  {(field) => (
                    <Field label={t("form.labels.basicAuthUsername")}>
                      <Input
                        ref={inputRef("basicUsername")}
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(e) => field.handleChange(e.target.value)}
                        placeholder={t("form.placeholders.basicAuthUsername")}
                        autoComplete="off"
                        autoCapitalize="off"
                        className={hidden ? "select-none blur-sm" : undefined}
                      />
                    </Field>
                  )}
                </form.Field>

                <form.Field
                  name="basicPassword"
                  validators={{ onChange: ({ value }) => basicPasswordError(value) }}
                >
                  {(field) => (
                    <Field label={t("form.labels.basicAuthPassword")} error={field.state.meta.errors[0] ? String(field.state.meta.errors[0]) : undefined}>
                      <Input
                        ref={inputRef("basicPassword")}
                        type="password"
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onFocus={() => {
                          if (field.state.value === REDACTED) {
                            field.handleChange("")
                          }
                        }}
                        onChange={(e) => field.handleChange(e.target.value)}
                        placeholder={t("form.placeholders.basicAuthPassword")}
                        autoComplete="off"
                      />
                    </Field>
                  )}
                </form.Field>
              </div>
            )}

            <form.Field name="tlsSkipVerify">
              {(field) => (
                <SwitchRow
                  label={t("form.labels.skipTlsVerification")}
                  help={t("form.labels.skipTlsDescription")}
                  checked={field.state.value}
                  onCheckedChange={field.handleChange}
                />
              )}
            </form.Field>

            {instance && (
              <form.Field name="publicPeerAddress">
                {(field) => (
                  <PublicPeerAddressField
                    value={field.state.value ?? ""}
                    resolvedValue={instance.resolvedPublicPeerAddress}
                    hidden={hidden}
                    onChange={field.handleChange}
                  />
                )}
              </form.Field>
            )}
          </CollapsibleContent>
        </Collapsible>
      </div>
    </>
  )

  return children({ fields, submit: () => void form.handleSubmit() })
}
