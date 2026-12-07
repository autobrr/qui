/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { useIncognito } from "@/lib/incognito"
import { type TransferSummary } from "@/lib/transfers-api"
import { Fragment } from "react"
import { useTranslation } from "react-i18next"
import { useInstanceName } from "./use-instance-name"

export function MemberList({ summary, hash, targetInstanceId }: { summary: TransferSummary; hash: string; targetInstanceId: number }) {
  const { t } = useTranslation("transfers")
  const instanceName = useInstanceName()
  const incognito = useIncognito()
  return (
    <ul className="space-y-1.5 text-sm">
      {summary.members.map(member => (
        <li key={member.hash} className="text-xs leading-5">
          <div className="flex items-start gap-2">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{incognito.torrentName(member)}</span>
            {member.targetInstanceId !== targetInstanceId ? (
              <Badge variant="outline" className="shrink-0 font-normal">{t("summary.crossSeedInstance", { instance: instanceName(member.targetInstanceId) })}</Badge>
            ) : member.hash !== hash && (
              <Badge variant="secondary" className="shrink-0 font-normal">{t("summary.crossSeed")}</Badge>
            )}
          </div>
          {member.targetInstanceId === targetInstanceId && member.savePath === member.sourceSavePath ? (
            <MemberPath label={t("summary.pathOnBoth")} path={incognito.savePath(member.savePath)} />
          ) : (
            <>
              <MemberPath label={t("summary.pathOnSource")} path={incognito.savePath(member.sourceSavePath)} />
              {member.targetInstanceId === targetInstanceId && <MemberPath label={t("summary.pathOnTarget")} path={incognito.savePath(member.savePath)} />}
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

function MemberPath({ label, path }: { label: string; path: string }) {
  return (
    <p className="text-muted-foreground [overflow-wrap:anywhere]">
      {label} {path.split(/(?<=[/\\])/).map((folder, index) => <Fragment key={index}>{folder}<wbr /></Fragment>)}
    </p>
  )
}
