/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { groupScope, type InstanceScope } from "./instance-conditions";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { ConditionOperator, RuleCondition } from "@/types";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Plus, X } from "lucide-react";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { DisabledField, DisabledStateValue, FieldHint } from "./constants";
import { DropZone } from "./DropZone";
import { LeafCondition } from "./LeafCondition";
import type { GroupOption } from "./QueryBuilder";

interface ConditionGroupProps {
  id: string;
  condition: RuleCondition;
  onChange: (condition: RuleCondition) => void;
  onRemove?: () => void;
  depth?: number;
  isRoot?: boolean;
  instanceScope?: InstanceScope;
  categoryOptions?: Array<{ label: string; value: string }>;
  categoriesLoading?: boolean;
  disabledFields?: DisabledField[];
  disabledStateValues?: DisabledStateValue[];
  fieldHints?: FieldHint[];
  groupOptions?: GroupOption[];
}

const MAX_DEPTH = 5;
const DROP_ZONE_PREFIX = "drop-zone";

export function buildDropZoneID(groupID: string, index: number): string {
  return `${DROP_ZONE_PREFIX}:${groupID}:${index}`;
}

export function parseDropZoneID(value: string): { groupID: string; index: number } | null {
  const match = value.match(/^drop-zone:(.+):(\d+)$/);
  if (!match) return null;
  const index = Number(match[2]);
  if (!Number.isInteger(index) || index < 0) return null;
  return { groupID: match[1], index };
}

export function ConditionGroup({
  id,
  condition,
  onChange,
  onRemove,
  depth = 0,
  isRoot = false,
  instanceScope,
  categoryOptions,
  categoriesLoading,
  disabledFields,
  disabledStateValues,
  fieldHints,
  groupOptions,
}: ConditionGroupProps) {
  const { t } = useTranslation("automations");
  const isGroup = condition.operator === "AND" || condition.operator === "OR";
  const children = condition.conditions ?? [];
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    isDragging,
  } = useSortable({ id, disabled: isRoot });

  const style = {
    transform: CSS.Translate.toString(transform),
  };

  const toggleOperator = useCallback(() => {
    onChange({
      ...condition,
      operator: (condition.operator === "AND" ? "OR" : "AND") as ConditionOperator,
    });
  }, [condition, onChange]);

  const addCondition = useCallback(() => {
    const newCondition: RuleCondition = {
      clientId: `c_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`,
      field: "NAME",
      operator: "CONTAINS",
      value: "",
    };
    onChange({
      ...condition,
      conditions: [...children, newCondition],
    });
  }, [condition, children, onChange]);

  const addGroup = useCallback(() => {
    if (depth >= MAX_DEPTH) return;

    const newGroup: RuleCondition = {
      clientId: `c_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`,
      operator: "AND",
      conditions: [
        {
          clientId: `c_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`,
          field: "NAME",
          operator: "CONTAINS",
          value: "",
        },
      ],
    };
    onChange({
      ...condition,
      conditions: [...children, newGroup],
    });
  }, [condition, children, depth, onChange]);

  const updateChild = useCallback(
    (index: number, updated: RuleCondition) => {
      const newChildren = [...children];
      newChildren[index] = updated;
      onChange({
        ...condition,
        conditions: newChildren,
      });
    },
    [condition, children, onChange]
  );

  const removeChild = useCallback(
    (index: number) => {
      const newChildren = children.filter((_, i) => i !== index);
      if (newChildren.length === 0) {
        if (onRemove) {
          onRemove();
        } else {
          onChange({ ...condition, conditions: newChildren });
        }
      } else {
        onChange({
          ...condition,
          conditions: newChildren,
        });
      }
    },
    [condition, children, isRoot, onChange, onRemove]
  );

  if (!isGroup) {
    return (
      <LeafCondition
        id={id}
        condition={condition}
        onChange={onChange}
        onRemove={onRemove ?? (() => {})}
        instanceScope={instanceScope}
        categoryOptions={categoryOptions}
        categoriesLoading={categoriesLoading}
        disabledFields={disabledFields}
        disabledStateValues={disabledStateValues}
        fieldHints={fieldHints}
        groupOptions={groupOptions}
      />
    );
  }

  const childScope = instanceScope && groupScope(instanceScope, condition);
  const childIds = children.map((child, index) => child.clientId ?? `${id}-${index}`);
  const nestedColorClasses = depth % 2 === 1? "border-chart-2/40 bg-chart-2/10": "border-chart-4/45 bg-chart-4/10";

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "rounded-lg border p-2 sm:p-3 transition-colors",
        isDragging && "opacity-60",
        depth === 0 && "border-border bg-card",
        depth > 0 && nestedColorClasses,
        depth > 1 && "border-dashed"
      )}
    >
      <div className={cn("mb-2 flex items-center gap-2", (instanceScope || condition.negate) && "flex-wrap")}>
        {!isRoot && (
          <button
            type="button"
            className="cursor-grab touch-none text-muted-foreground hover:text-foreground"
            {...attributes}
            {...listeners}
            aria-label={t("queryBuilder.dragGroup")}
          >
            <GripVertical className="size-4" />
          </button>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={cn(
                "h-7 border px-3 font-mono text-xs font-semibold",
                condition.operator === "AND"? "border-chart-3/50 bg-chart-3/10": "border-chart-5/50 bg-chart-5/10"
              )}
              onClick={toggleOperator}
            >
              {condition.operator}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {condition.operator === "AND" ? t("queryBuilder.switchToOr") : t("queryBuilder.switchToAnd")}
          </TooltipContent>
        </Tooltip>
        <span className={cn("text-xs text-muted-foreground", (instanceScope || condition.negate) && "min-w-0 max-sm:flex-1 wrap-anywhere")}>
          {condition.negate ? t("queryBuilder.conditionNegated") : condition.operator === "AND" ? t("queryBuilder.allConditionsMustMatch") : t("queryBuilder.anyConditionMustMatch")}
        </span>

        {(instanceScope || condition.negate) && (
          <label className="flex items-center gap-1.5 text-xs">
            <Checkbox
              className="border-muted-foreground"
              checked={!!condition.negate}
              onCheckedChange={negate => onChange({ ...condition, negate: negate === true })}
            />
            {t("queryBuilder.not")}
          </label>
        )}

        {!isRoot && onRemove && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
            onClick={onRemove}
            aria-label={t("queryBuilder.removeGroup")}
          >
            <X className="size-4" />
          </Button>
        )}
      </div>

      <SortableContext items={childIds} strategy={verticalListSortingStrategy}>
        <div className="space-y-1.5">
          {children.map((child, index) => {
            const childId = childIds[index];
            const isChildGroup = child.operator === "AND" || child.operator === "OR";

            return (
              <div key={`${childId}-slot`} className="space-y-1.5">
                <DropZone id={buildDropZoneID(id, index)} />
                {isChildGroup ? (
                  <ConditionGroup
                    id={childId}
                    condition={child}
                    onChange={(updated) => updateChild(index, updated)}
                    onRemove={() => removeChild(index)}
                    depth={depth + 1}
                    instanceScope={childScope}
                    categoryOptions={categoryOptions}
                    categoriesLoading={categoriesLoading}
                    disabledFields={disabledFields}
                    disabledStateValues={disabledStateValues}
                    fieldHints={fieldHints}
                    groupOptions={groupOptions}
                  />
                ) : (
                  <LeafCondition
                    id={childId}
                    condition={child}
                    onChange={(updated) => updateChild(index, updated)}
                    onRemove={() => removeChild(index)}
                    isOnly={children.length === 1 && isRoot && !onRemove}
                    instanceScope={childScope}
                    categoryOptions={categoryOptions}
                    categoriesLoading={categoriesLoading}
                    disabledFields={disabledFields}
                    disabledStateValues={disabledStateValues}
                    fieldHints={fieldHints}
                    groupOptions={groupOptions}
                  />
                )}
              </div>
            );
          })}
          <DropZone id={buildDropZoneID(id, children.length)} />
        </div>
      </SortableContext>

      <div className="mt-2 flex gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 text-xs"
          onClick={addCondition}
        >
          <Plus className="mr-1 size-3" />
          {t("queryBuilder.condition")}
        </Button>
        {depth < MAX_DEPTH && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={addGroup}
          >
            <Plus className="mr-1 size-3" />
            {t("queryBuilder.group")}
          </Button>
        )}
      </div>
    </div>
  );
}
