import type { AccountStatus, AccountType } from './auth'
import type {
  AuditLogEntry,
  DrawExecutionStatus,
  EventStatus,
  GenderCategory,
  MembershipStatus,
} from './domain'

export type FamilySummary = {
  id: string
  name: string
  description: string | null
  status: string
  memberCount: number
  createdAt: string
  updatedAt: string
}

export type FamilyDetail = FamilySummary & {
  members: ParticipantSummary[]
}

export type ParticipantSummary = {
  id: string
  username: string
  displayName: string | null
  accountType: AccountType
  status: AccountStatus
  familyId: string | null
  familyName: string | null
  genderCategory: GenderCategory
  createdAt: string
  updatedAt: string
}

export type EventSummary = {
  id: string
  name: string
  year: number
  eventDate: string | null
  budget: number | null
  status: EventStatus
  memberCount: number
  createdAt: string
  updatedAt: string
}

export type EnrollmentSummary = {
  id: string
  eventId: string
  userId: string
  username: string
  displayName: string | null
  familyId: string
  familyName: string | null
  displayNameSnapshot: string
  genderCategory: GenderCategory
  membershipStatus: MembershipStatus
  createdAt: string
  updatedAt: string
}

export type EventHistoryEntry = {
  id: string
  executionNumber: number
  algorithmVersion: string
  status: DrawExecutionStatus
  isCurrent: boolean
  startedAt: string
  completedAt: string | null
  createdAt: string
  createdBy: string
  createdByName: string | null
  assignmentCount: number
  presentationCount: number
}

export type DashboardSummary = {
  families: number
  participants: number
  admins: number
  events: number
  eventsByStatus: Partial<Record<EventStatus, number>>
  latestEvent: EventSummary | null
  recentAudit: AuditLogEntry[]
  auditAvailable: boolean
}

export type AuditListResult = {
  entries: AuditLogEntry[]
  total: number
  available: boolean
}
