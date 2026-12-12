/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from "@/components/ui/context-menu"
import {
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useIncognito } from "@/lib/incognito"
import { cn } from "@/lib/utils"
import type { Category } from "@/types"
import { useVirtualizer } from "@tanstack/react-virtual"
import { Folder, Search, X } from "lucide-react"
import { memo, useDeferredValue, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { UserDataEntry } from "./UserDataEntry"
import { type CategoryChoice, listCategoryChoices } from "./category-choices"

interface CategorySubmenuProps {
  type: "context" | "dropdown"
  hashCount: number
  availableCategories: Record<string, Category>
  onSetCategory: (category: string) => void
  isPending?: boolean
  currentCategory?: string
  useSubcategories?: boolean
}

const VIRTUALIZATION_THRESHOLD = 250

export const CategorySubmenu = memo(function CategorySubmenu({
  type,
  hashCount,
  availableCategories,
  onSetCategory,
  isPending = false,
  currentCategory,
  useSubcategories = false,
}: CategorySubmenuProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()

  const [searchQuery, setSearchQuery] = useState("")
  const deferredSearchQuery = useDeferredValue(searchQuery)
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(null)

  const SubTrigger = type === "context" ? ContextMenuSubTrigger : DropdownMenuSubTrigger
  const Sub = type === "context" ? ContextMenuSub : DropdownMenuSub
  const SubContent = type === "context" ? ContextMenuSubContent : DropdownMenuSubContent
  const Separator = type === "context" ? ContextMenuSeparator : DropdownMenuSeparator

  const hasCategories = Object.keys(availableCategories).length > 0
  const categoryCount = Object.keys(availableCategories).length

  const filteredCategories = useMemo(
    () => listCategoryChoices(availableCategories, useSubcategories, deferredSearchQuery, incognito),
    [availableCategories, useSubcategories, deferredSearchQuery, incognito]
  )

  const hasFilteredCategories = filteredCategories.length > 0
  const shouldUseVirtualization = categoryCount > VIRTUALIZATION_THRESHOLD

  const virtualizer = useVirtualizer({
    count: shouldUseVirtualization ? filteredCategories.length : 0,
    getScrollElement: () => scrollContainer,
    estimateSize: () => 36,
    overscan: 5,
  })

  const renderCategoryItem = (category: CategoryChoice) => (
    <UserDataEntry
      key={category.name}
      type={type}
      kind="category"
      value={category.name}
      onPick={onSetCategory}
      disabled={isPending}
      className={cn(
        "flex items-center gap-2",
        currentCategory === category.name ? "bg-accent" : ""
      )}
    >
      <Folder className="mr-2 h-4 w-4" />
      <TruncatedText
        className="flex-1"
        openOnTap={false}
        tooltipContent={category.fullName !== category.displayName ? category.fullName : undefined}
        style={category.level > 0 ? { paddingLeft: category.level * 12 } : undefined}
      >
        {category.displayName}
      </TruncatedText>
      {hashCount > 1 && (
        <span className="text-xs text-muted-foreground">
          ({hashCount})
        </span>
      )}
    </UserDataEntry>
  )

  return (
    <Sub>
      <SubTrigger disabled={isPending}>
        <Folder className="mr-4 h-4 w-4" />
        {t("categorySubmenu.setCategory")}
      </SubTrigger>
      <SubContent className="p-0 min-w-[240px]">
        <UserDataEntry
          type={type}
          kind="category"
          value=""
          onPick={onSetCategory}
          disabled={isPending}
        >
          <X className="mr-2 h-4 w-4" />
          <span className="text-muted-foreground italic">
            {hashCount > 1 ? t("categorySubmenu.noCategoryBatch", { count: hashCount }) : t("categorySubmenu.noCategory")}
          </span>
        </UserDataEntry>

        {hasCategories && (
          <>
            <Separator />

            {categoryCount > 10 && (
              <>
                <div className="p-2" onClick={(e) => e.stopPropagation()}>
                  <div className="relative">
                    <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder={t("categorySubmenu.searchCategories")}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => e.stopPropagation()}
                      className="h-8 pl-8"
                      autoFocus={false}
                    />
                  </div>
                </div>
                <Separator />
              </>
            )}
          </>
        )}

        {hasCategories && (
          <div
            ref={setScrollContainer}
            className="max-h-[300px] overflow-y-auto"
          >
            {hasFilteredCategories ? (
              shouldUseVirtualization ? (
                <div
                  style={{
                    height: `${virtualizer.getTotalSize()}px`,
                    width: "100%",
                    position: "relative",
                  }}
                >
                  {virtualizer.getVirtualItems().map((virtualRow) => {
                    const category = filteredCategories[virtualRow.index]
                    return (
                      <div
                        key={virtualRow.key}
                        data-index={virtualRow.index}
                        ref={virtualizer.measureElement}
                        style={{
                          position: "absolute",
                          top: 0,
                          left: 0,
                          width: "100%",
                          transform: `translateY(${virtualRow.start}px)`,
                        }}
                      >
                        {renderCategoryItem(category)}
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="py-1">
                  {filteredCategories.map((category) => renderCategoryItem(category))}
                </div>
              )
            ) : (
              <div className="px-2 py-6 text-center text-sm text-muted-foreground">
                {t("categorySubmenu.noCategoriesFound")}
              </div>
            )}
          </div>
        )}
      </SubContent>
    </Sub>
  )
})

CategorySubmenu.displayName = "CategorySubmenu"
