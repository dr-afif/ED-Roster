export type CourseAttendanceRole = 'ajk' | 'participant';
export type CourseScope = 'internal' | 'external';
export type CourseAttachmentType = 'letter' | 'certificate' | 'other';
export type CourseAttachmentSource = 'upload' | 'link';

export interface CourseAttachmentRecord {
  id: number;
  staffId: number;
  courseDate: string;
  attachmentType: CourseAttachmentType;
  sourceType: CourseAttachmentSource;
  fileName: string;
  mimeType: string | null;
  sizeBytes: number | null;
  driveFileId: string | null;
  driveParentId: string | null;
  externalUrl: string;
  sha256: string | null;
  createdAt: string;
}

export interface CourseStaffIdentity {
  id: number;
  name: string;
  rosterName: string;
  staffCode: string | null;
  active: boolean;
}

export interface RawPlannedCourseRow {
  periodId: number;
  publicationId: string;
  staffId: number;
  dutyDate: string;
  shiftCode: string;
  cellNote: string | null;
}

export interface RawAmendmentCourseLine {
  id: number;
  eventId: number;
  periodId: number;
  staffId: number;
  dutyDate: string;
  fromShiftCode: string;
  toShiftCode: string;
  notes: string | null;
}

export interface EffectiveCourseDay {
  staffId: number;
  staffName: string;
  rosterName: string;
  staffCode: string | null;
  courseDate: string;
  shiftCode: string;
  rosterNote: string | null;
  isAmended: boolean;
}

export interface CourseMetadataRecord {
  staffId: number;
  courseDate: string;
  courseTitle: string;
  comments: string;
  attendanceRole: CourseAttendanceRole | null;
  courseScope: CourseScope | null;
  updatedAt: string | null;
}

export interface CourseSessionRow {
  id: string;
  runKey: string;
  staffId: number;
  staffName: string;
  rosterName: string;
  staffCode: string | null;
  startDate: string;
  endDate: string;
  dates: string[];
  dayCount: number;
  courseTitle: string;
  comments: string;
  attendanceRole: CourseAttendanceRole | null;
  courseScope: CourseScope | null;
  rosterNotes: string[];
  hasAmendedDay: boolean;
  canSplit: boolean;
  isSplitFromMultiDay: boolean;
  updatedAt: string | null;
}

export interface MoCourseSummary {
  staffId: number;
  staffName: string;
  rosterName: string;
  staffCode: string | null;
  sessionCount: number;
  totalDays: number;
  filledCount: number;
  pendingCount: number;
}
