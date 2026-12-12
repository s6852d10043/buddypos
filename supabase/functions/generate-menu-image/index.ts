// supabase/functions/generate-menu-image/index.ts
// Free Studio-Quality Thai Menu AI Image Generator (v4):
// 1. Translates Thai menu names into concrete visual English dish descriptions
//    (via free Gemini text model + built-in Thai visual dish dictionary backup)
// 2. Locks commercial studio framing: ENTIRE white plate / white bowl / clear cup
//    centered completely inside frame with clean pure-white studio background margin.
// 3. Generates via Cloudflare Workers AI (FLUX.1-schnell, num_steps: 6) -> HF -> Pollinations -> Wikimedia
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const USER_AGENT = 'BuddyPOS/1.0 (https://buddypos.app; support@buddypos.app)';

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hashString(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

// Concrete visual descriptions for common Thai dishes & drinks (backup if Gemini is slow)
const VISUAL_THAI_DISH_MAP: Array<[RegExp, { vessel: string; visual: string; keyword: string }]> = [
  [/แกงส้ม/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'tangy bright orange-red Thai sour curry soup with whole peeled orange shrimp and green vegetable pieces',
    keyword: 'Kaeng som Thai sour soup',
  }],
  [/ต้มยำ/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'spicy creamy red-orange Thai Tom Yum soup with whole orange shrimp, straw mushrooms, lemongrass, kaffir lime leaves, and fresh cilantro',
    keyword: 'Tom yum kung',
  }],
  [/ต้มจืด|แกงจืด/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'clear golden Thai broth soup with soft yellow egg tofu slices, seasoned minced pork balls, napa cabbage, and green scallions',
    keyword: 'Thai clear soup tofu',
  }],
  [/พะแนง/, {
    vessel: 'round white ceramic plate',
    visual: 'rich thick creamy orange-red Thai Panang curry with tender sliced pork, shredded kaffir lime leaves, and red chili strips served beside steamed white jasmine rice',
    keyword: 'Phanaeng curry rice',
  }],
  [/แกงเขียวหวาน/, {
    vessel: 'round white ceramic bowl',
    visual: 'creamy pale-green Thai green curry with tender chicken slices, green Thai eggplants, sweet basil leaves, and red chili slices',
    keyword: 'Thai green curry',
  }],
  [/กะเพรา|กระเพรา/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai stir-fried minced meat with dark green holy basil leaves, red chili slices, and savory brown glaze served beside a dome of white jasmine rice and a crispy-edged fried egg',
    keyword: 'Pad krapow',
  }],
  [/ไข่เจียว/, {
    vessel: 'round white ceramic plate',
    visual: 'fluffy golden-brown crispy Thai-style omelette with minced pork and chopped scallions laid over steamed white jasmine rice with sliced cucumber on the side',
    keyword: 'Thai omelette rice',
  }],
  [/ข้าวผัดทะเล|ข้าวผัดกุ้ง/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai seafood fried rice with jasmine rice, pink cooked shrimp, squid rings, scrambled egg, green onion, tomato wedge, cucumber slices, and a lime wedge',
    keyword: 'Thai seafood fried rice',
  }],
  [/ข้าวผัด/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai fried rice with golden jasmine rice, scrambled egg, diced pork, chopped green scallions, sliced cucumbers, and a fresh lime wedge on the side',
    keyword: 'Thai fried rice',
  }],
  [/ผัดไทย/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai Pad Thai stir-fried flat rice noodles in tamarind sauce with shrimp, tofu cubes, bean sprouts, chives, crushed peanuts, and a lime wedge',
    keyword: 'Pad thai',
  }],
  [/ผัดซีอิ๊ว/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai Pad See Ew stir-fried wide flat rice noodles coated in dark soy sauce with sliced pork, Chinese broccoli, and scrambled egg',
    keyword: 'Pad see ew',
  }],
  [/ทอดกระเทียม|กระเทียมพริกไทย/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai crispy garlic pepper stir-fried pork topped with golden fried garlic bits served beside steamed white jasmine rice and sliced cucumbers',
    keyword: 'Thai garlic pork rice',
  }],
  [/ผัดพริกแกง/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai red curry paste stir-fried pork with crisp green yardlong beans and kaffir lime leaf strips served beside steamed white jasmine rice',
    keyword: 'Phat phrik khing',
  }],
  [/คะน้าหมูกรอบ/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai stir-fried crispy golden pork belly with bright green Chinese kale and sliced red chilies in glossy oyster sauce served beside white jasmine rice',
    keyword: 'Crispy pork belly kale',
  }],
  [/ไก่ทอด/, {
    vessel: 'round white ceramic plate',
    visual: 'crispy golden-brown Thai fried chicken pieces served beside steamed white jasmine rice and sliced cucumbers',
    keyword: 'Thai fried chicken rice',
  }],
  [/ชาไทย|ชาเย็น|ชานม/, {
    vessel: 'tall clear glass',
    visual: 'creamy vibrant orange-amber Thai iced milk tea over ice cubes with a rich white milk layer swirled on top',
    keyword: 'Thai iced tea',
  }],
  [/ชาเขียว|มัทฉะ/, {
    vessel: 'tall clear glass',
    visual: 'layered emerald green iced matcha green tea latte over ice cubes with creamy white milk',
    keyword: 'Iced green tea latte',
  }],
  [/โกโก้|ช็อกโกแลต/, {
    vessel: 'tall clear glass',
    visual: 'rich dark iced chocolate cocoa drink over ice cubes with creamy milk swirl',
    keyword: 'Iced chocolate drink',
  }],
  [/กาแฟ|อเมริกาโน่|ลาเต้|เอสเปรสโซ่|คาปูชิโน่/, {
    vessel: 'tall clear glass',
    visual: 'refreshing iced coffee with rich brown espresso layered over cold milk and ice cubes',
    keyword: 'Iced coffee glass',
  }],
];

function inferDefaultVessel(menuName: string, category: string): string {
  if (category === 'เครื่องดื่ม' || /ชา|กาแฟ|โกโก้|น้ำ|โซดา|ปั่น|นม|ลาเต้|อเมริกาโน่/.test(menuName)) {
    return 'single tall clear glass';
  }
  if (/แกง|ต้ม|ซุป|ก๋วยเตี๋ยว|บะหมี่|สุกี้|โจ๊ก|ข้าวต้ม|เย็นตาโฟ/.test(menuName)) {
    return 'round white ceramic soup bowl';
  }
  return 'round white ceramic plate';
}

function buildStudioPrompt(vessel: string, visualDescription: string): string {
  return (
    `Commercial studio menu product photography of ${visualDescription}, served in a ${vessel}. ` +
    `Centered full-view composition showing the ENTIRE ${vessel} completely inside the frame with generous clean pure white background margin on all four sides, never cropped, not zoomed in. ` +
    `45-degree elevated angle, bright soft diffused studio lighting, subtle soft natural shadow directly beneath the ${vessel}, vibrant appetizing realistic food textures, crisp focus. ` +
    `Pure clean solid white studio background, minimalist, no text, no labels, no watermark, no hands, no cutlery, no extra props.`
  );
}

// Use free Gemini text model to translate Thai menu name into accurate visual English ingredients
async function buildAccurateVisualPrompt(
  geminiApiKey: string,
  menuName: string,
  category: string
): Promise<{ prompt: string; searchKeyword: string }> {
  // Check built-in visual map first for instant fallback reference
  let mappedFallback: { vessel: string; visual: string; keyword: string } | null = null;
  for (const [regex, info] of VISUAL_THAI_DISH_MAP) {
    if (regex.test(menuName)) {
      mappedFallback = info;
      break;
    }
  }

  const defaultVessel = mappedFallback?.vessel || inferDefaultVessel(menuName, category);

  if (geminiApiKey) {
    const modelsToTry = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-flash-latest'];
    const instruction = `You are a Thai culinary food-photography art director.
Describe the EXACT visual appearance and visible ingredients of this Thai restaurant menu item in concrete English so an AI image generator draws the EXACT right dish (never use untranslated Thai words).
Menu name: "${menuName}"
Category: "${category}"
Rules:
- "vessel": choose one: "round white ceramic plate", "round white ceramic soup bowl", "tall clear glass", or "small white dessert bowl"
- "visual": 1 concise English sentence describing the exact colors, food pieces, rice/noodles/broth/ice, and garnish as served in Thailand.
- "keyword": 2-4 word English name of the dish.
Return ONLY valid JSON: {"vessel":"...","visual":"...","keyword":"..."}`;

    for (const model of modelsToTry) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          geminiApiKey
        )}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: instruction }] }],
            generationConfig: { temperature: 0.15, maxOutputTokens: 180 },
          }),
        });
        if (!resp.ok) continue;
        const data = await resp.json();
        const raw = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
        const match = raw.match(/\{[\s\S]*\}/);
        if (!match) continue;
        const parsed = JSON.parse(match[0]);
        const vessel = String(parsed?.vessel || '').trim() || defaultVessel;
        const visual = String(parsed?.visual || '').trim();
        const keyword = String(parsed?.keyword || '').trim() || mappedFallback?.keyword || 'Thai food dish';
        if (visual.length >= 12) {
          return {
            prompt: buildStudioPrompt(vessel, visual),
            searchKeyword: keyword,
          };
        }
      } catch {
        // try next model
      }
    }
  }

  if (mappedFallback) {
    return {
      prompt: buildStudioPrompt(mappedFallback.vessel, mappedFallback.visual),
      searchKeyword: mappedFallback.keyword,
    };
  }

  return {
    prompt: buildStudioPrompt(
      defaultVessel,
      `authentic freshly cooked Thai restaurant dish (${category})`
    ),
    searchKeyword: 'Thai food dish',
  };
}

// Provider 1: Cloudflare Workers AI (FREE 10,000 neurons/day, FLUX.1-schnell, 6 steps for crispness)
async function tryCloudflareFlux(
  accountId: string,
  apiToken: string,
  prompt: string
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  if (!accountId || !apiToken) return null;
  try {
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      accountId
    )}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt, num_steps: 6 }),
    });
    if (!resp.ok) {
      console.warn('Cloudflare Workers AI failed:', resp.status, (await resp.text()).slice(0, 180));
      return null;
    }
    const contentType = resp.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await resp.json();
      const b64 = data?.result?.image;
      if (b64) {
        return { bytes: base64ToUint8Array(String(b64)), contentType: 'image/jpeg' };
      }
      return null;
    }
    const buf = await resp.arrayBuffer();
    if (buf.byteLength > 2000) {
      return { bytes: new Uint8Array(buf), contentType: contentType || 'image/png' };
    }
    return null;
  } catch (e) {
    console.warn('Cloudflare Flux error:', e);
    return null;
  }
}

// Provider 2: Hugging Face Free Inference API (FLUX.1-schnell)
async function tryHuggingFaceFlux(
  hfToken: string,
  prompt: string
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  if (!hfToken) return null;
  try {
    const url = 'https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell';
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hfToken}`,
        'Content-Type': 'application/json',
        Accept: 'image/jpeg',
      },
      body: JSON.stringify({ inputs: prompt }),
    });
    if (!resp.ok) return null;
    const contentType = resp.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) return null;
    const buf = await resp.arrayBuffer();
    if (buf.byteLength > 2000) {
      return { bytes: new Uint8Array(buf), contentType };
    }
    return null;
  } catch {
    return null;
  }
}

// Provider 3: Pollinations AI (with optional free API key)
async function tryPollinations(
  apiKey: string,
  prompt: string,
  seed: number
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  try {
    const encoded = encodeURIComponent(prompt);
    const url = apiKey
      ? `https://gen.pollinations.ai/image/${encoded}?width=512&height=512&model=flux&seed=${seed}`
      : `https://image.pollinations.ai/prompt/${encoded}?width=512&height=512&nologo=true&seed=${seed}`;
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const resp = await fetch(url, { headers });
    if (!resp.ok) return null;
    const contentType = resp.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) return null;
    const buf = await resp.arrayBuffer();
    if (buf.byteLength > 2000) {
      return { bytes: new Uint8Array(buf), contentType };
    }
    return null;
  } catch {
    return null;
  }
}

// Fallback: Wikimedia Commons real food photo
async function tryWikimediaFallback(
  keyword: string,
  menuName: string
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  try {
    const apiUrl =
      'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6' +
      `&gsrsearch=${encodeURIComponent(`${keyword} filetype:bitmap`)}` +
      '&gsrlimit=6&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=800&format=json';
    const resp = await fetch(apiUrl, { headers: { 'User-Agent': USER_AGENT } });
    if (!resp.ok) return null;
    const data = await resp.json();
    const pages: any[] = Object.values(data?.query?.pages || {});
    const valid = pages.filter((p) => {
      const t = String(p?.title || '').toLowerCase();
      const info = p?.imageinfo?.[0];
      return (
        info?.thumburl &&
        /^image\/(jpeg|jpg|png|webp)$/.test(String(info?.mime || '')) &&
        !t.includes('logo') &&
        !t.includes('map') &&
        !t.includes('flag')
      );
    });
    if (valid.length === 0) return null;
    const pick = valid[hashString(menuName) % valid.length];
    const imgResp = await fetch(pick.imageinfo[0].thumburl, {
      headers: { 'User-Agent': USER_AGENT },
    });
    if (!imgResp.ok) return null;
    const contentType = imgResp.headers.get('content-type') || 'image/jpeg';
    const buf = await imgResp.arrayBuffer();
    if (buf.byteLength > 2000) {
      return { bytes: new Uint8Array(buf), contentType };
    }
    return null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }

  try {
    const geminiApiKey = Deno.env.get('GEMINI_API_KEY') || '';
    const cfAccountId = Deno.env.get('CF_ACCOUNT_ID') || '';
    const cfApiToken = Deno.env.get('CF_API_TOKEN') || '';
    const hfApiToken = Deno.env.get('HF_API_TOKEN') || '';
    const pollinationsKey = Deno.env.get('POLLINATIONS_API_KEY') || '';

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

    const body = await req.json().catch(() => ({}));
    const restaurantId = String(body?.restaurantId || '').trim();
    const menuName = String(body?.menuName || '').trim();
    const category = String(body?.category || 'อาหารจานหลัก').trim();

    if (!restaurantId || !menuName) {
      return jsonResponse({ ok: false, error: 'กรุณาระบุ restaurantId และ menuName' }, 400);
    }

    const { data: restRow, error: restErr } = await adminClient
      .from('restaurants')
      .select('id, owner_id')
      .eq('id', restaurantId)
      .maybeSingle();

    if (restErr || !restRow || restRow.owner_id !== user.id) {
      return jsonResponse({ ok: false, error: 'ไม่มีสิทธิ์สร้างรูปให้ร้านค้านี้' }, 403);
    }

    // 1. Build concrete visual English food photography prompt (full dish centered on pure white studio bg)
    const { prompt, searchKeyword } = await buildAccurateVisualPrompt(
      geminiApiKey,
      menuName,
      category
    );
    const seed = hashString(`${menuName}_${Date.now()}`) % 999999;

    // 2. Generate AI image via free providers in priority order
    let result: { bytes: Uint8Array; contentType: string } | null = null;
    let provider = '';

    if (cfAccountId && cfApiToken) {
      result = await tryCloudflareFlux(cfAccountId, cfApiToken, prompt);
      if (result) provider = 'cloudflare-flux';
    }
    if (!result && hfApiToken) {
      result = await tryHuggingFaceFlux(hfApiToken, prompt);
      if (result) provider = 'huggingface-flux';
    }
    if (!result && pollinationsKey) {
      result = await tryPollinations(pollinationsKey, prompt, seed);
      if (result) provider = 'pollinations-key';
    }
    if (!result) {
      result = await tryPollinations('', prompt, seed);
      if (result) provider = 'pollinations-free';
    }
    if (!result) {
      result = await tryWikimediaFallback(searchKeyword, menuName);
      if (result) provider = 'wikimedia-fallback';
    }

    if (!result) {
      return jsonResponse(
        {
          ok: false,
          error: 'ไม่สามารถสร้างรูปภาพได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
        },
        503
      );
    }

    const ext = result.contentType.includes('png')
      ? 'png'
      : result.contentType.includes('webp')
      ? 'webp'
      : 'jpg';
    const filePath = `menus/ai_${restaurantId}_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 7)}.${ext}`;

    const { error: uploadErr } = await adminClient.storage
      .from('menu-images')
      .upload(filePath, result.bytes, {
        contentType: result.contentType,
        upsert: true,
      });

    if (uploadErr) {
      console.error('Upload AI image error:', uploadErr);
      return jsonResponse({ ok: false, error: 'อัปโหลดรูปภาพไม่สำเร็จ' }, 500);
    }

    const { data: pubData } = adminClient.storage.from('menu-images').getPublicUrl(filePath);
    return jsonResponse({ ok: true, imageUrl: pubData.publicUrl, provider });
  } catch (err: any) {
    console.error('generate-menu-image error:', err);
    return jsonResponse({ ok: false, error: err?.message || 'เกิดข้อผิดพลาดในการสร้างรูป AI' }, 500);
  }
});
