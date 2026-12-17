import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const DEFAULT_CME_SLIDES_FOLDER_ID = '1oLPOSHiSUws3d1lqI3C9Vygn2Ul4YwCp';
const DEFAULT_CME_SHEET_ID = '1TkmF1oUR1mT2Zhdr9CwYlaMPljjdEY04w4jgENMh5a0';
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB

const ALLOWED_SLIDE_EXTENSIONS = new Map<string, string>([
  ['application/pdf', 'pdf'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
  ['application/vnd.ms-powerpoint', 'ppt'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

const EXT_TO_MIME = new Map<string, string>([
  ['pdf', 'application/pdf'],
  ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['ppt', 'application/vnd.ms-powerpoint'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
]);

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mac: 3,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  mei: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  ogos: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  okt: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
  dis: 12,
};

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

function sanitizeSegment(raw: string, maxLen = 50): string {
  const withoutControl = Array.from(raw, (ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch)).join('');
  return withoutControl
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen);
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i] ?? '';
    const next = csvText[i + 1] ?? '';

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows;
}

function formatIsoDate(y: number, m: number, d: number): string | null {
  if (y < 2020 || y > 2050 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    return null;
  }
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseFlexibleDate(raw: string, fallbackYear?: number): string | null {
  const cleaned = raw
    .trim()
    .replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*[,\s]+/i, '')
    .replace(/\b(\d{1,2})(st|nd|rd|th)\b/gi, '$1')
    .trim();
  if (!cleaned) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = cleaned.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (isoMatch) {
    return formatIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY or D/M/YY
  const dmyMatch = cleaned.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    let year = Number(dmyMatch[3]);
    if (year < 100) year += 2000;
    return formatIsoDate(year, month, day);
  }

  // DD MMM YYYY or D Month YYYY (e.g. "15 Jun 2026" or "15-Jun-2026")
  const namedMatch = cleaned.match(/^(\d{1,2})[\s-]+([A-Za-z]+)[\s,-]+(\d{2,4})$/);
  if (namedMatch) {
    const day = Number(namedMatch[1]);
    const monthKey = (namedMatch[2] ?? '').toLowerCase();
    const month = MONTH_NAME_MAP[monthKey];
    let year = Number(namedMatch[3]);
    if (year < 100) year += 2000;
    if (month) return formatIsoDate(year, month, day);
  }

  // MMM DD, YYYY (e.g. "Jun 15, 2026")
  const mdyNamedMatch = cleaned.match(/^([A-Za-z]+)[\s-]+(\d{1,2})[\s,]+(\d{2,4})$/);
  if (mdyNamedMatch) {
    const monthKey = (mdyNamedMatch[1] ?? '').toLowerCase();
    const month = MONTH_NAME_MAP[monthKey];
    const day = Number(mdyNamedMatch[2]);
    let year = Number(mdyNamedMatch[3]);
    if (year < 100) year += 2000;
    if (month) return formatIsoDate(year, month, day);
  }

  // Day + month without year when fallbackYear is known (e.g. "15 Jun" or "15/06")
  if (fallbackYear) {
    const dmNamedMatch = cleaned.match(/^(\d{1,2})[\s-]+([A-Za-z]+)$/);
    if (dmNamedMatch) {
      const day = Number(dmNamedMatch[1]);
      const month = MONTH_NAME_MAP[(dmNamedMatch[2] ?? '').toLowerCase()];
      if (month) return formatIsoDate(fallbackYear, month, day);
    }

    const dmSlashMatch = cleaned.match(/^(\d{1,2})[-/](\d{1,2})$/);
    if (dmSlashMatch) {
      return formatIsoDate(fallbackYear, Number(dmSlashMatch[2]), Number(dmSlashMatch[1]));
    }
  }

  return null;
}

function parseProposedMonth(
  raw: string,
  fallbackYear: number,
): { month: number; year: number } | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;

  const directMonth = MONTH_NAME_MAP[s.replace(/[^a-z]/g, '')];
  if (directMonth) {
    return { month: directMonth, year: fallbackYear };
  }

  const monthYearMatch = s.match(/^([a-z]+)[\s/-]+(\d{2,4})$/);
  if (monthYearMatch) {
    const month = MONTH_NAME_MAP[(monthYearMatch[1] ?? '').toLowerCase()];
    let year = Number(monthYearMatch[2]);
    if (year < 100) year += 2000;
    if (month && year >= 2020 && year <= 2050) {
      return { month, year };
    }
  }

  const isoMonthMatch = s.match(/^(\d{4})[-/](\d{1,2})$/);
  if (isoMonthMatch) {
    const year = Number(isoMonthMatch[1]);
    const month = Number(isoMonthMatch[2]);
    if (year >= 2020 && year <= 2050 && month >= 1 && month <= 12) {
      return { month, year };
    }
  }

  const slashMonthYearMatch = s.match(/^(\d{1,2})[-/](\d{4})$/);
  if (slashMonthYearMatch) {
    const month = Number(slashMonthYearMatch[1]);
    const year = Number(slashMonthYearMatch[2]);
    if (year >= 2020 && year <= 2050 && month >= 1 && month <= 12) {
      return { month, year };
    }
  }

  return null;
}

function getCurrentMalaysiaYear(): number {
  const yearStr = new Date()
    .toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })
    .slice(0, 4);
  const parsed = Number(yearStr);
  return Number.isFinite(parsed) && parsed >= 2020 ? parsed : new Date().getFullYear();
}

function normalizePresenterForMatch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\bdr\.?\b/g, ' ')
    .replace(/\b(bin|binti|bt|a\/l|a\/p)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface StaffRow {
  id: number;
  roster_name: string;
  display_name: string;
}

function matchStaffMember(presenterRaw: string, staffList: StaffRow[]): StaffRow | null {
  const norm = normalizePresenterForMatch(presenterRaw);
  if (!norm) return null;

  for (const s of staffList) {
    if (
      normalizePresenterForMatch(s.roster_name) === norm ||
      normalizePresenterForMatch(s.display_name) === norm
    ) {
      return s;
    }
  }

  const tokens = norm.split(' ').filter((t) => t.length >= 3);
  for (const s of staffList) {
    const rNorm = normalizePresenterForMatch(s.roster_name);
    const dNorm = normalizePresenterForMatch(s.display_name);
    if (rNorm && tokens.includes(rNorm)) return s;
    if (dNorm && norm.length >= 4 && dNorm.includes(norm)) return s;
  }

  return null;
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
        .select('staff_group, staff_code')
        .eq('id', allowRow.staff_id)
        .maybeSingle();
      if (callerStaff) {
        callerStaffGroup = (callerStaff.staff_group ?? '').toUpperCase();
        callerStaffCode = (callerStaff.staff_code ?? '').toUpperCase();
      }
    }

    const isOwner = allowRow.role === 'owner';
    const isPtpoAdmin = callerStaffGroup.includes('PTPO') || callerStaffCode.startsWith('PTPO');
    const isAdmin = isOwner || isPtpoAdmin;

    const slidesFolderId =
      Deno.env.get('GOOGLE_DRIVE_CME_SLIDES_FOLDER_ID') || DEFAULT_CME_SLIDES_FOLDER_ID;
    const defaultSheetId = Deno.env.get('GOOGLE_DRIVE_CME_SHEET_ID') || DEFAULT_CME_SHEET_ID;

    const contentTypeHeader = (req.headers.get('content-type') || '').toLowerCase();

    // -------------------------------------------------------------------------
    // ACTION 1: Multipart Slide Upload -> PRESENTATION SLIDES folder
    // -------------------------------------------------------------------------
    if (contentTypeHeader.includes('multipart/form-data')) {
      const formData = await req.formData();
      const action = String(formData.get('action') ?? '');
      if (action !== 'upload_slide') {
        return jsonResponse({ error: 'Unsupported multipart action' }, 400);
      }

      const sessionId = Number(formData.get('sessionId'));
      const file = formData.get('file');
      if (!Number.isFinite(sessionId) || sessionId <= 0 || !(file instanceof File)) {
        return jsonResponse({ error: 'Missing valid sessionId or file' }, 400);
      }

      const { data: sessionRow, error: sessErr } = await supabase
        .from('cme_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();

      if (sessErr) throw sessErr;
      if (!sessionRow) {
        return jsonResponse({ error: 'CME session not found' }, 404);
      }

      const isPresenter = allowRow.staff_id != null && allowRow.staff_id === sessionRow.staff_id;
      if (!isAdmin && !isPresenter) {
        return jsonResponse({ error: 'Only the presenter or an admin can upload slides' }, 403);
      }

      const extFromName = file.name.split('.').pop()?.toLowerCase() ?? '';
      const resolvedMime = ALLOWED_SLIDE_EXTENSIONS.has(file.type)
        ? file.type
        : EXT_TO_MIME.get(extFromName) || '';
      const ext = ALLOWED_SLIDE_EXTENSIONS.get(resolvedMime);

      if (!ext) {
        return jsonResponse(
          { error: 'Unsupported slide format. Allowed: PDF, PPTX, PPT, JPG, PNG, WebP' },
          400,
        );
      }

      const fileBytes = new Uint8Array(await file.arrayBuffer());
      if (fileBytes.length === 0 || fileBytes.length > MAX_UPLOAD_BYTES) {
        return jsonResponse({ error: 'Slide file size must be between 1 byte and 15 MB' }, 400);
      }

      const datePrefix =
        sessionRow.real_date ||
        sessionRow.presentation_date ||
        (sessionRow.proposed_month
          ? `${sessionRow.schedule_year}-${String(sessionRow.proposed_month).padStart(2, '0')}`
          : String(sessionRow.schedule_year));
      const presenterSeg = sanitizeSegment(sessionRow.presenter_name, 30) || 'Presenter';
      const topicSeg =
        sanitizeSegment(sessionRow.cme_title, 45) ||
        sanitizeSegment(file.name.replace(/\.[^.]+$/, ''), 45) ||
        'CME_Slides';
      const finalFileName = `${datePrefix}_${presenterSeg}_${topicSeg}.${ext}`;
      const sha256 = await computeSha256Hex(fileBytes);

      const accessToken = await getGoogleAccessToken();

      const boundary = `ed_cme_${crypto.randomUUID()}`;
      const metadataPart = JSON.stringify({
        name: finalFileName,
        parents: [slidesFolderId],
        mimeType: resolvedMime,
        appProperties: {
          cme_session_id: String(sessionRow.id),
          presentation_date: datePrefix,
          sha256,
        },
      });

      const encoder = new TextEncoder();
      const part1 = encoder.encode(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n--${boundary}\r\nContent-Type: ${resolvedMime}\r\n\r\n`,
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

      // Best-effort trash previous uploaded slide if replaced
      if (sessionRow.slide_source === 'upload' && sessionRow.slide_drive_file_id) {
        try {
          await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(sessionRow.slide_drive_file_id)}?supportsAllDrives=true`,
            {
              method: 'PATCH',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ trashed: true }),
            },
          );
        } catch {
          // Ignore best-effort cleanup failure
        }
      }

      const webViewLink =
        (uploadJson.webViewLink as string | undefined) ||
        `https://drive.google.com/file/d/${uploadJson.id as string}/view`;

      const { data: updated, error: updErr } = await supabase
        .from('cme_sessions')
        .update({
          slide_source: 'upload',
          slide_file_name: finalFileName,
          slide_mime_type: resolvedMime,
          slide_size_bytes: fileBytes.length,
          slide_drive_file_id: uploadJson.id as string,
          slide_drive_parent_id: slidesFolderId,
          slide_url: webViewLink,
          slide_sha256: sha256,
          slide_uploaded_at: new Date().toISOString(),
        })
        .eq('id', sessionRow.id)
        .select()
        .single();

      if (updErr) throw updErr;
      return jsonResponse({ session: updated });
    }

    // -------------------------------------------------------------------------
    // JSON ACTIONS
    // -------------------------------------------------------------------------
    const body = (await req.json()) as {
      action: string;
      sessionId?: number;
      spreadsheetId?: string;
    };

    if (body.action === 'sync_sheet') {
      if (!isAdmin) {
        return jsonResponse({ error: 'Only admins can sync from the CME Google Sheet' }, 403);
      }

      const sheetId = body.spreadsheetId?.trim() || defaultSheetId;
      const accessToken = await getGoogleAccessToken();

      const exportRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(sheetId)}/export?mimeType=text%2Fcsv&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );

      if (!exportRes.ok) {
        const errText = await exportRes.text();
        throw new Error(`Failed to export CME Google Sheet (${exportRes.status}): ${errText}`);
      }

      const csvText = await exportRes.text();
      const rows = parseCsvRows(csvText);

      // Detect header row in first 15 rows
      let headerIdx = -1;
      let proposedDateCol = -1;
      let realDateCol = -1;
      let monthCol = -1;
      let presenterCol = -1;
      let titleCol = -1;
      let notesCol = -1;
      let statusCol = -1;

      for (let i = 0; i < Math.min(rows.length, 15); i++) {
        const r = rows[i] ?? [];
        const lower = r.map((c) => c.toLowerCase().trim());

        const rIdx = lower.findIndex(
          (c) =>
            c.includes('real date') ||
            c.includes('actual date') ||
            c.includes('date presented') ||
            c.includes('presented date') ||
            c.includes('tarikh sebenar') ||
            (c.includes('real') && (c.includes('date') || c === 'real')) ||
            (c.includes('actual') && c.includes('date')),
        );

        const dIdx = lower.findIndex(
          (c, idx) =>
            idx !== rIdx &&
            (c.includes('proposed') ||
              c.includes('scheduled date') ||
              c.includes('target date') ||
              c.includes('date') ||
              c.includes('tarikh')),
        );

        const mIdx = lower.findIndex(
          (c, idx) =>
            idx !== rIdx &&
            idx !== dIdx &&
            (c === 'month' ||
              c === 'bulan' ||
              c.includes('proposed month') ||
              c.includes('target month')),
        );

        const pIdx = lower.findIndex(
          (c) =>
            c.includes('presenter') ||
            c.includes('speaker') ||
            c.includes('name') ||
            c.includes('nama') ||
            c === 'mo' ||
            c.includes('medical officer'),
        );

        if (pIdx !== -1 && (dIdx !== -1 || mIdx !== -1 || rIdx !== -1)) {
          headerIdx = i;
          realDateCol = rIdx;
          proposedDateCol = dIdx;
          monthCol = mIdx;
          presenterCol = pIdx;
          titleCol = lower.findIndex(
            (c, idx) =>
              idx !== rIdx &&
              idx !== dIdx &&
              idx !== mIdx &&
              (c.includes('title') ||
                c.includes('topic') ||
                c.includes('tajuk') ||
                c === 'cme' ||
                c.includes('cme title')),
          );
          notesCol = lower.findIndex(
            (c) =>
              c.includes('comment') ||
              c.includes('note') ||
              c.includes('remark') ||
              c.includes('catatan') ||
              c.includes('venue'),
          );
          statusCol = lower.findIndex((c) => c.includes('status'));
          break;
        }
      }

      if (headerIdx === -1) {
        throw new Error(
          'Could not detect Date/Month & Presenter columns in the CME Google Sheet. Please check the header row.',
        );
      }

      // Detect default sheet year from title rows above header or parsed dates
      let defaultSheetYear = getCurrentMalaysiaYear();
      for (let i = 0; i <= headerIdx; i++) {
        const joined = (rows[i] ?? []).join(' ');
        const yearMatch = joined.match(/\b(202\d|203\d)\b/);
        if (yearMatch?.[1]) {
          defaultSheetYear = Number(yearMatch[1]);
          break;
        }
      }

      const yearCounts = new Map<number, number>();
      for (let i = headerIdx + 1; i < rows.length; i++) {
        const r = rows[i] ?? [];
        for (const colIdx of [proposedDateCol, realDateCol]) {
          if (colIdx < 0) continue;
          const parsed = parseFlexibleDate(r[colIdx] ?? '');
          if (parsed) {
            const yr = Number(parsed.slice(0, 4));
            yearCounts.set(yr, (yearCounts.get(yr) ?? 0) + 1);
          }
        }
      }
      if (yearCounts.size > 0) {
        let bestYear = defaultSheetYear;
        let bestCount = -1;
        for (const [yr, cnt] of yearCounts.entries()) {
          if (cnt > bestCount) {
            bestYear = yr;
            bestCount = cnt;
          }
        }
        defaultSheetYear = bestYear;
      }

      const [{ data: staffRows, error: staffErr }, { data: existingRows, error: existErr }] =
        await Promise.all([
          supabase.from('staff_directory').select('id, roster_name, display_name'),
          supabase
            .from('cme_sessions')
            .select(
              'id, schedule_year, presentation_date, proposed_month, real_date, staff_id, presenter_name, cme_title, notes, status, source_system',
            ),
        ]);

      if (staffErr) throw staffErr;
      if (existErr) throw existErr;

      const staffList = (staffRows ?? []) as StaffRow[];
      const existingList = existingRows ?? [];
      const matchedIds = new Set<number>();

      let imported = 0;
      let updated = 0;
      let skipped = 0;
      let totalParsed = 0;
      let lastSeenMonth: number | null = null;
      let lastSeenYear = defaultSheetYear;

      const JUNK_PRESENTERS = new Set([
        'total',
        'notes',
        'note',
        'catatan',
        'legend',
        'tbc',
        'tbd',
        'n/a',
        'nil',
        '-',
      ]);

      for (let i = headerIdx + 1; i < rows.length; i++) {
        const r = rows[i] ?? [];
        const rawProposed = proposedDateCol >= 0 ? (r[proposedDateCol] ?? '').trim() : '';
        const rawMonthCell = monthCol >= 0 ? (r[monthCol] ?? '').trim() : '';
        const rawRealDate = realDateCol >= 0 ? (r[realDateCol] ?? '').trim() : '';
        const rawPresenter = (r[presenterCol] ?? '').trim();
        const rawTitle = titleCol >= 0 ? (r[titleCol] ?? '').trim() : '';
        const rawNotes = notesCol >= 0 ? (r[notesCol] ?? '').trim() : '';
        const rawStatus = statusCol >= 0 ? (r[statusCol] ?? '').trim().toLowerCase() : '';

        if (!rawPresenter) {
          if (rawMonthCell) {
            const parsedMonthOnly = parseProposedMonth(rawMonthCell, defaultSheetYear);
            if (parsedMonthOnly) {
              lastSeenMonth = parsedMonthOnly.month;
              lastSeenYear = parsedMonthOnly.year;
            }
          }
          if (rawProposed || rawRealDate || rawTitle) skipped += 1;
          continue;
        }

        if (
          JUNK_PRESENTERS.has(rawPresenter.toLowerCase()) &&
          !rawTitle &&
          !rawProposed &&
          !rawRealDate
        ) {
          skipped += 1;
          continue;
        }

        const isoProposedDate = parseFlexibleDate(rawProposed, defaultSheetYear);
        let proposedMonth: number | null = null;
        let scheduleYear = defaultSheetYear;

        if (isoProposedDate) {
          scheduleYear = Number(isoProposedDate.slice(0, 4));
          proposedMonth = Number(isoProposedDate.slice(5, 7));
        } else if (rawProposed) {
          const parsedFromProposed = parseProposedMonth(rawProposed, defaultSheetYear);
          if (parsedFromProposed) {
            proposedMonth = parsedFromProposed.month;
            scheduleYear = parsedFromProposed.year;
          }
        }

        if (rawMonthCell) {
          const parsedMonthCol = parseProposedMonth(rawMonthCell, defaultSheetYear);
          if (parsedMonthCol) {
            lastSeenMonth = parsedMonthCol.month;
            lastSeenYear = parsedMonthCol.year;
            if (proposedMonth === null) {
              proposedMonth = parsedMonthCol.month;
              scheduleYear = parsedMonthCol.year;
            }
          }
        } else if (monthCol >= 0 && proposedMonth === null && lastSeenMonth !== null) {
          proposedMonth = lastSeenMonth;
          scheduleYear = lastSeenYear;
        }

        const realDate = rawRealDate ? parseFlexibleDate(rawRealDate, scheduleYear) : null;

        totalParsed += 1;
        const matchedStaff = matchStaffMember(rawPresenter, staffList);
        const normPresenter = normalizePresenterForMatch(rawPresenter);

        const samePresenterAndYear = existingList.filter(
          (e) =>
            !matchedIds.has(e.id) &&
            e.schedule_year === scheduleYear &&
            ((matchedStaff && e.staff_id === matchedStaff.id) ||
              normalizePresenterForMatch(e.presenter_name) === normPresenter),
        );

        const normTitle = rawTitle.toLowerCase().trim();
        const existing =
          (isoProposedDate
            ? samePresenterAndYear.find((e) => e.presentation_date === isoProposedDate)
            : undefined) ??
          (normTitle
            ? samePresenterAndYear.find((e) => e.cme_title.toLowerCase().trim() === normTitle)
            : undefined) ??
          (proposedMonth != null
            ? samePresenterAndYear.find((e) => e.proposed_month === proposedMonth)
            : undefined) ??
          samePresenterAndYear.find((e) => e.source_system === 'google_sheet');

        let resolvedStatus: 'scheduled' | 'completed' | 'postponed' | 'cancelled' = 'scheduled';
        if (realDate) {
          resolvedStatus = 'completed';
        } else if (rawStatus.includes('cancel')) {
          resolvedStatus = 'cancelled';
        } else if (rawStatus.includes('postpon')) {
          resolvedStatus = 'postponed';
        } else if (
          rawStatus.includes('complet') ||
          rawStatus.includes('done') ||
          rawStatus.includes('present')
        ) {
          resolvedStatus = 'completed';
        } else if (existing) {
          if (existing.status === 'cancelled' || existing.status === 'postponed') {
            resolvedStatus = existing.status;
          } else if (existing.real_date && !realDate) {
            resolvedStatus = 'scheduled';
          } else if (existing.status === 'completed') {
            resolvedStatus = 'completed';
          }
        }

        if (existing) {
          matchedIds.add(existing.id);
          const nextTitle = rawTitle || existing.cme_title;
          const nextNotes = rawNotes || existing.notes;
          const nextStaffId = matchedStaff?.id ?? existing.staff_id;
          const nextProposedDate = isoProposedDate ?? existing.presentation_date;
          const nextProposedMonth = proposedMonth ?? existing.proposed_month;
          const nextRealDate = realDate ?? null;

          if (
            nextTitle !== existing.cme_title ||
            nextNotes !== existing.notes ||
            nextStaffId !== existing.staff_id ||
            nextProposedDate !== existing.presentation_date ||
            nextProposedMonth !== existing.proposed_month ||
            nextRealDate !== existing.real_date ||
            resolvedStatus !== existing.status
          ) {
            const { error: updErr } = await supabase
              .from('cme_sessions')
              .update({
                presentation_date: nextProposedDate,
                proposed_month: nextProposedMonth,
                real_date: nextRealDate,
                cme_title: nextTitle.slice(0, 300),
                notes: nextNotes.slice(0, 1000),
                staff_id: nextStaffId,
                status: resolvedStatus,
              })
              .eq('id', existing.id);
            if (updErr) throw updErr;
            updated += 1;
          }
        } else {
          const { data: insertedRow, error: insErr } = await supabase
            .from('cme_sessions')
            .insert({
              schedule_year: scheduleYear,
              presentation_date: isoProposedDate,
              proposed_month: proposedMonth,
              real_date: realDate,
              staff_id: matchedStaff?.id ?? null,
              presenter_name: (matchedStaff?.display_name || rawPresenter).slice(0, 150),
              cme_title: rawTitle.slice(0, 300),
              notes: rawNotes.slice(0, 1000),
              status: resolvedStatus,
              source_system: 'google_sheet',
            })
            .select(
              'id, schedule_year, presentation_date, proposed_month, real_date, staff_id, presenter_name, cme_title, notes, status, source_system',
            )
            .single();

          if (insErr) throw insErr;
          if (insertedRow) {
            existingList.push(insertedRow);
            matchedIds.add(insertedRow.id);
          }
          imported += 1;
        }
      }

      return jsonResponse({ imported, updated, skipped, totalParsed });
    }

    if (body.action === 'list_drive_slides') {
      const accessToken = await getGoogleAccessToken();
      const q = `'${slidesFolderId}' in parents and trashed=false and mimeType!='application/vnd.google-apps.folder'`;
      const listRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&orderBy=modifiedTime%20desc&pageSize=100&fields=files(id,name,mimeType,size,webViewLink,modifiedTime)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      const listJson = await listRes.json();
      if (!listRes.ok) {
        throw new Error(`Failed to list PRESENTATION SLIDES folder: ${JSON.stringify(listJson)}`);
      }
      return jsonResponse({ files: listJson.files ?? [] });
    }

    if (body.action === 'preview_slide') {
      if (!body.sessionId) {
        return jsonResponse({ error: 'Missing sessionId' }, 400);
      }

      const { data: row, error: rowErr } = await supabase
        .from('cme_sessions')
        .select('id, slide_drive_file_id, slide_mime_type, slide_file_name')
        .eq('id', body.sessionId)
        .maybeSingle();

      if (rowErr) throw rowErr;
      if (!row || !row.slide_drive_file_id) {
        return jsonResponse({ error: 'Slide file not found in Google Drive' }, 404);
      }

      const accessToken = await getGoogleAccessToken();
      const mediaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(row.slide_drive_file_id)}?alt=media&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );

      if (!mediaRes.ok) {
        const errText = await mediaRes.text();
        throw new Error(`Drive slide fetch failed (${mediaRes.status}): ${errText}`);
      }

      const contentType =
        row.slide_mime_type || mediaRes.headers.get('Content-Type') || 'application/octet-stream';
      const bytes = await mediaRes.arrayBuffer();
      const safeName = (row.slide_file_name || 'cme-slides').replace(/"/g, '');

      return new Response(bytes, {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': contentType,
          'Content-Disposition': `inline; filename="${safeName}"`,
          'Cache-Control': 'private, max-age=300',
        },
      });
    }

    if (body.action === 'remove_slide') {
      if (!body.sessionId) {
        return jsonResponse({ error: 'Missing sessionId' }, 400);
      }

      const { data: row, error: rowErr } = await supabase
        .from('cme_sessions')
        .select('id, staff_id, slide_source, slide_drive_file_id')
        .eq('id', body.sessionId)
        .maybeSingle();

      if (rowErr) throw rowErr;
      if (!row) {
        return jsonResponse({ error: 'CME session not found' }, 404);
      }

      const isPresenter = allowRow.staff_id != null && allowRow.staff_id === row.staff_id;
      if (!isAdmin && !isPresenter) {
        return jsonResponse({ error: 'Only the presenter or an admin can remove slides' }, 403);
      }

      if (row.slide_source === 'upload' && row.slide_drive_file_id) {
        try {
          const accessToken = await getGoogleAccessToken();
          await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(row.slide_drive_file_id)}?supportsAllDrives=true`,
            {
              method: 'PATCH',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ trashed: true }),
            },
          );
        } catch {
          // Ignore best-effort Drive trash failure
        }
      }

      const { data: updated, error: updErr } = await supabase
        .from('cme_sessions')
        .update({
          slide_source: null,
          slide_file_name: null,
          slide_mime_type: null,
          slide_size_bytes: null,
          slide_drive_file_id: null,
          slide_drive_parent_id: null,
          slide_url: null,
          slide_sha256: null,
          slide_uploaded_at: null,
        })
        .eq('id', row.id)
        .select()
        .single();

      if (updErr) throw updErr;
      return jsonResponse({ session: updated });
    }

    return jsonResponse({ error: 'Unsupported action' }, 400);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'CME operation failed';
    return jsonResponse({ error: msg }, 500);
  }
});
