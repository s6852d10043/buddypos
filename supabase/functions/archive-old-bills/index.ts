// supabase/functions/archive-old-bills/index.ts
// Data Retention & Bill Archiving Engine (Default: 6 Months):
// 1. Exports closed bills older than N months (default 6) into a UTF-8 BOM CSV file.
// 2. Uploads the CSV backup safely into private Cold Storage bucket `bill-archives`.
// 3. Atomically rolls up daily totals into `daily_sales_summaries` and purges raw archived rows.
// 4. Generates short-lived Signed Download URLs for Super Admin / Store Owner.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function formatBangkokTimestamp(iso: string | null | undefined): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', hour12: false });
  } catch {
    return String(iso);
  }
}

function subtractMonths(base: Date, months: number): Date {
  const d = new Date(base.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
      return jsonResponse({ ok: false, error: 'Supabase environment variables missing' }, 500);
    }

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' }, 401);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    const {
      data: { user },
      error: userErr,
    } = await userClient.auth.getUser();
    if (userErr || !user) {
      return jsonResponse({ ok: false, error: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' }, 401);
    }

    const { data: profileRow } = await adminClient
      .from('profiles')
      .select('id, role')
      .eq('id', user.id)
      .maybeSingle();

    const isSuperAdmin = profileRow?.role === 'super_admin';

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || 'preview').trim();
    const retentionMonths = Math.max(1, Math.min(60, Number(body?.retentionMonths) || 6));
    const restaurantId = body?.restaurantId ? String(body.restaurantId).trim() : null;

    // -------------------------------------------------------------
    // ACTION 1: DOWNLOAD SIGNED CSV FROM COLD STORAGE
    // -------------------------------------------------------------
    if (action === 'download') {
      const logId = String(body?.logId || '').trim();
      if (!logId) {
        return jsonResponse({ ok: false, error: 'กรุณาระบุ logId ของไฟล์สำรอง' }, 400);
      }

      const { data: logRow, error: logErr } = await adminClient
        .from('bill_archive_logs')
        .select('*')
        .eq('id', logId)
        .maybeSingle();

      if (logErr || !logRow) {
        return jsonResponse({ ok: false, error: 'ไม่พบประวัติไฟล์สำรองนี้' }, 404);
      }

      if (!isSuperAdmin) {
        if (!logRow.restaurant_id) {
          return jsonResponse({ ok: false, error: 'ไม่มีสิทธิ์ดาวน์โหลดไฟล์สำรองรวมทุกร้าน' }, 403);
        }
        const { data: restCheck } = await adminClient
          .from('restaurants')
          .select('owner_id')
          .eq('id', logRow.restaurant_id)
          .maybeSingle();
        if (!restCheck || restCheck.owner_id !== user.id) {
          return jsonResponse({ ok: false, error: 'ไม่มีสิทธิ์ดาวน์โหลดไฟล์สำรองของร้านนี้' }, 403);
        }
      }

      const { data: signedData, error: signErr } = await adminClient.storage
        .from('bill-archives')
        .createSignedUrl(logRow.csv_storage_path, 600);

      if (signErr || !signedData?.signedUrl) {
        return jsonResponse(
          { ok: false, error: signErr?.message || 'ไม่สามารถสร้างลิงก์ดาวน์โหลดไฟล์ CSV ได้' },
          500
        );
      }

      const fileName = String(logRow.csv_storage_path || '').split('/').pop() || 'buddypos_archive.csv';
      return jsonResponse({ ok: true, signedUrl: signedData.signedUrl, fileName });
    }

    // All preview & run_archive actions require Super Admin
    if (!isSuperAdmin) {
      return jsonResponse({ ok: false, error: 'เฉพาะ Super Admin เท่านั้นที่สามารถจัดการสำรองบิลได้' }, 403);
    }

    // -------------------------------------------------------------
    // ACTION 2: PREVIEW ELIGIBLE BILLS + ARCHIVE LOGS
    // -------------------------------------------------------------
    if (action === 'preview') {
      const { data: previewRes, error: prevErr } = await adminClient.rpc(
        'admin_preview_bill_archive',
        {
          p_retention_months: retentionMonths,
          p_restaurant_id: restaurantId,
        }
      );
      if (prevErr) throw prevErr;

      let logsQuery = adminClient
        .from('bill_archive_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(30);
      if (restaurantId) {
        logsQuery = logsQuery.eq('restaurant_id', restaurantId);
      }
      const { data: logsData } = await logsQuery;

      return jsonResponse({
        ok: true,
        preview: previewRes,
        logs: logsData || [],
      });
    }

    // -------------------------------------------------------------
    // ACTION 3: RUN ARCHIVE (Export CSV -> Cold Storage -> Daily Rollup -> Purge Raw Rows)
    // -------------------------------------------------------------
    if (action === 'run_archive') {
      const cutoffDateObj = subtractMonths(new Date(), retentionMonths);
      const cutoffIso = cutoffDateObj.toISOString();
      const cutoffBkkDate = new Date(cutoffDateObj.getTime() + 7 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);

      // Load restaurant name lookup map
      const { data: restRows } = await adminClient.from('restaurants').select('id, name');
      const restNameMap: Record<string, string> = {};
      (restRows || []).forEach((r: any) => {
        if (r?.id) restNameMap[r.id] = r.name || 'ร้านค้า';
      });
      const scopeStoreName = restaurantId ? restNameMap[restaurantId] || 'ร้านค้า' : 'ทุกร้านค้าในระบบ';

      // Fetch all eligible closed orders in pages of 500
      const eligibleOrders: any[] = [];
      const PAGE_SIZE = 500;
      for (let page = 0; page < 40; page++) {
        const from = page * PAGE_SIZE;
        const to = from + PAGE_SIZE - 1;
        let q = adminClient
          .from('orders')
          .select(`
            id,
            restaurant_id,
            table_id,
            order_type,
            queue_label,
            status,
            payment_method,
            subtotal,
            service_charge_amount,
            vat_amount,
            discount_amount,
            total_amount,
            customer_phone,
            customer_name,
            notes,
            refund_reason,
            created_at,
            paid_at,
            order_items (
              id,
              item_name,
              quantity,
              price_per_item,
              status,
              notes
            )
          `)
          .in('status', ['paid', 'cancelled', 'refunded'])
          .or(`paid_at.lt.${cutoffIso},and(paid_at.is.null,created_at.lt.${cutoffIso})`)
          .order('created_at', { ascending: true })
          .range(from, to);

        if (restaurantId) {
          q = q.eq('restaurant_id', restaurantId);
        }

        const { data: chunk, error: chunkErr } = await q;
        if (chunkErr) throw chunkErr;
        if (!chunk || chunk.length === 0) break;
        eligibleOrders.push(...chunk);
        if (chunk.length < PAGE_SIZE) break;
      }

      if (eligibleOrders.length === 0) {
        return jsonResponse({
          ok: true,
          archivedOrderCount: 0,
          archivedItemCount: 0,
          summarizedDays: 0,
          totalArchivedRevenue: 0,
          message: `ยังไม่มีบิลที่เก่ากว่า ${retentionMonths} เดือน (ก่อนวันที่ ${cutoffBkkDate}) ให้สำรองในขณะนี้`,
        });
      }

      // Build UTF-8 BOM CSV for Excel compatibility
      const headers = [
        'order_id',
        'restaurant_name',
        'restaurant_id',
        'timestamp_th',
        'status',
        'order_type',
        'table_or_queue',
        'payment_method',
        'subtotal',
        'service_charge',
        'vat',
        'discount',
        'total_amount',
        'customer_phone',
        'customer_name',
        'items_summary',
        'notes',
        'refund_reason',
      ];

      const csvLines: string[] = [headers.join(',')];
      for (const ord of eligibleOrders) {
        const itemsText = (Array.isArray(ord.order_items) ? ord.order_items : [])
          .map((it: any) => {
            const st = it.status === 'cancelled' ? ' [ยกเลิก]' : '';
            return `${it.item_name || 'เมนู'} x${it.quantity || 1} (฿${Math.round(Number(it.price_per_item) || 0)})${st}`;
          })
          .join(' | ');

        const tableOrQueue =
          ord.order_type === 'takeaway'
            ? ord.queue_label || 'สั่งกลับบ้าน'
            : ord.table_id
            ? `โต๊ะ ${ord.table_id}`
            : '-';

        const row = [
          ord.id,
          restNameMap[ord.restaurant_id] || '-',
          ord.restaurant_id || '',
          formatBangkokTimestamp(ord.paid_at || ord.created_at),
          ord.status || '',
          ord.order_type || 'dine_in',
          tableOrQueue,
          ord.payment_method || '',
          Math.round(Number(ord.subtotal) || 0),
          Math.round(Number(ord.service_charge_amount) || 0),
          Math.round(Number(ord.vat_amount) || 0),
          Math.round(Number(ord.discount_amount) || 0),
          Math.round(Number(ord.total_amount) || 0),
          ord.customer_phone || '',
          ord.customer_name || '',
          itemsText,
          ord.notes || '',
          ord.refund_reason || '',
        ];
        csvLines.push(row.map(escapeCsvCell).join(','));
      }

      const csvContent = '\uFEFF' + csvLines.join('\r\n');
      const csvBytes = new TextEncoder().encode(csvContent);
      const nowBkkMonth = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 7);
      const scopeSlug = restaurantId ? `store_${restaurantId.slice(0, 8)}` : 'all_stores';
      const fileName = `buddypos_bills_${scopeSlug}_before_${cutoffBkkDate}_${Date.now()}.csv`;
      const storagePath = `archives/${nowBkkMonth}/${fileName}`;

      // 1. Upload CSV safely to private Cold Storage bucket FIRST (abort if upload fails!)
      const { error: uploadErr } = await adminClient.storage
        .from('bill-archives')
        .upload(storagePath, csvBytes, {
          contentType: 'text/csv; charset=utf-8',
          upsert: false,
        });

      if (uploadErr) {
        console.error('Upload archive CSV error:', uploadErr);
        return jsonResponse(
          {
            ok: false,
            error: `อัปโหลดไฟล์สำรอง CSV ไม่สำเร็จ (ยกเลิกการลบข้อมูลเพื่อความปลอดภัย): ${uploadErr.message}`,
          },
          500
        );
      }

      // 2. Atomically roll up into daily_sales_summaries + delete archived raw rows + log audit entry
      const { data: finalRes, error: finalErr } = await adminClient.rpc(
        'service_finalize_bill_archive',
        {
          p_cutoff_ts: cutoffIso,
          p_retention_months: retentionMonths,
          p_restaurant_id: restaurantId,
          p_store_name: scopeStoreName,
          p_csv_path: storagePath,
          p_csv_size: csvBytes.byteLength,
          p_triggered_by: user.id,
        }
      );

      if (finalErr || !finalRes?.ok) {
        console.error('Finalize archive RPC error:', finalErr || finalRes);
        return jsonResponse(
          {
            ok: false,
            error: finalErr?.message || finalRes?.error || 'ไม่สามารถยุบบิลเป็นสรุปรายวันได้',
          },
          500
        );
      }

      const { data: signedData } = await adminClient.storage
        .from('bill-archives')
        .createSignedUrl(storagePath, 3600);

      return jsonResponse({
        ok: true,
        logId: finalRes.log_id,
        archivedOrderCount: finalRes.archived_order_count,
        archivedItemCount: finalRes.archived_item_count,
        summarizedDays: finalRes.summarized_days,
        totalArchivedRevenue: finalRes.total_archived_revenue,
        csvStoragePath: storagePath,
        csvSizeBytes: csvBytes.byteLength,
        fileName,
        signedUrl: signedData?.signedUrl || null,
        message: `สำรองบิล ${finalRes.archived_order_count} บิลเป็นไฟล์ CSV และเก็บยอดสรุปรายวัน (${finalRes.summarized_days} วัน) เรียบร้อยแล้ว`,
      });
    }

    return jsonResponse({ ok: false, error: 'Unknown action' }, 400);
  } catch (err: any) {
    console.error('archive-old-bills error:', err);
    return jsonResponse({ ok: false, error: err?.message || 'เกิดข้อผิดพลาดในการสำรองบิลเก่า' }, 500);
  }
});
