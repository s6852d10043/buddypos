// supabase/functions/delete-owner-account/index.ts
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

    if (!supabaseUrl || !serviceKey) {
      return jsonRes({ ok: false, error: 'ระบบเซิร์ฟเวอร์ยังตั้งค่าไม่สมบูรณ์' }, 500);
    }

    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return jsonRes({ ok: false, error: 'ไม่พบข้อมูลยืนยันตัวตน กรุณาเข้าสู่ระบบใหม่อีกครั้ง' }, 401);
    }

    const body = await req.json().catch(() => ({}));
    const confirmText = String(body?.confirmText || '').trim().toLowerCase();
    if (confirmText !== 'delete') {
      return jsonRes({ ok: false, error: 'กรุณาพิมพ์คำว่า delete เพื่อยืนยันการลบบัญชี' }, 400);
    }

    const admin = createClient(supabaseUrl, serviceKey);

    // ตรวจสอบตัวตนผู้เรียกจาก JWT โดยตรง (ห้ามรับ userId จาก client)
    const { data: userData, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userData?.user?.id) {
      return jsonRes({ ok: false, error: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่แล้วลองอีกครั้ง' }, 401);
    }

    const userId = userData.user.id;

    // 1. ลบร้านค้าทั้งหมดของเจ้าของบัญชีนี้ (ตารางลูกจะ cascade ตามโครงสร้างฐานข้อมูล)
    const { error: deleteStoresErr } = await admin
      .from('restaurants')
      .delete()
      .eq('owner_id', userId);

    if (deleteStoresErr) {
      console.error('delete restaurants error:', deleteStoresErr);
      return jsonRes({ ok: false, error: 'ไม่สามารถลบข้อมูลร้านค้าของบัญชีนี้ได้' }, 500);
    }

    // 2. ลบบัญชีผู้ใช้ออกจาก Supabase Auth
    const { error: deleteUserErr } = await admin.auth.admin.deleteUser(userId);
    if (deleteUserErr) {
      console.error('deleteUser error:', deleteUserErr);
      return jsonRes({ ok: false, error: 'ไม่สามารถลบบัญชีผู้ใช้ได้ กรุณาติดต่อผู้พัฒนา' }, 500);
    }

    return jsonRes({
      ok: true,
      message: 'ลบบัญชีเจ้าของร้านและข้อมูลร้านค้าทั้งหมดเรียบร้อยแล้ว',
    });
  } catch (err) {
    console.error('delete-owner-account error:', err);
    return jsonRes({ ok: false, error: 'เกิดข้อผิดพลาดในการลบบัญชี' }, 500);
  }
});
