/** A target's score and the caller's vote (`/spark/moderation/vote`, `/votes`). */
export interface ModerationVoteState {
  id: string;
  score: number;
  up: number;
  down: number;
  /** +1, −1 or 0. */
  myVote: -1 | 0 | 1;
  locked: boolean;
  /**
   * Whether the caller holds the right to upvote / downvote this type (an earned privilege or a
   * group grant). Not a promise the vote is accepted: an own post, a lock or a suspension still
   * refuse it. Absent from an older server, which the widget reads as "may".
   */
  canUpvote?: boolean;
  canDownvote?: boolean;
}

/** A user's reputation. Someone else's carries only `userId` and `total`. */
export interface ModerationReputation {
  userId: string;
  total: number;
  pending: number;
  privileges: string[];
  suspended: boolean;
  /** The caller's own only: whether they may open the review queue (earned or granted). */
  canReview?: boolean;
}

export interface ModerationReputationLine {
  label: string;
  kind: string;
  points: number;
  targetId?: string | null;
  targetType?: string | null;
  atUtc: string;
  pending: boolean;
}

/** `/spark/moderation/status` — the moderator panel's view of one target. */
export interface ModerationStatus {
  id: string;
  authorId?: string | null;
  locked: boolean;
  lockReason?: string | null;
  canLock: boolean;
  canReview: boolean;
  canSuspend: boolean;
  openCaseId?: string | null;
  openFlags: number;
  /** Reports waiting in the open case. */
  openNotices: number;
  /** `Remove/T` on a type that can be removed. */
  canRemove: boolean;
  /** For holders of `Remove/T`: the standing removal's status, else null. */
  removalStatus?: ModerationRemovalStatus | null;
}

export type ModerationRemovalStatus = 'removed' | 'appealed' | 'appeal-declined' | 'reinstated';

/** `/spark/moderation/removal`: a statement of reasons. The author is not told who decided. */
export interface ModerationRemovalStatement {
  targetId: string;
  targetType: string;
  ground: string;
  reason: string;
  removedAtUtc: string;
  status: ModerationRemovalStatus;
  appealText?: string | null;
  appealedAtUtc?: string | null;
  appealDecisionReason?: string | null;
  appealDecidedAtUtc?: string | null;
  /** For holders of `Remove/T` only, like `appealDecidedBy` and `caseId`. */
  removedBy?: string | null;
  appealDecidedBy?: string | null;
  caseId?: string | null;
  /** The caller is the author and has not appealed yet. */
  canAppeal?: boolean;
}

/** `/spark/moderation/notice`: a report, also without an account (then `email` is required). */
export interface ModerationNoticeInput {
  ground: string;
  explanation: string;
  name?: string;
  email?: string;
  goodFaith: boolean;
}

/** A report as a reviewer sees it. The reporter is left out for the content's own author. */
export interface ModerationNoticeView {
  ground: string;
  explanation: string;
  reporterName?: string | null;
  reporterEmail?: string | null;
  reporterId?: string | null;
  raisedAtUtc: string;
  status: string;
}

export interface ModerationCaseSummary {
  id: string;
  /** `flag` (flags and reports), `appeal`, or the fraud rule (`serial`, `concentration`, `reciprocal`, `fast-voting`, `registration-cluster`). */
  kind: string;
  status: string;
  targetId?: string | null;
  targetType?: string | null;
  accountIds: string[];
  flagCount: number;
  noticeCount?: number;
  voteCount: number;
  summary?: string | null;
  openedAtUtc: string;
  decision?: string | null;
}

export interface ModerationCaseDetail {
  case: ModerationCaseSummary;
  matrix: { voterId: string; authorId: string; votes: number }[];
  timeline: {
    voteId: string;
    voterId: string;
    authorId?: string | null;
    targetId: string;
    direction: number;
    castAtUtc: string;
    targetPostedAtUtc?: string | null;
    secondsAfterPost?: number | null;
  }[];
  accounts: {
    id: string;
    createdAtUtc?: string | null;
    ageDays?: number | null;
    registrationMethod?: string | null;
    /** How many other accounts share a network hash with this one — never an address. */
    sharesNetworkWith: number;
    reputationBefore: number;
    reputationAfter: number;
  }[];
  flags: { flaggerId: string; reason: string; raisedAtUtc: string; status: string }[];
  notices?: ModerationNoticeView[];
  removal?: ModerationRemovalStatement | null;
  canRemove?: boolean;
}

export interface ModerationAuditEntry {
  id: string;
  actorId?: string | null;
  action: string;
  targetId?: string | null;
  targetType?: string | null;
  subjectUserId?: string | null;
  caseId?: string | null;
  reason?: string | null;
  details?: string | null;
  atUtc: string;
}
