import {
  Award,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  Link2,
  Loader2,
  Paperclip,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Modal, useToast } from '@/shared/ui';
import {
  COURSES_SHARED_DRIVE_FOLDER_URL,
  extractGoogleDriveFileId,
  getAttachmentTypeMeta,
} from './courseEngine';
import type { CourseAttachmentRecord, CourseAttachmentType, CourseSessionRow } from './types';
import { fetchCourseAttachmentPreviewBlob } from './useCourseRecords';

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface CourseAttachmentsModalProps {
  session: CourseSessionRow | null;
  attachments: CourseAttachmentRecord[];
  canEdit: boolean;
  isUploading: boolean;
  isLinking: boolean;
  isDeleting: boolean;
  onClose: () => void;
  onUpload: (params: {
    staffId: number;
    courseDate: string;
    attachmentType: CourseAttachmentType;
    file: File;
    courseTitle?: string;
  }) => Promise<unknown>;
  onLink: (params: {
    staffId: number;
    courseDate: string;
    attachmentType: CourseAttachmentType;
    url: string;
    fileName?: string;
  }) => Promise<unknown>;
  onDelete: (attachment: CourseAttachmentRecord) => Promise<unknown>;
  onPreview: (attachment: CourseAttachmentRecord) => void;
}

export function CourseAttachmentsModal({
  session,
  attachments,
  canEdit,
  isUploading,
  isLinking,
  isDeleting,
  onClose,
  onUpload,
  onLink,
  onDelete,
  onPreview,
}: CourseAttachmentsModalProps) {
  const showToast = useToast();
  const [mode, setMode] = useState<'upload' | 'link'>('upload');
  const [attachmentType, setAttachmentType] = useState<CourseAttachmentType>('certificate');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [deletingId, setDeletingId] = useState<number | null>(null);

  if (!session) return null;

  const moSubfolderLabel = session.staffName || session.rosterName || `Staff-${session.staffId}`;
  const detectedDriveId = linkUrl.trim() ? extractGoogleDriveFileId(linkUrl) : null;

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;
    try {
      await onUpload({
        staffId: session.staffId,
        courseDate: session.startDate,
        attachmentType,
        file: selectedFile,
        courseTitle: session.courseTitle || undefined,
      });
      setSelectedFile(null);
      showToast('Uploaded to Google Drive ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed');
    }
  };

  const handleLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkUrl.trim()) return;
    try {
      await onLink({
        staffId: session.staffId,
        courseDate: session.startDate,
        attachmentType,
        url: linkUrl.trim(),
        fileName: linkLabel.trim() || undefined,
      });
      setLinkUrl('');
      setLinkLabel('');
      showToast('Attachment link saved ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save link');
    }
  };

  const handleDeleteClick = async (att: CourseAttachmentRecord) => {
    setDeletingId(att.id);
    try {
      await onDelete(att);
      showToast('Attachment removed ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove attachment');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <Modal
      isOpen={Boolean(session)}
      onClose={onClose}
      title="Course Attachments"
      description={`${session.rosterName} · ${session.startDate}${session.courseTitle ? ` · ${session.courseTitle}` : ''}`}
      maxWidth="md"
      footer={
        <div className="flex items-center justify-between gap-2">
          <a
            href={COURSES_SHARED_DRIVE_FOLDER_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#0F766E] hover:underline"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Open Shared Drive</span>
          </a>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-[#18181B] px-4 py-1.5 text-xs font-extrabold text-white hover:bg-stone-800 cursor-pointer"
          >
            Done
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Existing Attachments */}
        <div className="space-y-2">
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.06em] text-[#78716C]">
            Attached Documents ({attachments.length})
          </div>

          {attachments.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#D6D3D1] bg-[#FAF8F5] p-4 text-center text-xs font-medium text-[#78716C]">
              No letters or certificates attached yet.
            </div>
          ) : (
            <div className="divide-y divide-[#EFECE6] rounded-2xl border border-[#E7E5E4] bg-white overflow-hidden">
              {attachments.map((att) => {
                const badge = getAttachmentTypeMeta(att.attachmentType);
                const sizeText = formatBytes(att.sizeBytes);
                return (
                  <div
                    key={att.id}
                    className="flex items-center justify-between gap-2.5 px-3 py-2.5"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`shrink-0 rounded-full border px-2 py-0.25 text-[9.5px] font-extrabold ${badge.chipClass}`}
                        >
                          {badge.label}
                        </span>
                        <span className="truncate text-xs font-extrabold text-[#18181B]">
                          {att.fileName}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[10px] font-semibold text-[#78716C]">
                        <span>
                          {att.sourceType === 'upload' ? 'Google Drive Upload' : 'Drive / Web Link'}
                        </span>
                        {sizeText && <span>· {sizeText}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onPreview(att)}
                        title="Preview attachment"
                        className="inline-flex items-center gap-1 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-2.5 py-1 text-[10.5px] font-extrabold text-[#18181B] hover:border-[#0F766E] cursor-pointer"
                      >
                        <Eye className="h-3 w-3 text-[#0F766E]" />
                        <span>Preview</span>
                      </button>
                      <a
                        href={att.externalUrl}
                        target="_blank"
                        rel="noreferrer"
                        title="Open in Google Drive"
                        className="rounded-full border border-[#E7E5E4] bg-white p-1.5 text-[#57534E] hover:text-[#18181B]"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteClick(att)}
                          disabled={isDeleting && deletingId === att.id}
                          title="Remove attachment"
                          aria-label={`Remove ${att.fileName}`}
                          className="rounded-full border border-[#E7E5E4] bg-white p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                        >
                          {isDeleting && deletingId === att.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Trash2 className="h-3 w-3" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Upload / Link Form */}
        {canEdit && (
          <div className="rounded-2xl border border-[#E7E5E4] bg-[#FAF8F5] p-3.5 space-y-3">
            <div className="grid grid-cols-2 rounded-full bg-[#EAE4DA] p-0.5">
              <button
                type="button"
                onClick={() => setMode('upload')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-full py-1.5 text-xs font-extrabold transition cursor-pointer ${
                  mode === 'upload'
                    ? 'bg-[#18181B] text-white shadow-2xs'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Upload to Drive</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('link')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-full py-1.5 text-xs font-extrabold transition cursor-pointer ${
                  mode === 'link'
                    ? 'bg-[#18181B] text-white shadow-2xs'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>Link Drive File</span>
              </button>
            </div>

            {/* Type Selector */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-[#57534E]">Document Type:</span>
              <div className="inline-flex rounded-full border border-[#E7E5E4] bg-white p-0.5">
                {(
                  [
                    { value: 'certificate', label: 'Certificate', icon: Award },
                    { value: 'letter', label: 'Letter', icon: FileText },
                    { value: 'other', label: 'Other', icon: Paperclip },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = attachmentType === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setAttachmentType(opt.value)}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-extrabold transition cursor-pointer ${
                        active ? 'bg-[#0F766E] text-white' : 'text-[#57534E] hover:text-[#18181B]'
                      }`}
                    >
                      <Icon className="h-3 w-3" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {mode === 'upload' ? (
              <form onSubmit={(e) => void handleUploadSubmit(e)} className="space-y-2.5">
                <div className="rounded-xl border border-[#E7E5E4] bg-white px-3 py-2 text-[10.5px] font-semibold text-[#57534E]">
                  Target folder:{' '}
                  <span className="font-extrabold text-[#18181B]">
                    COURSES ATTENDED BY STAFF / MO /{' '}
                    {moSubfolderLabel || `Staff-${session.staffId}`}
                  </span>
                </div>

                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                  aria-label="Choose course attachment file"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                  className="block w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2 text-xs font-semibold text-[#18181B] file:mr-3 file:rounded-full file:border-0 file:bg-[#F0FDFA] file:px-3 file:py-1 file:text-[11px] file:font-extrabold file:text-[#0F766E] hover:file:bg-[#CCFBF1]"
                />
                <p className="text-[10px] font-medium text-[#78716C]">
                  PDF, JPG, PNG, or WebP up to 10 MB.
                </p>

                <button
                  type="submit"
                  disabled={!selectedFile || isUploading}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0F766E] px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-[#115E59] transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isUploading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  <span>{isUploading ? 'Uploading to Google Drive...' : 'Upload & Attach'}</span>
                </button>
              </form>
            ) : (
              <form onSubmit={(e) => void handleLinkSubmit(e)} className="space-y-2.5">
                <div>
                  <input
                    type="url"
                    required
                    value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)}
                    placeholder="Paste Google Drive or document link (https://...)"
                    className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2 text-xs font-semibold text-[#18181B] placeholder:text-[#A8A29E] outline-none focus:border-[#0F766E]"
                  />
                  {detectedDriveId && (
                    <p className="mt-1 text-[10px] font-extrabold text-[#0F766E]">
                      ✓ Google Drive file detected (in-app preview supported)
                    </p>
                  )}
                </div>

                <input
                  type="text"
                  maxLength={255}
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                  placeholder="Optional label (e.g. ATLS e-Certificate)"
                  className="w-full rounded-xl border border-[#E7E5E4] bg-white px-3 py-2 text-xs font-semibold text-[#18181B] placeholder:text-[#A8A29E] outline-none focus:border-[#0F766E]"
                />

                <button
                  type="submit"
                  disabled={!linkUrl.trim() || isLinking}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0F766E] px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-[#115E59] transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isLinking ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Link2 className="h-3.5 w-3.5" />
                  )}
                  <span>{isLinking ? 'Saving Link...' : 'Attach Link'}</span>
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

export interface CourseAttachmentPreviewModalProps {
  attachment: CourseAttachmentRecord | null;
  onClose: () => void;
}

export function CourseAttachmentPreviewModal({
  attachment,
  onClose,
}: CourseAttachmentPreviewModalProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [blobMime, setBlobMime] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(() => Boolean(attachment?.driveFileId));
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let createdObjectUrl: string | null = null;

    if (!attachment || !attachment.driveFileId) {
      return;
    }

    fetchCourseAttachmentPreviewBlob(attachment.id)
      .then((blob) => {
        if (!active) return;
        createdObjectUrl = URL.createObjectURL(blob);
        setBlobUrl(createdObjectUrl);
        setBlobMime(blob.type || attachment.mimeType || 'application/pdf');
      })
      .catch((err) => {
        if (!active) return;
        setPreviewError(err instanceof Error ? err.message : 'Preview unavailable');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [attachment]);

  if (!attachment) return null;

  const effectiveMime = (blobMime || attachment.mimeType || '').toLowerCase();
  const isImage = effectiveMime.startsWith('image/');
  const driveEmbedUrl = attachment.driveFileId
    ? `https://drive.google.com/file/d/${attachment.driveFileId}/preview`
    : null;

  return (
    <Modal
      isOpen={Boolean(attachment)}
      onClose={onClose}
      title={attachment.fileName}
      description={`${attachment.courseDate} · ${getAttachmentTypeMeta(attachment.attachmentType).label}`}
      maxWidth="xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {blobUrl && (
              <a
                href={blobUrl}
                download={attachment.fileName}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-3.5 py-1.5 text-xs font-extrabold text-[#18181B] hover:bg-[#FAF8F5]"
              >
                <Download className="h-3.5 w-3.5 text-[#0F766E]" />
                <span>Download</span>
              </a>
            )}
            <a
              href={attachment.externalUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-3.5 py-1.5 text-xs font-extrabold text-[#18181B] hover:bg-[#FAF8F5]"
            >
              <ExternalLink className="h-3.5 w-3.5 text-[#0F766E]" />
              <span>Open in Drive</span>
            </a>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-[#18181B] px-4 py-1.5 text-xs font-extrabold text-white hover:bg-stone-800 cursor-pointer"
          >
            Close
          </button>
        </div>
      }
    >
      {isLoading ? (
        <div className="flex h-[55vh] flex-col items-center justify-center gap-2 text-[#57534E]">
          <Loader2 className="h-6 w-6 animate-spin text-[#0F766E]" />
          <span className="text-xs font-bold">Loading document preview from Google Drive...</span>
        </div>
      ) : blobUrl ? (
        isImage ? (
          <div className="flex max-h-[65vh] items-center justify-center overflow-auto rounded-2xl border border-[#E7E5E4] bg-[#FAF8F5] p-2">
            <img
              src={blobUrl}
              alt={attachment.fileName}
              className="max-h-[62vh] w-auto rounded-xl object-contain"
            />
          </div>
        ) : (
          <iframe
            title={attachment.fileName}
            src={blobUrl}
            className="h-[65vh] w-full rounded-2xl border border-[#E7E5E4] bg-[#FAF8F5]"
          />
        )
      ) : driveEmbedUrl ? (
        <div className="space-y-2">
          {previewError && (
            <p className="text-[11px] font-medium text-[#78716C]">
              Direct stream unavailable ({previewError}); showing Google Drive embed.
            </p>
          )}
          <iframe
            title={attachment.fileName}
            src={driveEmbedUrl}
            className="h-[65vh] w-full rounded-2xl border border-[#E7E5E4] bg-[#FAF8F5]"
          />
        </div>
      ) : (
        <div className="flex h-48 flex-col items-center justify-center gap-3 rounded-2xl border border-[#E7E5E4] bg-[#FAF8F5] p-6 text-center">
          <FileText className="h-8 w-8 text-[#0F766E] opacity-75" />
          <p className="text-xs font-bold text-[#57534E]">
            In-app preview is only available for Google Drive files. Open this link in a new tab:
          </p>
          <a
            href={attachment.externalUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0F766E] px-4 py-2 text-xs font-extrabold text-white hover:bg-[#115E59]"
          >
            <span>Open External Link</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      )}
    </Modal>
  );
}
