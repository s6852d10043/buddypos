// supabase/functions/line-webhook/index.ts
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-line-signature',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

async function verifyLineSignature(bodyText: string, signature: string, channelSecret: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(channelSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(bodyText));
  const computed = btoa(String.fromCharCode(...new Uint8Array(sigBuf)));
  return computed === signature;
}

async function replyLineText(replyToken: string, text: string, accessToken: string) {
  await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      replyToken,
      messages: [{ type: 'text', text }],
    }),
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const channelSecret = Deno.env.get('LINE_CHANNEL_SECRET') || '';
    const accessToken = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN') || '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

    const rawBody = await req.text();

    if (channelSecret) {
      const signature = req.headers.get('x-line-signature') || '';
      const valid = await verifyLineSignature(rawBody, signature, channelSecret);
      if (!valid) {
        return new Response('Invalid signature', { status: 401 });
      }
    }

    const payload = JSON.parse(rawBody || '{}');
    const events = Array.isArray(payload?.events) ? payload.events : [];
    const admin = createClient(supabaseUrl, serviceKey);

    for (const ev of events) {
      if (ev?.type === 'follow' && ev?.replyToken && accessToken) {
        await replyLineText(
          ev.replyToken,
          'ยินดีต้อนรับสู่ BuddyPOS!\n\n• สำหรับเจ้าของร้าน:\nสามารถพิมพ์ข้อความสอบถาม แจ้งปัญหา หรือติดต่อแอดมินผ่านแชทนี้ได้โดยตรงครับ\n\n• สำหรับพนักงาน:\nหากต้องการผูกบัญชีรับรหัส OTP เปลี่ยนรหัสผ่าน กรุณาพิมพ์เฉพาะเบอร์โทรศัพท์ 10 หลักที่ลงทะเบียนไว้กับเจ้าของร้าน (เช่น 0812345678) ส่งมาในแชทนี้ครับ',
          accessToken
        );
        continue;
      }

      if (ev?.type !== 'message' || ev?.message?.type !== 'text') continue;

      const userId = ev?.source?.userId;
      const replyToken = ev?.replyToken;
      const text = String(ev?.message?.text || '').trim();
      const digits = text.replace(/[^0-9]/g, '');

      if (!userId || !replyToken) continue;

      // ตอบกลับอัตโนมัติเฉพาะข้อความที่เป็นเบอร์โทรศัพท์ล้วนๆ (เช่น 0812345678 หรือ 081-234-5678)
      // ข้อความสนทนาทั่วไป (เช่น เจ้าของร้านทักหาแอดมิน) บอทจะเงียบไว้เพื่อให้แอดมินตอบเองได้
      const isPhoneOnlyMessage = /^[0-9\s\-()]+$/.test(text);
      if (!isPhoneOnlyMessage || digits.length < 9 || digits.length > 10 || !digits.startsWith('0')) {
        continue;
      }

      const { data: matches, error } = await admin
        .from('staff_accounts')
        .select('id, display_name, username, is_active, line_user_id')
        .eq('phone', digits)
        .eq('is_active', true);

      if (error || !matches || matches.length === 0) {
        if (accessToken) {
          await replyLineText(
            replyToken,
            `ไม่พบบัญชีพนักงานที่ลงทะเบียนด้วยเบอร์ ${digits} ในระบบ\n• หากคุณเป็นพนักงาน กรุณาตรวจสอบเบอร์โทรกับเจ้าของร้านอีกครั้งครับ\n• หากคุณเป็นเจ้าของร้านที่กำลังติดต่อแอดมิน สามารถรอแอดมินตอบกลับได้เลยครับ`,
            accessToken
          );
        }
        continue;
      }

      // ป้องกันการเขียนทับ line_user_id ของพนักงานที่ผูก LINE อื่นไว้อยู่แล้ว (ป้องกันการแย่งรับ OTP)
      const linkable = matches.filter((m) => !m.line_user_id || m.line_user_id === userId);
      const alreadyLinkedOther = matches.filter((m) => m.line_user_id && m.line_user_id !== userId);

      if (linkable.length === 0 && alreadyLinkedOther.length > 0) {
        if (accessToken) {
          await replyLineText(
            replyToken,
            `เบอร์ ${digits} ถูกผูกกับบัญชี LINE อื่นไว้แล้วครับ\n\nเพื่อความปลอดภัย หากคุณเปลี่ยนเครื่องหรือเปลี่ยนบัญชี LINE กรุณาแจ้งเจ้าของร้านให้กด "ปลดผูก LINE" ในหน้าจัดการพนักงานก่อน แล้วค่อยส่งเบอร์มาใหม่อีกครั้งครับ`,
            accessToken
          );
        }
        continue;
      }

      const ids = linkable.map((m) => m.id);
      await admin
        .from('staff_accounts')
        .update({
          line_user_id: userId,
          line_linked_at: new Date().toISOString(),
        })
        .in('id', ids);

      const names = linkable.map((m) => `${m.display_name} (@${m.username})`).join(', ');
      if (accessToken) {
        await replyLineText(
          replyToken,
          `ผูกบัญชี LINE สำเร็จแล้ว!\nบัญชี: ${names}\n\nต่อไปนี้คุณสามารถกดขอรหัส OTP 6 หลักผ่านแอป BuddyPOS เพื่อเปลี่ยนรหัสผ่านได้ทันทีครับ`,
          accessToken
        );
      }
    }

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('line-webhook error:', err);
    return new Response(JSON.stringify({ ok: false }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
