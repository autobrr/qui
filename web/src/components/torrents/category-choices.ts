/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { IncognitoView } from "@/lib/incognito"
import type { Category } from "@/types"
import { buildCategoryTree, type CategoryNode } from "./CategoryTree"

export interface CategoryChoice {
  name: string
  displayName: string
  fullName: string
  level: number
}

export function listCategoryChoices(
  categories: Record<string, Category>,
  useSubcategories: boolean,
  search: string,
  incognito: IncognitoView
): CategoryChoice[] {
  const query = search.trim().toLowerCase()
  const matches = (name: string) => query === "" || name.toLowerCase().includes(query) || incognito.category(name).toLowerCase().includes(query)

  if (!useSubcategories) {
    return Object.keys(categories).sort().filter(matches).map((name) => {
      const shown = incognito.category(name)
      return { name, displayName: shown, fullName: shown, level: 0 }
    })
  }

  const included = new Map<CategoryNode, boolean>()
  const include = (node: CategoryNode): boolean => {
    let hit = included.get(node)
    if (hit === undefined) {
      hit = matches(node.name) || node.children.some(include)
      included.set(node, hit)
    }
    return hit
  }

  const choices: CategoryChoice[] = []
  const visit = (nodes: CategoryNode[]) => {
    for (const node of nodes) {
      if (!include(node)) continue
      const fullName = incognito.category(node.name)
      choices.push({ name: node.name, displayName: incognito.on ? fullName : node.displayName, fullName, level: node.level })
      visit(node.children)
    }
  }
  visit(buildCategoryTree(categories, {}))
  return choices
}
