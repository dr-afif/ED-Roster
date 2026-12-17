import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const DEFAULT_COURSES_FOLDER_ID = '1rxhtGBqOIVRa6vEm7Q8habfGckGHfPZn';
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_MIME_TYPES = new Map<string, string>([
  ['application/pdf', 'pdf'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

type AttachmentType = 'letter' | 'certificate' | 'other';

interface UploadBody {
  action: 'upload';
  staffId: number;
  courseDate: string;
  attachmentType: AttachmentType;
  fileName: string;
  mimeType: string;
  fileBase64: string;
  courseTitle?: string;
}

interface PreviewBody {
  action: 'preview';
  attachmentId: number;
}

interface DeleteBody {
  action: 'delete';
  attachmentId: number;
}

type RequestBody = UploadBody | PreviewBody | DeleteBody;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function base64UrlEncode(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function getGoogleAccessToken(): Promise<string> {
  const refreshToken = Deno.env.get('GOOGLE_OAUTH_REFRESH_TOKEN');
  const clientId = Deno.env.get('GOOGLE_CLIENT_ID');
  const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET');

  if (refreshToken && clientId && clientSecret) {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.access_token) {
      throw new Error(
        `Google OAuth token exchange failed: ${json.error_description ?? res.status}`,
      );
    }
    return json.access_token as string;
  }

  const saJsonRaw = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON');
  if (!saJsonRaw) {
    throw new Error(
      'Missing Google Drive credentials (GOOGLE_SERVICE_ACCOUNT_JSON or OAuth secrets)',
    );
  }
  const sa = JSON.parse(saJsonRaw) as { client_email: string; private_key: string };
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    }),
  );
  const unsigned = `${header}.${claim}`;

  const pemBody = sa.private_key
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const keyBytes = Uint8Array.from(atob(pemBody), (c) => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBytes.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(unsigned),
  );
  const jwt = `${unsigned}.${base64UrlEncode(new Uint8Array(sigBuf))}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) {
    throw new Error(
      `Service account token exchange failed: ${json.error_description ?? res.status}`,
    );
  }
  return json.access_token as string;
}

async function findFolderByQuery(
  token: string,
  q: string,
): Promise<{ id: string; name: string } | null> {
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const listJson = await listRes.json();
  if (listRes.ok && Array.isArray(listJson.files) && listJson.files.length > 0) {
    const file = listJson.files[0] as { id: string; name: string };
    return { id: file.id, name: file.name };
  }
  return null;
}

async function renameFolderIfNeeded(
  token: string,
  existing: { id: string; name: string },
  targetName: string,
): Promise<string> {
  if (existing.name !== targetName) {
    await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existing.id)}?supportsAllDrives=true`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: targetName }),
      },
    );
  }
  return existing.id;
}

async function ensureFolder(
  token: string,
  parentId: string,
  folderName: string,
  altNames: string[] = [],
  appProperties?: Record<string, string>,
  renameIfDifferent = false,
): Promise<string> {
  if (appProperties?.staff_id) {
    const byPropQ = `'${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false and appProperties has { key='staff_id' and value='${appProperties.staff_id.replace(/'/g, "\\'")}' }`;
    const byProp = await findFolderByQuery(token, byPropQ);
    if (byProp) {
      return renameIfDifferent ? await renameFolderIfNeeded(token, byProp, folderName) : byProp.id;
    }
  }

  for (const candidate of [folderName, ...altNames]) {
    if (!candidate) continue;
    const q = `name='${candidate.replace(/'/g, "\\'")}' and '${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const existing = await findFolderByQuery(token, q);
    if (existing) {
      return renameIfDifferent
        ? await renameFolderIfNeeded(token, existing, folderName)
        : existing.id;
    }
  }

  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
        ...(appProperties ? { appProperties } : {}),
      }),
    },
  );
  const created = await createRes.json();
  if (!createRes.ok || !created.id) {
    throw new Error(`Failed to create Drive folder ${folderName}: ${JSON.stringify(created)}`);
  }
  return created.id as string;
}

function sanitizeSegment(raw: string, maxLen = 60): string {
  const withoutControl = Array.from(raw, (ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch)).join('');
  return withoutControl
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen);
}

function buildDeterministicFileName(params: {
  courseDate: string;
  attachmentType: AttachmentType;
  courseTitle?: string;
  originalFileName: string;
  ext: string;
}): string {
  const typeLabel =
    params.attachmentType === 'letter'
      ? 'Letter'
      : params.attachmentType === 'certificate'
        ? 'Cert'
        : 'Attachment';
  const baseFromTitle = params.courseTitle?.trim()
    ? sanitizeSegment(params.courseTitle.trim(), 50)
    : sanitizeSegment(params.originalFileName.replace(/\.[^.]+$/, ''), 50);
  const safeTitle = baseFromTitle || 'Course_Doc';
  return `${params.courseDate}_${typeLabel}_${safeTitle}.${params.ext}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ error: 'Missing Authorization header' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    if (!supabaseUrl || !supabaseAnonKey) {
      throw new Error('Missing SUPABASE_URL or SUPABASE_ANON_KEY');
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: userErr,
    } = await supabase.auth.getUser();
    if (userErr || !user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const { data: allowRow, error: allowErr } = await supabase
      .from('allowed_users')
      .select('role, status, staff_id')
      .eq('auth_user_id', user.id)
      .maybeSingle();

    if (allowErr || !allowRow || allowRow.status !== 'active') {
      return jsonResponse({ error: 'Active approved user required' }, 403);
    }

    let callerStaffGroup = '';
    let callerStaffCode = '';
    if (allowRow.staff_id != null) {
      const { data: callerStaff } = await supabase
        .from('staff_directory')
        .select('staff_group, staff_code, active')
        .eq('id', allowRow.staff_id)
        .maybeSingle();
      if (callerStaff) {
        callerStaffGroup = (callerStaff.staff_group ?? '').toUpperCase();
        callerStaffCode = (callerStaff.staff_code ?? '').toUpperCase();
      }
    }

    const isOwner = allowRow.role === 'owner';
    const isPtpoAdmin = callerStaffGroup.includes('PTPO') || callerStaffCode.startsWith('PTPO');
    const isEp =
      callerStaffGroup.startsWith('EP') ||
      callerStaffGroup.includes('PHYSICIAN') ||
      callerStaffCode.startsWith('EP-');
    const canManageAll = isOwner || isPtpoAdmin;

    const body = (await req.json()) as RequestBody;
    const baseFolderId =
      Deno.env.get('GOOGLE_DRIVE_COURSES_FOLDER_ID') || DEFAULT_COURSES_FOLDER_ID;

    if (body.action === 'upload') {
      if (isEp && !canManageAll) {
        return jsonResponse({ error: 'Emergency Physicians have read-only access' }, 403);
      }
      if (!canManageAll && allowRow.staff_id !== body.staffId) {
        return jsonResponse({ error: 'You may only upload attachments to your own courses' }, 403);
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.courseDate)) {
        return jsonResponse({ error: 'Invalid courseDate format (expected YYYY-MM-DD)' }, 400);
      }
      if (!['letter', 'certificate', 'other'].includes(body.attachmentType)) {
        return jsonResponse({ error: 'Invalid attachmentType' }, 400);
      }

      const ext = ALLOWED_MIME_TYPES.get(body.mimeType);
      if (!ext) {
        return jsonResponse({ error: 'Unsupported file type. Allowed: PDF, JPEG, PNG, WebP' }, 400);
      }
      if (!body.fileName?.trim() || !body.fileBase64) {
        return jsonResponse({ error: 'Missing fileName or fileBase64' }, 400);
      }

      const fileBytes = Uint8Array.from(atob(body.fileBase64), (c) => c.charCodeAt(0));
      if (fileBytes.length === 0 || fileBytes.length > MAX_UPLOAD_BYTES) {
        return jsonResponse({ error: 'File size must be between 1 byte and 10 MB' }, 400);
      }

      const { data: targetStaff, error: staffErr } = await supabase
        .from('staff_directory')
        .select('id, staff_code, roster_name, display_name')
        .eq('id', body.staffId)
        .maybeSingle();

      if (staffErr || !targetStaff) {
        return jsonResponse({ error: 'Target staff member not found' }, 404);
      }

      const accessToken = await getGoogleAccessToken();

      // Ensure hierarchy: Base ("COURSES ATTENDED BY STAFF") -> "MO" -> "<Full Name>"
      const moRootFolderId = await ensureFolder(accessToken, baseFolderId, 'MO', ['MOs']);
      const moFolderLabel = (
        targetStaff.display_name ||
        targetStaff.roster_name ||
        `Staff-${targetStaff.id}`
      ).trim();
      const legacyFolderLabel = [
        targetStaff.staff_code,
        targetStaff.roster_name || targetStaff.display_name,
      ]
        .filter(Boolean)
        .join(' - ');
      const moFolderId = await ensureFolder(
        accessToken,
        moRootFolderId,
        moFolderLabel,
        legacyFolderLabel && legacyFolderLabel !== moFolderLabel ? [legacyFolderLabel] : [],
        {
          staff_id: String(targetStaff.id),
          staff_code: targetStaff.staff_code ?? '',
        },
        true,
      );

      const sha256 = await computeSha256Hex(fileBytes);
      const finalFileName = buildDeterministicFileName({
        courseDate: body.courseDate,
        attachmentType: body.attachmentType,
        courseTitle: body.courseTitle,
        originalFileName: body.fileName,
        ext,
      });

      const boundary = `ed_course_${crypto.randomUUID()}`;
      const metadataPart = JSON.stringify({
        name: finalFileName,
        parents: [moFolderId],
        mimeType: body.mimeType,
        appProperties: {
          staff_id: String(targetStaff.id),
          course_date: body.courseDate,
          attachment_type: body.attachmentType,
          sha256,
        },
      });

      const encoder = new TextEncoder();
      const part1 = encoder.encode(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n--${boundary}\r\nContent-Type: ${body.mimeType}\r\n\r\n`,
      );
      const part3 = encoder.encode(`\r\n--${boundary}--`);
      const multipartBody = new Uint8Array(part1.length + fileBytes.length + part3.length);
      multipartBody.set(part1, 0);
      multipartBody.set(fileBytes, part1.length);
      multipartBody.set(part3, part1.length + fileBytes.length);

      const uploadRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType,size,webViewLink',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body: multipartBody,
        },
      );
      const uploadJson = await uploadRes.json();
      if (!uploadRes.ok || !uploadJson.id) {
        throw new Error(`Google Drive upload failed: ${JSON.stringify(uploadJson)}`);
      }

      const webViewLink =
        (uploadJson.webViewLink as string | undefined) ||
        `https://drive.google.com/file/d/${uploadJson.id as string}/view`;

      const { data: inserted, error: insertErr } = await supabase
        .from('mo_course_attachments')
        .insert({
          staff_id: targetStaff.id,
          course_date: body.courseDate,
          attachment_type: body.attachmentType,
          source_type: 'upload',
          file_name: finalFileName,
          mime_type: body.mimeType,
          size_bytes: fileBytes.length,
          drive_file_id: uploadJson.id as string,
          drive_parent_id: moFolderId,
          external_url: webViewLink,
          sha256,
        })
        .select()
        .single();

      if (insertErr) throw insertErr;

      return jsonResponse({
        attachment: inserted,
        driveFileId: uploadJson.id,
        driveParentId: moFolderId,
        webViewLink,
      });
    }

    if (body.action === 'preview') {
      const { data: row, error: rowErr } = await supabase
        .from('mo_course_attachments')
        .select('id, drive_file_id, mime_type, file_name')
        .eq('id', body.attachmentId)
        .maybeSingle();

      if (rowErr) throw rowErr;
      if (!row || !row.drive_file_id) {
        return jsonResponse({ error: 'Attachment not found or not stored in Drive' }, 404);
      }

      const accessToken = await getGoogleAccessToken();
      const mediaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(row.drive_file_id)}?alt=media&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );

      if (!mediaRes.ok) {
        const errText = await mediaRes.text();
        throw new Error(`Drive preview fetch failed (${mediaRes.status}): ${errText}`);
      }

      const contentType =
        row.mime_type || mediaRes.headers.get('Content-Type') || 'application/octet-stream';
      const bytes = await mediaRes.arrayBuffer();

      return new Response(bytes, {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': contentType,
          'Content-Disposition': `inline; filename="${row.file_name.replace(/"/g, '')}"`,
          'Cache-Control': 'private, max-age=300',
        },
      });
    }

    if (body.action === 'delete') {
      const { data: row, error: rowErr } = await supabase
        .from('mo_course_attachments')
        .select('id, staff_id, source_type, drive_file_id')
        .eq('id', body.attachmentId)
        .maybeSingle();

      if (rowErr) throw rowErr;
      if (!row) {
        return jsonResponse({ error: 'Attachment not found' }, 404);
      }
      if (isEp && !canManageAll) {
        return jsonResponse({ error: 'Emergency Physicians have read-only access' }, 403);
      }
      if (!canManageAll && allowRow.staff_id !== row.staff_id) {
        return jsonResponse({ error: 'You may only delete your own attachments' }, 403);
      }

      if (row.source_type === 'upload' && row.drive_file_id) {
        try {
          const accessToken = await getGoogleAccessToken();
          await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(row.drive_file_id)}?supportsAllDrives=true`,
            {
              method: 'PATCH',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ trashed: true }),
            },
          );
        } catch (driveErr) {
          console.warn('Best-effort Drive trash failed:', driveErr);
        }
      }

      const { error: delErr } = await supabase
        .from('mo_course_attachments')
        .delete()
        .eq('id', row.id);

      if (delErr) throw delErr;
      return jsonResponse({ deleted: true, id: row.id });
    }

    return jsonResponse({ error: 'Unsupported action' }, 400);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Course attachment operation failed';
    return jsonResponse({ error: msg }, 500);
  }
});
