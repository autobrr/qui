/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type {
  AutomationActivityAction,
  AutomationActivityOutcome,
  ConditionField,
  ConditionOperator,
  ContentLayout,
  DeleteMode,
  GroupAmbiguousPolicy,
  GroupKey,
  ShareLimitAction,
  ShareLimitsMode,
  SortDirection,
  TagMode,
  TransferAfter,
  TransferWayChoice
} from "./closed-sets.generated"
import type { FailureReason, SavePath, TorrentCategory, TorrentHash, TorrentName, TorrentTag, TorrentTags, TrackerAddress, TrackerMessage } from "./sensitive"

export interface RuleCondition {
  clientId?: string
  field?: ConditionField | "INSTANCE"
  instances?: InstanceReference[]
  operator: ConditionOperator
  groupId?: string
  value?: string
  minValue?: number
  maxValue?: number
  regex?: boolean
  negate?: boolean
  conditions?: RuleCondition[]
}

export interface SpeedLimitAction {
  enabled: boolean
  uploadKiB?: number
  downloadKiB?: number
  condition?: RuleCondition
}

export interface ShareLimitsAction {
  enabled: boolean
  ratioLimit?: number
  seedingTimeMinutes?: number
  shareLimitAction?: ShareLimitAction
  shareLimitsMode?: ShareLimitsMode
  condition?: RuleCondition
}

export interface PauseAction {
  enabled: boolean
  condition?: RuleCondition
}

export interface ResumeAction {
  enabled: boolean
  condition?: RuleCondition
}

export interface RecheckAction {
  enabled: boolean
  condition?: RuleCondition
}

export interface ReannounceAction {
  enabled: boolean
  condition?: RuleCondition
}

export interface AutoManagementAction {
  enabled: boolean
  condition?: RuleCondition
}

export interface GroupDefinition {
  id: string
  keys: GroupKey[]
  ambiguousPolicy?: GroupAmbiguousPolicy
  minFileOverlapPercent?: number
}

export interface GroupingConfig {
  defaultGroupId?: string
  groups?: GroupDefinition[]
}

export interface DeleteAction {
  enabled: boolean
  mode?: DeleteMode
  includeHardlinks?: boolean
  groupId?: string
  atomic?: "all"
  unregisteredWaitSeconds?: number
  condition?: RuleCondition
}

export interface TagAction {
  enabled: boolean
  tags: string[]
  mode: TagMode
  includeCrossSeeds?: boolean
  deleteFromClient?: boolean
  useTrackerAsTag?: boolean
  useDisplayName?: boolean
  condition?: RuleCondition
}

export interface CategoryAction {
  enabled: boolean
  category: string
  includeCrossSeeds?: boolean
  groupId?: string
  blockIfCrossSeedInCategories?: string[]
  condition?: RuleCondition
}

export interface MoveAction {
  enabled: boolean
  path: string
  blockIfCrossSeed?: boolean
  groupId?: string
  atomic?: "all"
  condition?: RuleCondition
}

export interface ExternalProgramAction {
  enabled: boolean
  programId: number
  condition?: RuleCondition
}

export interface ExportToInstanceAction {
  enabled: boolean
  targetInstanceId: number
  savePath: string
  category?: string
  tags?: string[]
  paused?: boolean
  skipChecking?: boolean
  contentLayout?: ContentLayout
  condition?: RuleCondition
}

export interface TransferToInstanceAction {
  enabled: boolean
  targetInstanceId: number
  savePath: string
  savePathFromSource?: boolean
  category?: string
  categoryFromSource?: boolean
  tags?: string[]
  tagsFromSource?: boolean
  leaveCrossSeeds?: boolean
  after?: TransferAfter
  leaveStopped?: boolean
  way?: TransferWayChoice
  condition?: RuleCondition
}

export interface ActionConditions {
  schemaVersion: string
  grouping?: GroupingConfig
  speedLimits?: SpeedLimitAction
  shareLimits?: ShareLimitsAction
  pause?: PauseAction
  resume?: ResumeAction
  recheck?: RecheckAction
  reannounce?: ReannounceAction
  delete?: DeleteAction
  tag?: TagAction
  tags?: TagAction[]
  category?: CategoryAction
  move?: MoveAction
  externalProgram?: ExternalProgramAction
  autoManagement?: AutoManagementAction
  exportToInstance?: ExportToInstanceAction
  transferToInstance?: TransferToInstanceAction
}

export type FreeSpaceSource =
  | { type: "qbittorrent" }
  | { type: "path"; path: string }
  | { type: "allowance"; path: string; allowanceBytes: number }
  | { type: "qbitPath"; path: string }

export interface FieldMultiplierScoreRule {
  field: ConditionField
  multiplier: number
}

export interface ConditionalScoreRule {
  condition: RuleCondition
  score: number
}

export type ScoreRule =
  | { type: "field_multiplier"; fieldMultiplier: FieldMultiplierScoreRule }
  | { type: "conditional"; conditional: ConditionalScoreRule }

export type SortingConfig =
  | {
    schemaVersion: string
    type: "simple"
    field: ConditionField
    direction: SortDirection
  }
  | {
    schemaVersion: string
    type: "score"
    direction: SortDirection
    scoreRules: ScoreRule[]
  }

export interface GlobalInstance {
  instanceId: number
  key: string
  name: string
  isActive: boolean
}

export interface InstanceReference {
  key: string
  name?: string
  missing?: boolean
}

export interface InstanceSelection {
  mode: "all" | "only" | "except"
  instances: InstanceReference[]
}

export interface AutomationRule {
  instanceSelection?: InstanceSelection
  id: number
  name: string
  trackerPattern: string
  conditions: ActionConditions
  freeSpaceSource?: FreeSpaceSource
  sortingConfig?: SortingConfig
  enabled: boolean
  dryRun: boolean
  notify: boolean
  sortOrder: number
  intervalSeconds?: number | null
  createdAt?: string
  updatedAt?: string
}

export interface Automation extends AutomationRule {
  instanceId: number
}

export interface GlobalRuleSkip extends AutomationRuleSkip {
  excluded?: boolean
  instanceId: number
  instanceName: string
}

export interface GlobalAutomation extends AutomationRule {
  willNotRunOn: GlobalRuleSkip[]
}

export interface GlobalCheckResult {
  tagRemovalRiskOn?: { instanceId: number; instanceName: string }[]
  willNotRunOn: GlobalRuleSkip[]
}

export interface SameNameRule {
  id: number
  instanceId: number
  name: string
}

export interface MoveToGlobalResult {
  rule: AutomationRule
  sameNameRules: SameNameRule[]
}

export interface GlobalRunLine {
  instanceId: number
  instanceName: string
  status: "ran" | "busy" | "failed" | "excluded"
  reason?: string
  activities?: AutomationActivity[]
}

export interface GlobalRunResult {
  instances: GlobalRunLine[]
}

export interface AutomationInput {
  instanceSelection?: InstanceSelection
  name: string
  trackerPattern?: string
  conditions: ActionConditions
  freeSpaceSource?: FreeSpaceSource
  sortingConfig?: SortingConfig
  enabled?: boolean
  dryRun?: boolean
  notify?: boolean
  sortOrder?: number
  intervalSeconds?: number | null
}

export type PreviewView = "needed" | "eligible"

export interface AutomationPreviewInput extends AutomationInput {
  previewLimit?: number
  previewOffset?: number
  previewView?: PreviewView
}

export interface AutomationDryRunResult {
  status: string
  activityIds?: number[]
  activities?: AutomationActivity[]
}

export interface AutomationActivity {
  id: number
  instanceId: number
  hash: TorrentHash
  torrentName?: TorrentName
  trackerDomain?: TrackerAddress
  action: AutomationActivityAction
  ruleId?: number
  ruleName?: string
  ruleGlobal?: boolean
  outcome: AutomationActivityOutcome
  reason?: FailureReason
  details?: {
    ratio?: number
    ratioLimit?: number
    seedingMinutes?: number
    seedingLimitMinutes?: number
    filesKept?: boolean
    deleteMode?: "delete" | "deleteWithFiles" | "deleteWithFilesPreserveCrossSeeds" | "deleteWithFilesIncludeCrossSeeds"
    limitKiB?: number
    count?: number
    targetInstanceId?: number
    linked?: number
    type?: string
    field?: string
    requires?: string
    programId?: number
    programName?: string
    added?: Record<string, number>
    removed?: Record<string, number>
    categories?: Record<string, number>
    limits?: Record<string, number>
    paths?: Record<string, number>
    rules?: { id: number; name: string; global?: boolean; count: number }[]
    causes?: { stopped: number; trackerWorks: number }
    unregistered?: AutomationUnregisteredFacts
  }
  createdAt: string
}

export interface AutomationUnregisteredFacts {
  since?: string
  host?: TrackerAddress
  status?: number
  message?: TrackerMessage
}

export interface AutomationActivityRunItem {
  hash: TorrentHash
  name: TorrentName
  trackerDomain?: TrackerAddress
  tagsAdded?: TorrentTag[]
  tagsRemoved?: TorrentTag[]
  category?: TorrentCategory
  movePath?: SavePath
  size?: number
  ratio?: number
  addedOn?: number
  uploadLimitKiB?: number
  downloadLimitKiB?: number
  ratioLimit?: number
  seedingMinutes?: number
}

export interface AutomationActivityRun {
  total: number
  items: AutomationActivityRunItem[]
}

export interface AutomationPreviewTorrent {
  name: TorrentName
  hash: TorrentHash
  size: number
  ratio: number
  seedingTime: number
  tracker: TrackerAddress
  category: TorrentCategory
  tags: TorrentTags
  state: string
  addedOn: number
  uploaded: number
  downloaded: number
  contentPath?: SavePath
  isUnregistered?: boolean
  isCrossSeed?: boolean
  isHardlinkCopy?: boolean
  filesKept?: boolean
  hardlinkScope?: string
  hardlinkCrossScope?: string
  numSeeds: number
  numComplete: number
  numLeechs: number
  numIncomplete: number
  progress: number
  availability: number
  timeActive: number
  lastActivity: number
  completionOn: number
  totalSize: number
  score?: number
  waitsUntil?: number
}

export interface AutomationRuleSkip {
  field: string
  requires: string
}

export interface AutomationPreviewResult {
  totalMatches: number
  waitingCount?: number
  crossSeedCount?: number
  examples: AutomationPreviewTorrent[]
  skipped?: AutomationRuleSkip
  warnings?: string[]
}

export interface PendingDeleteTorrent {
  hash: TorrentHash
  name: TorrentName
  tracker: TrackerAddress
  message: TrackerMessage
  unregisteredSince: number
  deletesAt: number
  awaitsTracker: boolean
}

export interface PendingDeleteGroup {
  ruleId: number
  ruleName: string
  torrents: PendingDeleteTorrent[]
}

export interface PendingDeleteList {
  rules: PendingDeleteGroup[]
}

export interface RegexValidationError {
  path: string
  message: string
  pattern: string
  field: string
  operator: string
}

export interface RegexValidationResult {
  valid: boolean
  errors: RegexValidationError[]
}
