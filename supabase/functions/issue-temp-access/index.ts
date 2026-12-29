import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function generateTempPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = upper + lower + digits;

  const pick = (chars: string): string => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const val = buf[0] ?? 0;
    return chars.charAt(val % chars.length);
  };

  // Guarantee uppercase, lowercase, and digit in a readable ED-XXXX-XXXX format
  const part1 = [pick(upper), pick(lower), pick(digits), pick(all)];
  const part2 = [pick(lower), pick(upper), pick(digits), pick(all)];
  return `ED-${part1.join('')}-${part2.join('')}`;
}

interface IssueTempAccessBody {
  staffId?: number;
  tempEmail?: string;
}

Deno.serve(async (req: Request) => {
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
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      throw new Error('Missing SUPABASE_URL, SUPABASE_ANON_KEY, or SUPABASE_SERVICE_ROLE_KEY');
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: userErr,
    } = await userClient.auth.getUser();
    if (userErr || !user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const { data: callerAllowRow } = await userClient
      .from('allowed_users')
      .select('role, status')
      .eq('auth_user_id', user.id)
      .maybeSingle();

    if (!callerAllowRow || callerAllowRow.status !== 'active' || callerAllowRow.role !== 'owner') {
      return jsonResponse({ error: 'Owner permission required' }, 403);
    }

    const body = (await req.json()) as IssueTempAccessBody;
    const staffId = Number(body.staffId);
    if (!Number.isInteger(staffId) || staffId <= 0) {
      return jsonResponse({ error: 'Valid staffId is required' }, 400);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: staffRow, error: staffErr } = await adminClient
      .from('staff_directory')
      .select('id, staff_code, roster_name, display_name, active')
      .eq('id', staffId)
      .maybeSingle();

    if (staffErr) {
      throw new Error(staffErr.message);
    }
    if (!staffRow) {
      return jsonResponse({ error: 'Staff member not found' }, 404);
    }

    const { data: allowRows, error: allowErr } = await adminClient
      .from('allowed_users')
      .select('id, email, role, status, auth_user_id, staff_id')
      .eq('staff_id', staffId)
      .in('status', ['invited', 'active', 'suspended'])
      .order('id', { ascending: false })
      .limit(1);

    if (allowErr) {
      throw new Error(allowErr.message);
    }

    const allowedRow = allowRows && allowRows.length > 0 ? (allowRows[0] ?? null) : null;

    if (allowedRow?.role === 'owner') {
      return jsonResponse(
        { error: 'Temporary passwords cannot be issued for owner accounts.' },
        403,
      );
    }
    if (allowedRow?.status === 'suspended') {
      return jsonResponse(
        { error: 'This account is suspended. Reactivate it before issuing temporary access.' },
        400,
      );
    }

    const rawInputEmail = (body.tempEmail ?? '').trim().toLowerCase();
    const existingEmail = (allowedRow?.email ?? '').trim().toLowerCase();
    const slug =
      staffRow.staff_code
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || `staff-${staffId}`;
    const targetEmail = rawInputEmail || existingEmail || `${slug}@temp.edroster.local`;

    if (!targetEmail.includes('@') || targetEmail.startsWith('@') || targetEmail.endsWith('@')) {
      return jsonResponse({ error: 'Please provide a valid temporary email address.' }, 400);
    }
    if (targetEmail.endsWith('@upm.edu.my') || targetEmail.endsWith('.upm.edu.my')) {
      return jsonResponse(
        { error: 'This staff member already has a UPM email. They should sign in with Google.' },
        400,
      );
    }

    const { data: conflictingRow, error: conflictErr } = await adminClient
      .from('allowed_users')
      .select('id, staff_id')
      .ilike('email', targetEmail)
      .maybeSingle();

    if (conflictErr) {
      throw new Error(conflictErr.message);
    }
    if (conflictingRow && conflictingRow.staff_id !== staffId) {
      return jsonResponse(
        { error: 'That email is already assigned to another staff member.' },
        409,
      );
    }

    const tempPassword = generateTempPassword();

    const { error: createErr } = await adminClient.auth.admin.createUser({
      email: targetEmail,
      password: tempPassword,
      email_confirm: true,
    });

    if (createErr) {
      // Existing auth user: locate by bound auth_user_id or email and update password + confirm
      let targetAuthUserId: string | null =
        allowedRow?.auth_user_id && existingEmail === targetEmail ? allowedRow.auth_user_id : null;

      if (!targetAuthUserId) {
        const { data: listData, error: listErr } = await adminClient.auth.admin.listUsers({
          page: 1,
          perPage: 1000,
        });
        if (listErr) {
          throw new Error(listErr.message);
        }
        const matched = listData.users.find(
          (u) => (u.email ?? '').trim().toLowerCase() === targetEmail,
        );
        targetAuthUserId = matched?.id ?? null;
      }

      if (!targetAuthUserId) {
        throw new Error(createErr.message);
      }

      const { error: updateAuthErr } = await adminClient.auth.admin.updateUserById(
        targetAuthUserId,
        {
          password: tempPassword,
          email_confirm: true,
        },
      );
      if (updateAuthErr) {
        throw new Error(updateAuthErr.message);
      }
    }

    const nowIso = new Date().toISOString();

    if (allowedRow) {
      if (existingEmail !== targetEmail) {
        const { error: updAllowErr } = await adminClient
          .from('allowed_users')
          .update({
            email: targetEmail,
            auth_user_id: null,
            status: 'invited',
            activated_at: null,
            invited_at: nowIso,
            invited_by: user.id,
            updated_at: nowIso,
            updated_by: user.id,
          })
          .eq('id', allowedRow.id);
        if (updAllowErr) throw new Error(updAllowErr.message);

        const { error: updProfErr } = await adminClient
          .from('staff_profiles')
          .update({
            email: targetEmail,
            auth_user_id: null,
            updated_at: nowIso,
            updated_by: user.id,
          })
          .eq('staff_id', staffId);
        if (updProfErr) throw new Error(updProfErr.message);
      } else {
        const { error: updProfErr } = await adminClient
          .from('staff_profiles')
          .update({
            email: targetEmail,
            updated_at: nowIso,
            updated_by: user.id,
          })
          .eq('staff_id', staffId);
        if (updProfErr) throw new Error(updProfErr.message);
      }
    } else {
      const { error: insAllowErr } = await adminClient.from('allowed_users').insert({
        email: targetEmail,
        role: 'staff',
        status: 'invited',
        staff_id: staffId,
        invited_by: user.id,
        created_by: user.id,
        updated_by: user.id,
      });
      if (insAllowErr) throw new Error(insAllowErr.message);

      const { error: updProfErr } = await adminClient
        .from('staff_profiles')
        .update({
          email: targetEmail,
          auth_user_id: null,
          updated_at: nowIso,
          updated_by: user.id,
        })
        .eq('staff_id', staffId);
      if (updProfErr) throw new Error(updProfErr.message);
    }

    await adminClient.from('audit_events').insert({
      actor_auth_user_id: user.id,
      action: 'allowlist.temp_password_issued',
      entity_type: 'staff_directory',
      entity_id: String(staffId),
      after_summary: {
        staff_code: staffRow.staff_code,
        temp_email_domain: targetEmail.split('@')[1] ?? '',
      },
      reason: 'Owner issued temporary login credentials',
    });

    return jsonResponse({
      email: targetEmail,
      temporaryPassword: tempPassword,
      staffName: staffRow.display_name,
      staffCode: staffRow.staff_code,
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to issue temporary access' },
      500,
    );
  }
});
