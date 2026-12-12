// supabase/functions/staff-line-otp/index.ts
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonRes(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function sha256Hex(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateSecureOtp6() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

// ตัวนับความพยายามกรอก OTP ผิดในหน่วยความจำ (ป้องกันการเดารหัสซ้ำ)
const failedOtpAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_OTP_ATTEMPTS = 5;
const OTP_COOLDOWN_MS = 60 * 1000;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const lineAccessToken = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN') || '';

    const admin = createClient(supabaseUrl, serviceKey);
    const body = await req.json();

    const action = String(body?.action || '').trim();
    const cleanStoreCode = String(body?.storeCode || '').trim().toUpperCase();
    const cleanUsername = String(body?.username || '').trim().toLowerCase();
    const cleanPhone = String(body?.phone || '').replace(/[^0-9]/g, '');

    if (!cleanStoreCode || !cleanUsername || cleanPhone.length < 9) {
      return jsonRes({
        ok: false,
        error: 'กรุณากรอกรหัสร้าน, Username และเบอร์โทรศัพท์ให้ครบถ้วน',
      });
    }

    // ค้นหาร้านค้าจาก store_code
    const { data: store, error: storeErr } = await admin
      .from('restaurants')
      .select('id, name')
      .ilike('store_code', cleanStoreCode)
      .maybeSingle();

    if (storeErr || !store) {
      return jsonRes({ ok: false, error: 'ไม่พบรหัสร้านค้านี้ในระบบ' });
    }

    // ค้นหาบัญชีพนักงานที่ตรงกับ ร้าน + Username + เบอร์โทร
    const { data: staff, error: staffErr } = await admin
      .from('staff_accounts')
      .select('id, display_name, username, phone, line_user_id, is_active')
      .eq('restaurant_id', store.id)
      .eq('username', cleanUsername)
      .maybeSingle();

    if (staffErr || !staff) {
      return jsonRes({ ok: false, error: 'ไม่พบบัญชีพนักงานนี้ในร้านค้า' });
    }

    if (!staff.is_active) {
      return jsonRes({ ok: false, error: 'บัญชีพนักงานนี้ถูกปิดใช้งานชั่วคราว กรุณาติดต่อเจ้าของร้าน' });
    }

    const savedPhone = String(staff.phone || '').replace(/[^0-9]/g, '');
    if (!savedPhone || savedPhone !== cleanPhone) {
      return jsonRes({ ok: false, error: 'เบอร์โทรศัพท์ไม่ตรงกับที่ลงทะเบียนไว้กับเจ้าของร้าน' });
    }

    if (action === 'request') {
      if (!staff.line_user_id) {
        return jsonRes({
          ok: false,
          error:
            'บัญชีพนักงานนี้ยังไม่ได้ผูก LINE กรุณาเพิ่มเพื่อน LINE OA ของระบบ แล้วพิมพ์เบอร์โทรศัพท์ของคุณส่งในแชทก่อนขอรับรหัส OTP',
        });
      }

      if (!lineAccessToken) {
        return jsonRes({
          ok: false,
          error: 'ระบบยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ใน Supabase Secrets',
        });
      }

      // ตรวจสอบ Cooldown 60 วินาที ป้องกันการกดขอ OTP รัวๆ
      const { data: recentOtp } = await admin
        .from('staff_otp_codes')
        .select('created_at')
        .eq('staff_account_id', staff.id)
        .is('used_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (recentOtp?.created_at) {
        const elapsed = Date.now() - new Date(recentOtp.created_at).getTime();
        if (elapsed >= 0 && elapsed < OTP_COOLDOWN_MS) {
          const waitSec = Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000);
          return jsonRes({
            ok: false,
            error: `กรุณารอ ${waitSec} วินาทีก่อนขอรหัส OTP ใหม่อีกครั้ง`,
          });
        }
      }

      const otpCode = generateSecureOtp6();
      const otpHash = await sha256Hex(`${staff.id}:${otpCode}`);
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      failedOtpAttempts.delete(staff.id);

      // ลบ OTP เก่าที่ยังไม่ใช้ของพนักงานคนนี้
      await admin
        .from('staff_otp_codes')
        .delete()
        .eq('staff_account_id', staff.id)
        .is('used_at', null);

      const { error: insertErr } = await admin.from('staff_otp_codes').insert([
        {
          staff_account_id: staff.id,
          otp_hash: otpHash,
          expires_at: expiresAt,
        },
      ]);
      if (insertErr) throw insertErr;

      // ส่งรหัส OTP 6 หลักเข้า LINE พนักงาน
      const pushRes = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${lineAccessToken}`,
        },
        body: JSON.stringify({
          to: staff.line_user_id,
          messages: [
            {
              type: 'text',
              text: `รหัส OTP เปลี่ยนรหัสผ่าน BuddyPOS\nร้าน: ${store.name}\nบัญชี: ${staff.display_name} (@${staff.username})\n\nรหัสยืนยัน: ${otpCode}\n(รหัสมีอายุ 5 นาที ห้ามบอกรหัสนี้กับผู้อื่น)`,
            },
          ],
        }),
      });

      if (!pushRes.ok) {
        const errText = await pushRes.text();
        console.error('LINE Push API error:', pushRes.status, errText);
        return jsonRes({
          ok: false,
          error: 'ไม่สามารถส่งข้อความเข้า LINE ได้ กรุณาตรวจสอบว่าไม่ได้บล็อก LINE OA ของระบบ',
        });
      }

      return jsonRes({
        ok: true,
        message: 'ส่งรหัส OTP 6 หลักไปที่แชท LINE ของคุณเรียบร้อยแล้ว (มีอายุ 5 นาที)',
      });
    }

    if (action === 'verify_and_reset') {
      const otpInput = String(body?.otp || '').replace(/[^0-9]/g, '');
      const newPassword = String(body?.newPassword || '');

      if (otpInput.length !== 6) {
        return jsonRes({ ok: false, error: 'กรุณากรอกรหัส OTP 6 หลักให้ครบถ้วน' });
      }
      if (newPassword.length < 4 || newPassword.length > 20) {
        return jsonRes({ ok: false, error: 'รหัสผ่านใหม่ต้องมีความยาว 4–20 ตัวอักษร' });
      }

      const attemptState = failedOtpAttempts.get(staff.id);
      if (attemptState && attemptState.resetAt > Date.now() && attemptState.count >= MAX_OTP_ATTEMPTS) {
        return jsonRes({
          ok: false,
          error: 'คุณกรอกรหัส OTP ผิดเกินกำหนด กรุณากดขอรหัส OTP ใหม่',
        });
      }

      const expectedHash = await sha256Hex(`${staff.id}:${otpInput}`);
      const { data: otpRow, error: otpErr } = await admin
        .from('staff_otp_codes')
        .select('id, expires_at, used_at')
        .eq('staff_account_id', staff.id)
        .eq('otp_hash', expectedHash)
        .is('used_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (otpErr || !otpRow) {
        const nextCount =
          attemptState && attemptState.resetAt > Date.now() ? attemptState.count + 1 : 1;
        failedOtpAttempts.set(staff.id, {
          count: nextCount,
          resetAt: Date.now() + 5 * 60 * 1000,
        });
        if (nextCount >= MAX_OTP_ATTEMPTS) {
          // ยกเลิก OTP ที่ยังไม่ใช้ทันทีเมื่อเดาผิดครบ 5 ครั้ง
          await admin
            .from('staff_otp_codes')
            .delete()
            .eq('staff_account_id', staff.id)
            .is('used_at', null);
          return jsonRes({
            ok: false,
            error: 'กรอกรหัส OTP ผิดครบ 5 ครั้ง ระบบได้ยกเลิกรหัสเดิมแล้ว กรุณากดขอรหัสใหม่',
          });
        }
        return jsonRes({
          ok: false,
          error: `รหัส OTP ไม่ถูกต้อง (เหลือสิทธิ์ลองอีก ${MAX_OTP_ATTEMPTS - nextCount} ครั้ง)`,
        });
      }

      failedOtpAttempts.delete(staff.id);

      if (new Date(otpRow.expires_at).getTime() < Date.now()) {
        return jsonRes({ ok: false, error: 'รหัส OTP หมดอายุแล้ว กรุณากดขอรหัสใหม่' });
      }

      // ทำเครื่องหมายว่าใช้ OTP แล้ว
      await admin
        .from('staff_otp_codes')
        .update({ used_at: new Date().toISOString() })
        .eq('id', otpRow.id);

      // อัปเดตรหัสผ่านใหม่แบบ bcrypt
      const { error: resetErr } = await admin.rpc('server_reset_staff_password', {
        p_staff_id: staff.id,
        p_new_password: newPassword,
      });

      if (resetErr) {
        console.error('server_reset_staff_password error:', resetErr);
        return jsonRes({ ok: false, error: 'ไม่สามารถบันทึกรหัสผ่านใหม่ได้' });
      }

      return jsonRes({
        ok: true,
        message: 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว สามารถใช้รหัสผ่านใหม่เข้าสู่ระบบได้ทันที',
      });
    }

    return jsonRes({ ok: false, error: 'คำสั่งไม่ถูกต้อง' });
  } catch (err) {
    console.error('staff-line-otp error:', err);
    return jsonRes({ ok: false, error: 'เกิดข้อผิดพลาดในระบบ LINE OTP' });
  }
});
