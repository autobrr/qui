/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TablePlaceholder } from "@/components/kit/Placeholder"
import { TableCell, TableRow } from "@/components/ui/table"

export function LoadingRows({ columns }: { columns: number }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={columns} className="p-0">
        <TablePlaceholder rows={4} columns={Math.min(columns, 4)} />
      </TableCell>
    </TableRow>
  )
}
