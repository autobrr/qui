/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { InstanceSuggestionInput, InstanceValues } from "./InstanceValues";
import { suggestionKind, type InstanceScope } from "./instance-conditions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { ConditionField, ConditionOperator, RuleCondition } from "@/types";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Info, ToggleLeft, ToggleRight, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import i18n from "@/i18n";
import { BYTES_PER_UNIT, unitLabel } from "@/lib/unit-format";
import {
  CATEGORY_UNCATEGORIZED_VALUE,
  WRAPPING_BETWEEN_FIELDS,
  getFieldType,
  getOperatorsForField,
  getTranslatedOperatorsForField,
  getTranslatedTorrentStates,
  getTranslatedHardlinkScopes,
  getTranslatedContentTypes,
  getTranslatedSeasonPackStatuses,
  getTranslatedTrackerStatuses,
  type DisabledField,
  type FieldHint,
  type DisabledStateValue
} from "./constants";
import { DisabledOption } from "./DisabledOption";
import { FieldCombobox } from "./FieldCombobox";
import type { GroupOption } from "./QueryBuilder";

function getDurationInputUnits() {
  return [
    { value: 60, label: i18n.t("queryBuilder.durationUnits.minutes", { ns: "automations" }) },
    { value: 3600, label: i18n.t("queryBuilder.durationUnits.hours", { ns: "automations" }) },
    { value: 86400, label: i18n.t("queryBuilder.durationUnits.days", { ns: "automations" }) },
  ];
}

function detectDurationUnit(secs: number): number {
  if (secs >= 86400 && secs % 86400 === 0) return 86400;
  if (secs >= 3600 && secs % 3600 === 0) return 3600;
  return 60;
}

const SPEED_INPUT_LADDER = ["B", "KiB", "MiB"] as const;
const BYTES_INPUT_LADDER = ["MiB", "GiB", "TiB"] as const;

const getSpeedInputUnits = () =>
  SPEED_INPUT_LADDER.map((unit) => ({ value: BYTES_PER_UNIT[unit], label: unitLabel(unit, true) }));

const getBytesInputUnits = () =>
  BYTES_INPUT_LADDER.map((unit) => ({ value: BYTES_PER_UNIT[unit], label: unitLabel(unit) }));

const MiB = 1024 * 1024;
const GiB = 1024 * 1024 * 1024;
const TiB = 1024 * 1024 * 1024 * 1024;
const KiB = 1024;

const DECIMALS_BY_BYTES_UNIT: Record<number, number> = {
  [MiB]: 0,
  [GiB]: 1,
  [TiB]: 2,
};

const DECIMALS_BY_SPEED_UNIT: Record<number, number> = {
  1: 0,
  [KiB]: 0,
  [MiB]: 1,
};

const DEFAULT_GROUP_ID = "cross_seed_content_save_path";

function isGroupingConditionField(field: RuleCondition["field"]): boolean {
  return field === "GROUP_SIZE" || field === "IS_GROUPED";
}

function formatNumericInput(value: number, decimals: number): string {
  return String(Number(value.toFixed(decimals)));
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function detectBytesUnit(bytes: number): number {
  const tib = 1024 * 1024 * 1024 * 1024;
  const gib = 1024 * 1024 * 1024;
  const mib = 1024 * 1024;
  if (bytes >= tib) return tib;
  if (bytes >= gib) return gib;
  return mib;
}

interface LeafConditionProps {
  id: string;
  condition: RuleCondition;
  onChange: (condition: RuleCondition) => void;
  onRemove: () => void;
  isOnly?: boolean;
  instanceScope?: InstanceScope;
  categoryOptions?: Array<{ label: string; value: string }>;
  categoriesLoading?: boolean;
  disabledFields?: DisabledField[];
  disabledStateValues?: DisabledStateValue[];
  fieldHints?: FieldHint[];
  groupOptions?: GroupOption[];
}

export function LeafCondition({
  id,
  condition,
  onChange,
  onRemove,
  isOnly,
  instanceScope,
  categoryOptions,
  categoriesLoading,
  disabledFields,
  disabledStateValues,
  fieldHints,
  groupOptions,
}: LeafConditionProps) {
  const { t } = useTranslation("automations");
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    isDragging,
  } = useSortable({ id });

  const style = {
    transform: CSS.Translate.toString(transform),
  };

  const fieldType = condition.field ? getFieldType(condition.field) : "string";
  const operators = condition.field ? getTranslatedOperatorsForField(condition.field, t) : [];
  const isGroupingField = isGroupingConditionField(condition.field);
  const availableGroupOptions = (groupOptions && groupOptions.length > 0)? groupOptions: [{ id: DEFAULT_GROUP_ID, label: t("queryBuilder.defaultGroupLabel") }];
  const groupIdValue = condition.groupId || DEFAULT_GROUP_ID;
  const fieldHint = fieldHints?.find(h => h.field === condition.field);

  const [durationUnit, setDurationUnit] = useState<number>(() =>
    detectDurationUnit(parseFloat(condition.value ?? "0") || 0)
  );

  const [speedUnit, setSpeedUnit] = useState<number>(() => {
    const bytesPerSec = parseFloat(condition.value ?? "0") || 0;
    const mib = 1024 * 1024;
    const kib = 1024;
    if (bytesPerSec >= mib && bytesPerSec % mib === 0) return mib;
    if (bytesPerSec >= kib && bytesPerSec % kib === 0) return kib;
    if (bytesPerSec === 0) return mib;
    return 1;
  });

  const [betweenDurationUnit, setBetweenDurationUnit] = useState<number>(() =>
    detectDurationUnit(condition.minValue ?? condition.maxValue ?? 0)
  );

  const [bytesUnit, setBytesUnit] = useState<number>(() =>
    detectBytesUnit(parseFloat(condition.value ?? "0") || 0)
  );

  const [betweenBytesUnit, setBetweenBytesUnit] = useState<number>(() =>
    detectBytesUnit(condition.minValue ?? condition.maxValue ?? 0)
  );

  const handleFieldChange = (field: string) => {
    const newFieldType = getFieldType(field);
    const defaultOperator = getOperatorsForField(field)[0] ?? "EQUAL";

    let defaultValue = "";
    if (newFieldType === "boolean") {
      defaultValue = "true";
    } else if (newFieldType === "hardlinkScope") {
      defaultValue = "outside_qbittorrent";
    } else if (newFieldType === "seasonPackStatus") {
      defaultValue = "packed";
    }

    onChange({
      ...condition,
      field: field as RuleCondition["field"],
      instances: field === "INSTANCE" ? [] : undefined,
      regex: field === "INSTANCE" ? undefined : condition.regex,
      operator: defaultOperator,
      groupId: isGroupingConditionField(field as ConditionField) ? (condition.groupId || DEFAULT_GROUP_ID) : undefined,
      value: field === "INSTANCE" ? undefined : defaultValue,
      minValue: undefined,
      maxValue: undefined,
    });
  };

  const handleOperatorChange = (operator: string) => {
    onChange({
      ...condition,
      operator: operator as ConditionOperator,
      minValue: undefined,
      maxValue: undefined,
    });
  };

  const handleValueChange = (value: string) => {
    onChange({ ...condition, value });
  };

  const handleGroupIDChange = (groupId: string) => {
    onChange({ ...condition, groupId });
  };

  const kind = instanceScope && suggestionKind(condition);
  const isCategoryEqualityOperator =
    condition.field === "CATEGORY" &&
    (condition.operator === "EQUAL" || condition.operator === "NOT_EQUAL");

  const categorySelectOptions = (() => {
    if (!categoryOptions) return null;
    if (!isCategoryEqualityOperator) return categoryOptions;
    const filtered = categoryOptions.filter((opt) => opt.value !== CATEGORY_UNCATEGORIZED_VALUE);
    return [
      { label: t("queryBuilder.uncategorized"), value: CATEGORY_UNCATEGORIZED_VALUE },
      ...filtered,
    ];
  })();

  const handleCategoryValueChange = (value: string) => {
    const actualValue =
      condition.field === "CATEGORY" && value === CATEGORY_UNCATEGORIZED_VALUE ? "" : value;
    onChange({ ...condition, value: actualValue });
  };

  const isContentTypeEqualityOperator =
    condition.field === "CONTENT_TYPE" &&
    (condition.operator === "EQUAL" || condition.operator === "NOT_EQUAL") &&
    !condition.regex;

  const contentTypeOptions = isContentTypeEqualityOperator ? getTranslatedContentTypes(t) : [];
  const savedContentType = condition.value ?? "";
  const knownContentType = contentTypeOptions.find((option) => option.value === savedContentType.toLowerCase());
  const contentTypeValue = knownContentType?.value ?? savedContentType;
  const isCustomContentType = contentTypeValue !== "" && !knownContentType;

  const getCategoryDisplayValue = (): string => {
    if (condition.field === "CATEGORY" && !condition.value) {
      return CATEGORY_UNCATEGORIZED_VALUE;
    }
    return condition.value ?? "";
  };

  const handleMinValueChange = (value: string) => {
    onChange({ ...condition, minValue: value === "" ? undefined : parseFloat(value) || 0 });
  };

  const handleMaxValueChange = (value: string) => {
    onChange({ ...condition, maxValue: value === "" ? undefined : parseFloat(value) || 0 });
  };

  const toggleNegate = () => {
    onChange({ ...condition, negate: !condition.negate });
  };

  const toggleRegex = () => {
    onChange({ ...condition, regex: !condition.regex });
  };

  const getDurationDisplay = (): { value: string; unit: number } => {
    if (condition.value == null || condition.value === "") {
      return { value: "", unit: durationUnit };
    }
    const secs = parseFloat(condition.value) || 0;
    const display = secs / durationUnit;
    return { value: formatNumericInput(display, 2), unit: durationUnit };
  };

  const durationDisplay = fieldType === "duration" ? getDurationDisplay() : null;

  const handleDurationChange = (value: string, unit: number) => {
    setDurationUnit(unit);
    if (value === "") {
      onChange({ ...condition, value: "" });
    } else {
      const numValue = parseFloat(value) || 0;
      const seconds = Math.round(numValue * unit);
      onChange({ ...condition, value: String(seconds) });
    }
  };

  const getSpeedDisplay = (): { value: string; unit: number } => {
    if (condition.value == null || condition.value === "") {
      return { value: "", unit: speedUnit };
    }
    const bytesPerSec = parseFloat(condition.value) || 0;
    const display = bytesPerSec / speedUnit;
    const decimals = DECIMALS_BY_SPEED_UNIT[speedUnit] ?? 2;
    return { value: formatNumericInput(display, decimals), unit: speedUnit };
  };

  const speedDisplay = fieldType === "speed" ? getSpeedDisplay() : null;

  const handleSpeedChange = (value: string, unit: number) => {
    setSpeedUnit(unit);
    if (value === "") {
      onChange({ ...condition, value: "" });
    } else {
      const numValue = parseFloat(value) || 0;
      const bytesPerSec = Math.round(numValue * unit);
      onChange({ ...condition, value: String(bytesPerSec) });
    }
  };

  const getBetweenDurationDisplay = (): { minValue: string; maxValue: string; unit: number } => {
    return {
      minValue: condition.minValue === undefined ? "" : formatNumericInput(condition.minValue / betweenDurationUnit, 2),
      maxValue: condition.maxValue === undefined ? "" : formatNumericInput(condition.maxValue / betweenDurationUnit, 2),
      unit: betweenDurationUnit,
    };
  };

  const handleBetweenDurationChange = (minVal: string, maxVal: string, unit: number) => {
    setBetweenDurationUnit(unit);
    const minNum = minVal === "" ? undefined : Math.round((parseFloat(minVal) || 0) * unit);
    const maxNum = maxVal === "" ? undefined : Math.round((parseFloat(maxVal) || 0) * unit);
    onChange({ ...condition, minValue: minNum, maxValue: maxNum });
  };

  const betweenDurationDisplay = (fieldType === "duration" && condition.operator === "BETWEEN") ? getBetweenDurationDisplay() : null;

  const getBytesDisplay = (): { value: string; unit: number } => {
    if (condition.value == null || condition.value === "") {
      return { value: "", unit: bytesUnit };
    }
    const bytes = parseFloat(condition.value) || 0;
    const display = bytes / bytesUnit;
    const decimals = DECIMALS_BY_BYTES_UNIT[bytesUnit] ?? 2;
    return { value: formatNumericInput(display, decimals), unit: bytesUnit };
  };

  const bytesDisplay = fieldType === "bytes" ? getBytesDisplay() : null;

  const handleBytesChange = (value: string, unit: number) => {
    setBytesUnit(unit);
    if (value === "") {
      onChange({ ...condition, value: "" });
    } else {
      const numValue = parseFloat(value) || 0;
      const bytes = Math.round(numValue * unit);
      onChange({ ...condition, value: String(bytes) });
    }
  };

  const getBetweenBytesDisplay = (): { minValue: string; maxValue: string; unit: number } => {
    const decimals = DECIMALS_BY_BYTES_UNIT[betweenBytesUnit] ?? 2;
    return {
      minValue: condition.minValue === undefined ? "" : formatNumericInput(condition.minValue / betweenBytesUnit, decimals),
      maxValue: condition.maxValue === undefined ? "" : formatNumericInput(condition.maxValue / betweenBytesUnit, decimals),
      unit: betweenBytesUnit,
    };
  };

  const handleBetweenBytesChange = (minVal: string, maxVal: string, unit: number) => {
    setBetweenBytesUnit(unit);
    const minNum = minVal === "" ? undefined : Math.round((parseFloat(minVal) || 0) * unit);
    const maxNum = maxVal === "" ? undefined : Math.round((parseFloat(maxVal) || 0) * unit);
    onChange({ ...condition, minValue: minNum, maxValue: maxNum });
  };

  const betweenBytesDisplay = (fieldType === "bytes" && condition.operator === "BETWEEN") ? getBetweenBytesDisplay() : null;

  const getPercentageDisplay = (): string => {
    if (condition.value == null || condition.value === "") {
      return "";
    }
    const stored = parseFloat(condition.value);
    if (Number.isNaN(stored)) {
      return "";
    }

    const percent = stored > 1 ? stored : stored * 100;
    return formatNumericInput(clampNumber(percent, 0, 100), 2);
  };

  const handlePercentageChange = (displayValue: string) => {
    if (displayValue === "") {
      onChange({ ...condition, value: "" });
    } else {
      const percentRaw = parseFloat(displayValue);
      const percent = Number.isNaN(percentRaw) ? 0 : clampNumber(percentRaw, 0, 100);
      const stored = percent / 100;
      onChange({ ...condition, value: String(stored) });
    }
  };

  const getBetweenPercentageDisplay = (): { minValue: string; maxValue: string } => {
    return {
      minValue: condition.minValue === undefined ? "" : formatNumericInput(clampNumber((condition.minValue > 1 ? condition.minValue : condition.minValue * 100), 0, 100), 2),
      maxValue: condition.maxValue === undefined ? "" : formatNumericInput(clampNumber((condition.maxValue > 1 ? condition.maxValue : condition.maxValue * 100), 0, 100), 2),
    };
  };

  const handleBetweenPercentageChange = (minVal: string, maxVal: string) => {
    const minRaw = minVal === "" ? undefined : parseFloat(minVal);
    const maxRaw = maxVal === "" ? undefined : parseFloat(maxVal);
    const minNum = minRaw === undefined || Number.isNaN(minRaw) ? undefined : clampNumber(minRaw, 0, 100) / 100;
    const maxNum = maxRaw === undefined || Number.isNaN(maxRaw) ? undefined : clampNumber(maxRaw, 0, 100) / 100;
    onChange({ ...condition, minValue: minNum, maxValue: maxNum });
  };

  const betweenPercentageDisplay = (fieldType === "percentage" && condition.operator === "BETWEEN") ? getBetweenPercentageDisplay() : null;

  const wrapsBetween = condition.operator === "BETWEEN" &&
    condition.field !== undefined &&
    WRAPPING_BETWEEN_FIELDS.has(condition.field) &&
    condition.minValue !== undefined &&
    condition.maxValue !== undefined &&
    condition.minValue > condition.maxValue;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-md border bg-card p-1.5 sm:p-2",
        isDragging && "opacity-50",
        condition.negate && "border-destructive/50"
      )}
    >
      <button
        type="button"
        className="cursor-grab touch-none text-muted-foreground hover:text-foreground"
        {...attributes}
        {...listeners}
        aria-label={t("queryBuilder.dragCondition")}
      >
        <GripVertical className="size-5 sm:size-4" />
      </button>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(
              "h-7 px-2 text-xs",
              condition.negate && "bg-destructive/10 text-destructive"
            )}
            onClick={toggleNegate}
          >
            {condition.negate ? t("queryBuilder.not") : t("queryBuilder.if")}
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {condition.negate ? t("queryBuilder.conditionNegated") : t("queryBuilder.clickToNegate")}
        </TooltipContent>
      </Tooltip>

      <FieldCombobox includeInstance={!!instanceScope} value={condition.field ?? ""} onChange={handleFieldChange} disabledFields={disabledFields} />

      <div className="order-2 sm:order-none w-full sm:w-auto">
        <Select
          value={condition.operator ?? ""}
          onValueChange={handleOperatorChange}
          disabled={!condition.field}
        >
          <SelectTrigger className="h-8 w-full sm:w-fit min-w-[80px]">
            <span className="grid min-w-0 text-left">
              {[...new Set([t("queryBuilder.operatorPlaceholder"), ...operators.map((op) => op.label)])].map((label) => (
                <span key={label} aria-hidden="true" className="invisible col-start-1 row-start-1 truncate">{label}</span>
              ))}
              <span className="col-start-1 row-start-1 truncate">
                <SelectValue placeholder={t("queryBuilder.operatorPlaceholder")} />
              </span>
            </span>
          </SelectTrigger>
          <SelectContent>
            {operators.map((op) => (
              <SelectItem key={op.value} value={op.value}>
                {op.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isGroupingField && (
        <div className="order-3 sm:order-none w-full sm:w-auto flex items-center gap-1">
          <Select value={groupIdValue} onValueChange={handleGroupIDChange}>
            <SelectTrigger className="h-8 w-full sm:w-[240px]" aria-label={t("queryBuilder.groupForConditionAriaLabel")}>
              <SelectValue placeholder={t("queryBuilder.groupForConditionPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              {availableGroupOptions.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  <div className="flex flex-col">
                    <span>{option.label}</span>
                    {option.description && (
                      <span className="text-xs text-muted-foreground">
                        {option.description}
                      </span>
                    )}
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Tooltip>
            <TooltipTrigger
              className="inline-flex items-center text-muted-foreground hover:text-foreground"
              aria-label={t("queryBuilder.aboutGroupSelectionAriaLabel")}
            >
              <Info className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent className="max-w-[320px]">
              <p>
                {t("queryBuilder.groupTooltip")}
              </p>
            </TooltipContent>
          </Tooltip>
        </div>
      )}

      <div className="order-4 sm:order-none w-full sm:w-auto flex items-center gap-1">
        {condition.field === "INSTANCE" ? (
          <InstanceValues choices={instanceScope?.choices} selected={condition.instances ?? []} onChange={instances => onChange({ ...condition, instances })} />
        ) : condition.operator === "BETWEEN" && fieldType === "duration" && betweenDurationDisplay ? (
          <div className="flex items-center gap-1">
            <Input
              type="number"
              className="h-8 w-20"
              value={betweenDurationDisplay.minValue}
              onChange={(e) => handleBetweenDurationChange(e.target.value, betweenDurationDisplay.maxValue, betweenDurationDisplay.unit)}
              placeholder={t("queryBuilder.min")}
            />
            <span className="text-muted-foreground">-</span>
            <Input
              type="number"
              className="h-8 w-20"
              value={betweenDurationDisplay.maxValue}
              onChange={(e) => handleBetweenDurationChange(betweenDurationDisplay.minValue, e.target.value, betweenDurationDisplay.unit)}
              placeholder={t("queryBuilder.max")}
            />
            <Select
              value={String(betweenDurationDisplay.unit)}
              onValueChange={(unit) => handleBetweenDurationChange(betweenDurationDisplay.minValue, betweenDurationDisplay.maxValue, parseInt(unit, 10))}
            >
              <SelectTrigger className="h-8 w-fit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {getDurationInputUnits().map((u) => (
                  <SelectItem key={u.value} value={String(u.value)}>
                    {u.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : condition.operator === "BETWEEN" && fieldType === "bytes" && betweenBytesDisplay ? (
          <div className="flex items-center gap-1">
            <Input
              type="number"
              className="h-8 w-20"
              value={betweenBytesDisplay.minValue}
              onChange={(e) => handleBetweenBytesChange(e.target.value, betweenBytesDisplay.maxValue, betweenBytesDisplay.unit)}
              placeholder={t("queryBuilder.min")}
            />
            <span className="text-muted-foreground">-</span>
            <Input
              type="number"
              className="h-8 w-20"
              value={betweenBytesDisplay.maxValue}
              onChange={(e) => handleBetweenBytesChange(betweenBytesDisplay.minValue, e.target.value, betweenBytesDisplay.unit)}
              placeholder={t("queryBuilder.max")}
            />
            <Select
              value={String(betweenBytesDisplay.unit)}
              onValueChange={(unit) => handleBetweenBytesChange(betweenBytesDisplay.minValue, betweenBytesDisplay.maxValue, parseInt(unit, 10))}
            >
              <SelectTrigger className="h-8 w-fit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {getBytesInputUnits().map((u) => (
                  <SelectItem key={u.value} value={String(u.value)}>
                    {u.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : condition.operator === "BETWEEN" && fieldType === "percentage" && betweenPercentageDisplay ? (
          <div className="flex items-center gap-1">
            <Input
              type="number"
              className="h-8 w-20"
              value={betweenPercentageDisplay.minValue}
              onChange={(e) => handleBetweenPercentageChange(e.target.value, betweenPercentageDisplay.maxValue)}
              min={0}
              max={100}
              step="0.01"
              placeholder={t("queryBuilder.min")}
            />
            <span className="text-muted-foreground">-</span>
            <Input
              type="number"
              className="h-8 w-20"
              value={betweenPercentageDisplay.maxValue}
              onChange={(e) => handleBetweenPercentageChange(betweenPercentageDisplay.minValue, e.target.value)}
              min={0}
              max={100}
              step="0.01"
              placeholder={t("queryBuilder.max")}
            />
            <span className="text-sm text-muted-foreground">%</span>
          </div>
        ) : condition.operator === "BETWEEN" ? (
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1">
              <Input
                type="number"
                className="h-8 w-20"
                value={condition.minValue ?? ""}
                onChange={(e) => handleMinValueChange(e.target.value)}
                placeholder={t("queryBuilder.min")}
              />
              <span className="text-muted-foreground">-</span>
              <Input
                type="number"
                className="h-8 w-20"
                value={condition.maxValue ?? ""}
                onChange={(e) => handleMaxValueChange(e.target.value)}
                placeholder={t("queryBuilder.max")}
              />
            </div>
            {wrapsBetween && (
              <span className="text-xs text-muted-foreground">
                {t("queryBuilder.wrappingRangeHint", { min: condition.minValue, max: condition.maxValue })}
              </span>
            )}
          </div>
        ) : fieldType === "trackerStatus" ? (
          <Select value={condition.value ?? ""} onValueChange={handleValueChange}>
            <SelectTrigger className="h-8 flex-1 sm:flex-none sm:w-[180px]">
              <SelectValue placeholder={t("queryBuilder.selectTrackerStatus")} />
            </SelectTrigger>
            <SelectContent>
              {getTranslatedTrackerStatuses(t).map((status) => (
                <SelectItem key={status.value} value={status.value}>
                  {status.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : fieldType === "state" ? (
          <Select value={condition.value ?? ""} onValueChange={handleValueChange}>
            <SelectTrigger className="h-8 flex-1 sm:flex-none sm:w-[160px]">
              <SelectValue placeholder={t("queryBuilder.selectState")} />
            </SelectTrigger>
            <SelectContent>
              {getTranslatedTorrentStates(t).map((state) => {
                const disabledInfo = disabledStateValues?.find(d => d.value === state.value);
                const isDisabled = disabledInfo !== undefined;

                if (isDisabled) {
                  return (
                    <DisabledOption key={state.value} reason={disabledInfo.reason}>
                      <SelectItem value={state.value}>{state.label}</SelectItem>
                    </DisabledOption>
                  );
                }

                return (
                  <SelectItem key={state.value} value={state.value}>
                    {state.label}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        ) : fieldType === "hardlinkScope" ? (
          <>
            <Select value={condition.value ?? "outside_qbittorrent"} onValueChange={handleValueChange}>
              <SelectTrigger className="h-8 flex-1 sm:flex-none sm:w-[240px]">
                <SelectValue placeholder={t("queryBuilder.selectScope")} />
              </SelectTrigger>
              <SelectContent>
                {getTranslatedHardlinkScopes(t).map((scope) => (
                  <SelectItem key={scope.value} value={scope.value}>
                    {scope.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Tooltip>
              <TooltipTrigger
                className="inline-flex items-center text-muted-foreground hover:text-foreground"
                aria-label={t("queryBuilder.aboutHardlinkScopeAriaLabel")}
              >
                <Info className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent className="max-w-[320px]">
                <p>
                  {t("queryBuilder.hardlinkScopeTooltip")}
                </p>
              </TooltipContent>
            </Tooltip>
          </>
        ) : isContentTypeEqualityOperator ? (
          <Select value={contentTypeValue} onValueChange={handleValueChange}>
            <SelectTrigger className="h-8 flex-1 sm:flex-none sm:w-[240px]">
              <SelectValue placeholder={t("queryBuilder.selectContentType")} />
            </SelectTrigger>
            <SelectContent>
              {contentTypeOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
              {isCustomContentType && (
                <SelectItem value={contentTypeValue}>
                  <span className="italic text-muted-foreground">
                    {t("queryBuilder.customContentType", { value: contentTypeValue })}
                  </span>
                </SelectItem>
              )}
            </SelectContent>
          </Select>
        ) : fieldType === "seasonPackStatus" ? (
          <Select value={condition.value ?? "packed"} onValueChange={handleValueChange}>
            <SelectTrigger className="h-8 flex-1 sm:flex-none sm:w-[240px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {getTranslatedSeasonPackStatuses(t).map((status) => (
                <SelectItem key={status.value} value={status.value}>
                  {status.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : fieldType === "boolean" ? (
          <Select value={condition.value ?? "true"} onValueChange={handleValueChange}>
            <SelectTrigger className="h-8 flex-1 sm:flex-none sm:w-[100px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="true">{t("queryBuilder.true")}</SelectItem>
              <SelectItem value="false">{t("queryBuilder.false")}</SelectItem>
            </SelectContent>
          </Select>
        ) : fieldType === "duration" && durationDisplay ? (
          <div className="flex items-center gap-1">
            <Input
              type="number"
              className="h-8 w-20"
              value={durationDisplay.value}
              onChange={(e) => handleDurationChange(e.target.value, durationDisplay.unit)}
              placeholder="0"
            />
            <Select
              value={String(durationDisplay.unit)}
              onValueChange={(unit) => handleDurationChange(durationDisplay.value, parseInt(unit, 10))}
            >
              <SelectTrigger className="h-8 w-[100px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {getDurationInputUnits().map((u) => (
                  <SelectItem key={u.value} value={String(u.value)}>
                    {u.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : fieldType === "speed" && speedDisplay ? (
          <div className="flex items-center gap-1">
            <Input
              type="number"
              className="h-8 w-20"
              value={speedDisplay.value}
              onChange={(e) => handleSpeedChange(e.target.value, speedDisplay.unit)}
              placeholder="0"
            />
            <Select
              value={String(speedDisplay.unit)}
              onValueChange={(unit) => handleSpeedChange(speedDisplay.value, parseInt(unit, 10))}
            >
              <SelectTrigger className="h-8 w-fit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {getSpeedInputUnits().map((u) => (
                  <SelectItem key={u.value} value={String(u.value)}>
                    {u.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : fieldType === "bytes" && bytesDisplay ? (
          <div className="flex items-center gap-1">
            <Input
              type="number"
              className="h-8 w-20"
              value={bytesDisplay.value}
              onChange={(e) => handleBytesChange(e.target.value, bytesDisplay.unit)}
              placeholder="0"
            />
            <Select
              value={String(bytesDisplay.unit)}
              onValueChange={(unit) => handleBytesChange(bytesDisplay.value, parseInt(unit, 10))}
            >
              <SelectTrigger className="h-8 w-fit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {getBytesInputUnits().map((u) => (
                  <SelectItem key={u.value} value={String(u.value)}>
                    {u.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : fieldType === "percentage" ? (
          <div className="flex-1 flex items-center gap-1">
            <Input
              type="number"
              className="h-8 min-w-20 flex-1 sm:flex-none sm:w-20"
              value={getPercentageDisplay()}
              onChange={(e) => handlePercentageChange(e.target.value)}
              min={0}
              max={100}
              step="0.01"
              placeholder="0-100"
            />
            <span className="text-sm text-muted-foreground">%</span>
          </div>
        ) : (condition.field === "CATEGORY" && categoriesLoading && (condition.operator === "EXISTS_IN" || condition.operator === "CONTAINS_IN" || isCategoryEqualityOperator)) ? (
          <Select disabled>
            <SelectTrigger className="h-8 flex-1 sm:flex-none sm:w-[160px]">
              <SelectValue placeholder={t("queryBuilder.loadingCategories")} />
            </SelectTrigger>
          </Select>
        ) : ((condition.operator === "EXISTS_IN" || condition.operator === "CONTAINS_IN" || isCategoryEqualityOperator) && categorySelectOptions && categorySelectOptions.length > 0) ? (
          <Select value={getCategoryDisplayValue()} onValueChange={handleCategoryValueChange}>
            <SelectTrigger className="h-8 flex-1 sm:flex-none sm:w-[160px]">
              <SelectValue placeholder={t("queryBuilder.selectCategory")} />
            </SelectTrigger>
            <SelectContent>
              {categorySelectOptions!.map((cat) => (
                <SelectItem key={cat.value} value={cat.value}>
                  {cat.value === CATEGORY_UNCATEGORIZED_VALUE ? (
                    <span className="italic text-muted-foreground">{cat.label}</span>
                  ) : (
                    cat.label
                  )}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <div className="flex-1 flex items-center gap-1">
            {instanceScope && kind ? (
              <InstanceSuggestionInput
                condition={condition}
                sources={instanceScope.sources}
                kind={kind}
                onChange={handleValueChange}
                placeholder={isCategoryEqualityOperator && !condition.regex ? t("queryBuilder.uncategorized") : getPlaceholder(fieldType, t)}
              />
            ) : (
              <Input
                type={isNumericType(fieldType) ? "number" : "text"}
                className="h-8 min-w-0 flex-1"
                value={condition.value ?? ""}
                onChange={(e) => handleValueChange(e.target.value)}
                placeholder={getPlaceholder(fieldType, t)}
              />
            )}
            {fieldType === "string" &&
            condition.operator !== "MATCHES" &&
            condition.operator !== "EXISTS_IN" &&
            condition.operator !== "CONTAINS_IN" && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={cn(
                      "h-7 px-2",
                      condition.regex && "bg-primary/10 text-primary"
                    )}
                    onClick={toggleRegex}
                  >
                    {condition.regex ? (
                      <ToggleRight className="size-4" />
                    ) : (
                      <ToggleLeft className="size-4" />
                    )}
                    <span className="ml-1 text-xs">.*</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {condition.regex ? t("queryBuilder.regexEnabled") : t("queryBuilder.enableRegex")}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        )}
      </div>

      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="order-1 sm:order-last ml-auto sm:ml-0 h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
        onClick={onRemove}
        disabled={isOnly}
        aria-label={t("queryBuilder.removeCondition")}
      >
        <X className="size-4" />
      </Button>
      {fieldHint && (
        <p className="order-last basis-full text-xs text-muted-foreground">{fieldHint.hint}</p>
      )}
    </div>
  );
}

function isNumericType(type: string): boolean {
  return ["bytes", "duration", "float", "percentage", "speed", "integer"].includes(type);
}

function getPlaceholder(type: string, t: (key: string) => string): string {
  switch (type) {
    case "bytes":
      return t("queryBuilder.placeholder.bytes");
    case "duration":
      return t("queryBuilder.placeholder.duration");
    case "float":
      return t("queryBuilder.placeholder.float");
    case "percentage":
      return t("queryBuilder.placeholder.percentage");
    case "speed":
      return t("queryBuilder.placeholder.speed");
    case "integer":
      return t("queryBuilder.placeholder.integer");
    default:
      return t("queryBuilder.placeholder.default");
  }
}
