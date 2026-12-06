/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { EmptyTilePlaceholder, FormPlaceholder } from "@/components/kit/Placeholder"

export function SharesPlaceholder() {
  return <EmptyTilePlaceholder chunks={4} />
}

export function ShareSettingsPlaceholder() {
  return <FormPlaceholder fields={10} />
}
