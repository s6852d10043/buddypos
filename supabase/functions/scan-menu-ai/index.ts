// supabase/functions/scan-menu-ai/index.ts
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const VALID_CATEGORIES = ['อาหารจานหลัก', 'ทานเล่น', 'เครื่องดื่ม', 'ของหวาน', 'อื่น ๆ'];
const MONTHLY_SCAN_LIMIT = 10;

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function makeId(prefix: string, idx: number) {
  return `${prefix}_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
}

const PROTEIN_SUFFIXES = [
  'รวมมิตร',
  'หมูกรอบ',
  'หมูสับ',
  'หมูชิ้น',
  'หมูเด้ง',
  'หมูยอ',
  'ปลาหมึก',
  'ไข่เยี่ยวม้า',
  'ไข่เค็ม',
  'ทะเล',
  'กุ้ง',
  'เนื้อ',
  'หมู',
  'ไก่',
  'ปู',
  'ปลา',
  'เป็ด',
];

function extractBaseAndProtein(name: string): { base: string; protein: string } {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  for (const suffix of PROTEIN_SUFFIXES) {
    if (clean.endsWith(suffix) && clean.length > suffix.length + 2) {
      const base = clean.slice(0, clean.length - suffix.length).trim();
      if (base.length >= 3) {
        return { base, protein: suffix };
      }
    }
  }
  return { base: clean, protein: '' };
}

function mergeVariantMenus(items: any[]) {
  if (!Array.isArray(items) || items.length <= 1) return items;

  const buckets = new Map<string, any[]>();
  const order: string[] = [];

  for (const it of items) {
    const { base, protein } = extractBaseAndProtein(it.name);
    const key = `${it.category}::${base}`;
    if (!buckets.has(key)) {
      buckets.set(key, []);
      order.push(key);
    }
    buckets.get(key)!.push({ ...it, _base: base, _protein: protein });
  }

  const merged: any[] = [];
  for (const key of order) {
    const group = buckets.get(key)!;
    // รวมเฉพาะกลุ่มที่มีมากกว่า 1 รายการ และมีอย่างน้อย 1 รายการที่ระบุวัตถุดิบต่อท้าย
    const hasProteinVariant = group.some((x) => x._protein);
    if (group.length <= 1 || !hasProteinVariant) {
      for (const x of group) {
        const { _base, _protein, ...rest } = x;
        merged.push(rest);
      }
      continue;
    }

    const baseName = group[0]._base;
    const minPrice = Math.min(...group.map((x) => Number(x.price) || 0));
    const choicesMap = new Map<string, number>();

    for (const x of group) {
      const label = x._protein || 'ปกติ';
      const delta = Math.max(0, Math.round(((Number(x.price) || 0) - minPrice) * 100) / 100);
      if (!choicesMap.has(label) || delta < choicesMap.get(label)!) {
        choicesMap.set(label, delta);
      }
    }

    const ingredientGroup = {
      id: makeId('grp_ing', merged.length),
      name: 'วัตถุดิบ',
      type: 'single',
      required: true,
      choices: Array.from(choicesMap.entries()).map(([label, delta], idx) => ({
        id: makeId(`ch_ing_${merged.length}`, idx),
        name: label,
        price_delta: delta,
      })),
    };

    const existingGroups = Array.isArray(group[0].option_groups)
      ? group[0].option_groups.filter((g: any) => String(g?.name || '').trim() !== 'วัตถุดิบ')
      : [];

    const { _base, _protein, ...firstClean } = group[0];
    merged.push({
      ...firstClean,
      name: baseName,
      price: minPrice,
      option_groups: [ingredientGroup, ...existingGroups],
    });
  }

  return merged;
}

function normalizeItems(rawItems: unknown[]) {
  if (!Array.isArray(rawItems)) return [];

  const normalized = rawItems
    .map((item: any, itemIdx: number) => {
      const name = String(item?.name || '').trim();
      if (!name) return null;

      const rawPrice = Number(item?.price);
      const price = Number.isFinite(rawPrice) && rawPrice >= 0 ? Math.round(rawPrice * 100) / 100 : 0;

      const rawCategory = String(item?.category || '').trim();
      const category = VALID_CATEGORIES.includes(rawCategory) ? rawCategory : 'อาหารจานหลัก';

      const rawGroups = Array.isArray(item?.option_groups) ? item.option_groups : [];
      const option_groups = rawGroups
        .map((grp: any, grpIdx: number) => {
          const groupName = String(grp?.name || '').trim();
          const rawChoices = Array.isArray(grp?.choices) ? grp.choices : [];
          const choices = rawChoices
            .map((ch: any, chIdx: number) => {
              const choiceName = String(ch?.name || '').trim();
              if (!choiceName) return null;
              const delta = Number(ch?.price_delta);
              return {
                id: makeId(`ch_${itemIdx}_${grpIdx}`, chIdx),
                name: choiceName,
                price_delta: Number.isFinite(delta) ? Math.round(delta * 100) / 100 : 0,
              };
            })
            .filter(Boolean);

          if (!groupName || choices.length === 0) return null;
          const type = grp?.type === 'multiple' ? 'multiple' : 'single';
          return {
            id: makeId(`grp_${itemIdx}`, grpIdx),
            name: groupName,
            type,
            required: Boolean(grp?.required ?? (type === 'single')),
            choices,
          };
        })
        .filter(Boolean);

      return {
        tempId: makeId('scan', itemIdx),
        name,
        price,
        category,
        option_groups,
        selected: true,
      };
    })
    .filter(Boolean);

  return mergeVariantMenus(normalized);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }

  try {
    const geminiApiKey = Deno.env.get('GEMINI_API_KEY');
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!geminiApiKey) {
      return jsonResponse(
        { ok: false, error: 'ยังไม่ได้ตั้งค่า GEMINI_API_KEY ใน Supabase Secrets' },
        500
      );
    }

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
      return jsonResponse({ ok: false, error: 'ไม่สามารถยืนยันตัวตนผู้ใช้ได้' }, 401);
    }

    const body = await req.json();
    const restaurantId = String(body?.restaurantId || '').trim();
    const images = Array.isArray(body?.images) ? body.images : [];

    if (!restaurantId) {
      return jsonResponse({ ok: false, error: 'ไม่พบรหัสร้านค้า' }, 400);
    }

    if (images.length === 0 || images.length > 3) {
      return jsonResponse(
        { ok: false, error: 'กรุณาเลือกรูปภาพใบเมนู 1 ถึง 3 รูปต่อครั้ง' },
        400
      );
    }

    // ตรวจสอบความเป็นเจ้าของร้าน
    const { data: store, error: storeErr } = await adminClient
      .from('restaurants')
      .select('id, owner_id')
      .eq('id', restaurantId)
      .maybeSingle();

    if (storeErr || !store || store.owner_id !== user.id) {
      return jsonResponse({ ok: false, error: 'คุณไม่มีสิทธิ์สแกนเมนูของร้านนี้' }, 403);
    }

    // เช็กโควตาเดือนนี้ก่อนเรียก Gemini
    const { data: quotaCheck, error: quotaErr } = await adminClient.rpc('get_ai_scan_quota', {
      p_restaurant_id: restaurantId,
    });

    if (quotaErr) {
      return jsonResponse({ ok: false, error: 'ไม่สามารถตรวจสอบโควตาการสแกนได้' }, 500);
    }

    if ((quotaCheck?.remaining ?? 0) <= 0) {
      return jsonResponse(
        {
          ok: false,
          error: `ใช้สิทธิ์สแกนใบเมนูด้วย AI ครบ ${MONTHLY_SCAN_LIMIT} ครั้งในเดือนนี้แล้ว`,
          quota: quotaCheck,
        },
        429
      );
    }

    const imageParts = images
      .map((img: any) => {
        const cleanBase64 = String(img?.base64 || '')
          .replace(/^data:[^;]+;base64,/, '')
          .trim();
        const mimeType = String(img?.mimeType || 'image/jpeg').trim();
        if (!cleanBase64) return null;
        return {
          inline_data: {
            mime_type: mimeType,
            data: cleanBase64,
          },
        };
      })
      .filter(Boolean);

    if (imageParts.length === 0) {
      return jsonResponse({ ok: false, error: 'ไม่พบข้อมูลรูปภาพที่ถูกต้อง' }, 400);
    }

    const systemPrompt = `คุณคือผู้เชี่ยวชาญในการอ่านใบเมนูร้านอาหารไทยและนานาชาติจากรูปภาพ เพื่อนำเข้าระบบ POS
หน้าที่ของคุณคืออ่านรายการอาหารและเครื่องดื่มทั้งหมดจากรูปภาพที่แนบมา (1-3 รูป) แล้วส่งกลับเป็น JSON ตามรูปแบบที่กำหนดเท่านั้น

กฎสำคัญ:
1. "name": ชื่อเมนูอาหาร/เครื่องดื่มที่อ่านได้ (ห้ามใส่หัวข้อหมวดหมู่ เช่น "เมนูแนะนำ" หรือ "เครื่องดื่ม" เป็นชื่อเมนู)
2. "price": ราคาพื้นฐาน (Base Price) เป็นตัวเลข (เช่น 60 หรือ 0 ถ้าราคาไม่ชัดเจน/ตามน้ำหนัก)
3. "category": เลือกให้ตรงกับ 1 ใน 5 ค่านี้เท่านั้น -> "อาหารจานหลัก", "ทานเล่น", "เครื่องดื่ม", "ของหวาน", "อื่น ๆ"
4. "option_groups": อ่านตัวเลือกเสริม/วัตถุดิบ/ขนาด/ระดับความเผ็ด/เนื้อสัตว์/ท็อปปิ้ง/ร้อน-เย็น-ปั่น ที่ปรากฏจริงในใบเมนูของเมนูนั้น
   - สำหรับหมวด "อาหารจานหลัก": ให้ใส่กลุ่ม "ขนาด" (ธรรมดา +0 / พิเศษ +10 หรือตามราคาจริงในใบเมนู) และกลุ่ม "รูปแบบการทาน" (ทานที่ร้าน +0 / สั่งกลับบ้าน +0) พร้อมกลุ่ม "วัตถุดิบ" หากในใบเมนูระบุเนื้อสัตว์หลายแบบ เช่น หมู/ไก่/ทะเล
   - สำหรับหมวด "เครื่องดื่ม": ให้ใส่กลุ่ม "ขนาดแก้ว" เช่น M / L (หรือ S / M / L หรือ ร้อน / เย็น / ปั่น ตามใบเมนู) ไม่ต้องใส่ ธรรมดา/พิเศษ แบบอาหารจานหลัก
   - ถ้าเมนูมีเลือกเนื้อสัตว์ในเมนูเดียวกัน เช่น "กะเพรา หมู 50 / ไก่ 50 / ทะเล 70" ให้ตั้ง price = 50 และสร้าง option_group "วัตถุดิบ" ที่มี price_delta = 0, 0, 20
   - **สำคัญมาก (รวมเมนูที่ต่างกันแค่วัตถุดิบ/เนื้อสัตว์ หรือ ร้อน-เย็น-ปั่น):** แม้ในใบเมนูจะเขียนแยกคนละบรรทัด เช่น "ข้าวผัด 50" กับ "ข้าวผัดทะเล 75" หรือ "ข้าวผัดกะเพราไก่ 55" กับ "ข้าวผัดกะเพราหมู 55" ให้ **รวมเป็น 1 เมนูหลัก** (เช่น "ข้าวผัด" price=50 ใส่กลุ่ม "วัตถุดิบ": ปกติ +0 / ทะเล +25, และ "ข้าวผัดกะเพรา" price=55 ใส่กลุ่ม "วัตถุดิบ": ไก่ +0 / หมู +0) ห้ามแยกเป็นหลายเมนูซ้ำกัน
   - ถ้าเป็นท็อปปิ้งที่เลือกเพิ่มได้หลายอย่าง ให้ใช้ "type": "multiple", "required": false
   - ถ้าไม่มีตัวเลือกเสริม ให้ส่ง "option_groups": []

ส่งกลับเป็น JSON Object รูปแบบเดียวเท่านั้น:
{
  "items": [
    {
      "name": "ชื่อเมนู",
      "price": 60,
      "category": "อาหารจานหลัก",
      "option_groups": [
        {
          "name": "ชื่อกลุ่มตัวเลือก",
          "type": "single",
          "required": true,
          "choices": [
            { "name": "ชื่อตัวเลือก", "price_delta": 0 }
          ]
        }
      ]
    }
  ]
}`;

    const requestPayload = JSON.stringify({
      contents: [
        {
          parts: [{ text: systemPrompt }, ...imageParts],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.1,
      },
    });

    const candidateModels = [
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-flash-lite-latest',
      'gemini-flash-latest',
    ];

    const tryGeminiModel = async (modelName: string) => {
      const cleanModel = modelName.replace(/^models\//, '');
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:generateContent?key=${geminiApiKey}`;
      return await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestPayload,
      });
    };

    const retryableStatuses = new Set([404, 429, 500, 502, 503, 504]);
    let geminiRes: Response | null = null;
    let lastErrText = '';
    let lastStatus = 502;

    for (const modelName of candidateModels) {
      const res = await tryGeminiModel(modelName);
      if (res.ok) {
        geminiRes = res;
        break;
      }
      lastStatus = res.status;
      lastErrText = await res.text();
      console.error(`Gemini API error (${modelName}):`, res.status, lastErrText);
      if (!retryableStatuses.has(res.status)) {
        break;
      }
    }

    // ถ้าทุกรุ่นด้านบนไม่พร้อมใช้งาน ให้ดึงรายชื่อโมเดลที่รองรับภาพจริงจาก API (ข้าม tts/audio/deprecated)
    if (!geminiRes && retryableStatuses.has(lastStatus)) {
      try {
        const listRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models?key=${geminiApiKey}`
        );
        if (listRes.ok) {
          const listJson = await listRes.json();
          const tried = new Set(candidateModels.map((m) => m.replace(/^models\//, '')));
          const excludedKeywords = ['tts', 'audio', 'embedding', 'imagen', 'veo', 'aqa', 'gemini-2.5-flash'];
          const available = (listJson?.models || []).filter((m: any) => {
            const rawName = String(m?.name || '').replace(/^models\//, '');
            const lower = rawName.toLowerCase();
            return (
              Array.isArray(m?.supportedGenerationMethods) &&
              m.supportedGenerationMethods.includes('generateContent') &&
              (lower.includes('flash') || lower.includes('pro')) &&
              !excludedKeywords.some((kw) => lower.includes(kw)) &&
              !tried.has(rawName)
            );
          });
          for (const m of available.slice(0, 5)) {
            const res = await tryGeminiModel(String(m.name));
            if (res.ok) {
              geminiRes = res;
              break;
            }
            lastStatus = res.status;
            lastErrText = await res.text();
            console.error(`Gemini API fallback error (${m.name}):`, res.status, lastErrText);
          }
        }
      } catch (listErr) {
        console.error('Gemini ListModels fallback error:', listErr);
      }
    }

    // ลองซ้ำ 1 ครั้งหลังรอ 1.5 วินาที เผื่อ 503 ชั่วคราว
    if (!geminiRes && lastStatus === 503) {
      await new Promise((r) => setTimeout(r, 1500));
      const retryRes = await tryGeminiModel('gemini-3.5-flash-lite');
      if (retryRes.ok) {
        geminiRes = retryRes;
      } else {
        lastStatus = retryRes.status;
        lastErrText = await retryRes.text();
        console.error('Gemini API final retry error:', retryRes.status, lastErrText);
      }
    }

    if (!geminiRes || !geminiRes.ok) {
      const friendlyMsg =
        lastStatus === 503 || lastStatus === 429
          ? 'เซิร์ฟเวอร์ Google Gemini กำลังมีผู้ใช้งานหนาแน่นชั่วคราว กรุณารอสักครู่แล้วกดลองสแกนใหม่อีกครั้ง'
          : `Gemini API ตอบกลับผิดพลาด (${lastStatus}) กรุณาลองใหม่อีกครั้ง`;
      return jsonResponse({ ok: false, error: friendlyMsg }, 200);
    }

    const geminiJson = await geminiRes.json();
    const rawText = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';

    let parsed: any = {};
    try {
      const cleanedText = rawText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
      parsed = JSON.parse(cleanedText);
    } catch (parseErr) {
      console.error('Parse Gemini JSON error:', rawText);
      return jsonResponse(
        { ok: false, error: 'AI อ่านข้อมูลไม่สมบูรณ์ กรุณาลองถ่ายให้ชัดขึ้นแล้วสแกนใหม่' },
        502
      );
    }

    const items = normalizeItems(parsed?.items || []);
    if (items.length === 0) {
      return jsonResponse(
        { ok: false, error: 'ไม่พบรายการเมนูในรูปภาพที่แนบมา กรุณาลองเลือกรูปที่ชัดเจนขึ้น' },
        422
      );
    }

    // หักโควตาหลังจากอ่านเมนูสำเร็จเท่านั้น
    const { data: updatedQuota } = await adminClient.rpc('consume_ai_scan_quota', {
      p_restaurant_id: restaurantId,
      p_limit: MONTHLY_SCAN_LIMIT,
    });

    return jsonResponse({
      ok: true,
      items,
      quota: updatedQuota || quotaCheck,
    });
  } catch (err) {
    console.error('scan-menu-ai unexpected error:', err);
    return jsonResponse({ ok: false, error: 'เกิดข้อผิดพลาดภายในระบบสแกนเมนู' }, 500);
  }
});
