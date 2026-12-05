/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from "@/components/ui/context-menu"
import { api } from "@/lib/api"
import { formatCount } from "@/lib/utils"
import type { ExternalProgram } from "@/types"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Terminal } from "lucide-react"
import { useCallback } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

interface ExternalProgramsSubmenuProps {
  instanceId: number
  hashes: string[]
}

type ExecResp = Awaited<ReturnType<typeof api.executeExternalProgram>>
type ExecVars = { program: ExternalProgram; instanceId: number; hashes: string[] }

export function ExternalProgramsSubmenu({ instanceId, hashes }: ExternalProgramsSubmenuProps) {
  const { t } = useTranslation("torrents")
  const { data: programs, isLoading } = useQuery({
    queryKey: ["externalPrograms", "enabled"],
    queryFn: () => api.listExternalPrograms(),
    select: (data) => data.filter(p => p.enabled),
    staleTime: 60 * 1000,
  })

  const executeMutation = useMutation<ExecResp, Error, ExecVars, string | number>({
    mutationFn: async ({ program, instanceId, hashes }) =>
      api.executeExternalProgram({
        program_id: program.id,
        instance_id: instanceId,
        hashes,
      }),
    onMutate: ({ program, hashes }) => toast.loading(t("contextMenu.toast.externalProgramRunning", { name: program.name, count: hashes.length })),
    onSuccess: (response, _variables, toastId) => {
      const successCount = response.results.filter(r => r.success).length
      const failureCount = response.results.length - successCount

      if (failureCount === 0) {
        toast.success(t("contextMenu.toast.externalProgramSuccess", { count: successCount, total: formatCount(successCount) }), { id: toastId })
      } else if (successCount === 0) {
        toast.error(t("contextMenu.toast.externalProgramAllFailed", { count: failureCount, total: formatCount(failureCount) }), { id: toastId })
      } else {
        toast.warning(t("contextMenu.toast.externalProgramPartial", { count: successCount, success: formatCount(successCount), failure: formatCount(failureCount) }), { id: toastId })
      }

      if (import.meta.env.DEV) {
        response.results.forEach(r => {
          if (!r.success && r.error) console.error(`External program failed for ${r.hash}:`, r.error)
        })
      }
    },
    onError: (error, _variables, toastId) => {
      const message = error instanceof Error ? error.message : String(error)
      toast.error(t("contextMenu.toast.externalProgramError", { message }), { id: toastId })
    },
  })

  const handleExecute = useCallback((program: ExternalProgram) => {
    executeMutation.mutate({ program, instanceId, hashes })
  }, [executeMutation, instanceId, hashes])

  if (isLoading) {
    return (
      <ContextMenuItem disabled>
        {t("contextMenu.loadingPrograms")}
      </ContextMenuItem>
    )
  }

  if (!programs || programs.length === 0) {
    return null
  }

  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <Terminal className="mr-4 h-4 w-4" />
        {t("contextMenu.externalPrograms")}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent>
        {programs.map(program => (
          <ContextMenuItem
            key={program.id}
            onClick={() => handleExecute(program)}
            disabled={executeMutation.isPending && executeMutation.variables?.program.id === program.id}
          >
            {program.name}
          </ContextMenuItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}
