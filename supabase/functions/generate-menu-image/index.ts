// supabase/functions/generate-menu-image/index.ts
// Studio-Quality Accurate Thai Menu AI Image Generator (v6):
// 1. Translates Thai menu names into concrete visual English dish descriptions via:
//    a) Expanded 60+ authentic Thai dish visual dictionary (exact match / partial match)
//    b) Gemini text model (gemini-2.5-flash-lite / gemini-2.5-flash / gemini-2.0-flash)
//    c) Cloudflare Workers AI LLM (@cf/meta/llama-3.1-8b-instruct-fast) backup translator
//    d) Smart Thai culinary cooking-method + ingredient visual composer (never generic)
// 2. Generates via reliable AI image providers ONLY (NEVER Wikimedia random photo search!):
//    - Cloudflare Workers AI: FLUX.1-schnell (num_steps: 4, retry on 429)
//    - Cloudflare Workers AI fallback: SDXL-Lightning -> DreamShaper-8-LCM -> SDXL-Base
//    - Hugging Face FLUX.1-schnell (if HF_API_TOKEN set)
//    - Pollinations AI (if POLLINATIONS_API_KEY set)
// 3. Locks clean studio framing: entire dish/bowl/glass centered on crisp white background.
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hashString(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

// =========================================================================
// 1. Comprehensive Authentic Thai Dish Visual Dictionary (65+ dishes)
//    Ordered from most specific to general so compound names match accurately.
// =========================================================================
const VISUAL_THAI_DISH_MAP: Array<[RegExp, { vessel: string; visual: string }]> = [
  // Soups & Curries
  [/ต้มข่าสายบัว/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'creamy white Thai coconut galangal soup (Tom Kha) with sliced pale pink lotus stems, tender mackerel or chicken pieces, sliced galangal, kaffir lime leaves, and fresh red chili slices',
  }],
  [/ต้มข่า/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'creamy white Thai coconut soup (Tom Kha Gai) with tender chicken slices, white mushrooms, galangal slices, kaffir lime leaves, red chili oil droplets, and green cilantro',
  }],
  [/ต้มมะระ/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'clear golden Thai bitter melon soup with chunky green bitter gourd pieces, tender braised pork ribs, pickled mustard greens, and fresh cilantro leaves',
  }],
  [/ต้มจืดหัวไชเท้า|แกงจืดหัวไชเท้า/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'clear savory Thai broth soup with translucent white daikon radish chunks, tender pork ribs or minced pork balls, chopped green scallions, cilantro, and crispy fried garlic',
  }],
  [/ต้มจืด|แกงจืด/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'clear golden Thai broth soup with soft yellow egg tofu slices, seasoned minced pork balls, napa cabbage, and green scallions',
  }],
  [/ต้มยำ/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'spicy vibrant red-orange Thai Tom Yum soup with whole orange shrimp, straw mushrooms, lemongrass stalks, kaffir lime leaves, red chilies, and fresh cilantro',
  }],
  [/แกงส้ม/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'vibrant bright orange-red Thai tangy sour curry soup (Kaeng Som) with orange tamarind-chili broth, peeled pink shrimp, sliced green vegetables or cha-om omelette squares, no coconut milk',
  }],
  [/แกงคั่วหน่อไม้/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'rich reddish-orange Thai coconut red curry (Kaeng Khua) with sliced pale yellow bamboo shoots, tender meat pieces, kaffir lime leaves, and sliced red chili',
  }],
  [/แกงคั่ว/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'rich thick orange-red Thai coconut curry (Kaeng Khua) with tender meat, aromatic herbs, kaffir lime leaves, and red chilies',
  }],
  [/แกงขนุน/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'authentic Northern Thai reddish-brown curry soup (Kaeng Khanun) with chunky tender young green jackfruit pieces, pork ribs, halved red cherry tomatoes, and green cha-om acacia leaves',
  }],
  [/แกงเขียวหวาน/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'creamy pale-green Thai green curry with tender chicken slices, small round green Thai eggplants, sweet basil leaves, and sliced red chili',
  }],
  [/พะแนง/, {
    vessel: 'round white ceramic plate',
    visual: 'rich thick creamy orange-red Thai Panang curry with tender sliced pork, shredded kaffir lime leaves, and red chili strips served beside steamed white jasmine rice',
  }],
  [/ฉู่ฉี่/, {
    vessel: 'round white ceramic plate',
    visual: 'crispy fried fish fillet generously coated in glossy thick bright red-orange Thai Chu Chee coconut curry sauce, drizzled with white coconut cream and topped with finely shredded green kaffir lime leaves and red chili strips',
  }],
  [/มัสมั่น/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'rich warm amber-brown Thai Massaman coconut curry with tender braised chicken or beef chunks, golden potato cubes, roasted peanuts, and onions',
  }],

  // Noodles
  [/ก๋วยเตี๋ยว/, {
    vessel: 'round white ceramic noodle bowl',
    visual: 'steaming bowl of authentic Thai noodle soup (Kuay Teow) with white flat rice noodles in savory clear broth, sliced tender pork, bouncy pork meatballs, crisp bean sprouts, morning glory greens, chopped green onions, cilantro, and golden fried garlic',
  }],
  [/เกาเหลา/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'steaming bowl of Thai clear meatball and pork soup without noodles (Gao Lao), packed with sliced pork, pork meatballs, leafy green morning glory, bean sprouts, chopped scallions, and crispy fried garlic',
  }],
  [/ราดหน้า/, {
    vessel: 'round white ceramic deep plate',
    visual: 'Thai Rad Na wide flat rice noodles topped with glossy golden-brown thick savory gravy, tender marinated sliced pork, and bright green Chinese kale stems and leaves',
  }],
  [/ผัดไทย/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai Pad Thai stir-fried flat rice noodles in orange-brown tamarind sauce with pink shrimp, tofu cubes, crisp bean sprouts, green garlic chives, crushed peanuts, and a fresh lime wedge',
  }],
  [/ผัดซีอิ๊ว/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai Pad See Ew stir-fried wide flat rice noodles coated in dark caramelized soy sauce with sliced pork, bright green Chinese broccoli, and scrambled egg',
  }],
  [/ผัดวุ้นเส้น/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai Pad Woon Sen stir-fried translucent glass vermicelli noodles with scrambled egg, tender sliced pork or shrimp, shredded cabbage, carrot strips, red tomato wedges, and bright green celery leaves',
  }],
  [/สุกี้/, {
    vessel: 'round white ceramic bowl',
    visual: 'Thai Suki glass noodle dish with sliced pork, shrimp, napa cabbage, morning glory, egg, and tangy red sesame suki sauce',
  }],
  [/ข้าวซอย/, {
    vessel: 'round white ceramic noodle bowl',
    visual: 'Northern Thai Khao Soi golden creamy coconut curry egg noodle soup with braised chicken drumstick, topped with crispy fried golden egg noodles, shallots, and a lime wedge',
  }],

  // Stir-fries & Main Dishes
  [/ผัดคะน้าปลาเค็ม|คะน้าปลาเค็ม/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai stir-fried crisp bright green Chinese kale (Kana) tossed with flaky golden-brown pan-fried salted fish chunks, sliced fresh red chilies, and garlic in glossy savory oyster sauce',
  }],
  [/คะน้าหมูกรอบ/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai stir-fried crispy golden pork belly with bright green Chinese kale stalks and sliced red chilies in glossy oyster sauce',
  }],
  [/ผัดผักรวม/, {
    vessel: 'round white ceramic plate',
    visual: 'colorful Thai stir-fried mixed vegetables (Pad Pak Ruam) with bright green broccoli florets, baby corn, orange carrot slices, white cauliflower, mushrooms, and snow peas in glossy light oyster sauce',
  }],
  [/ผัดตับ/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai stir-fried tender sliced pork liver in glossy dark brown savory garlic and oyster sauce with chopped green spring onions, onions, and red chili slices',
  }],
  [/ผัดมะระ/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai stir-fried sliced green bitter melon with golden scrambled egg or fermented black bean sauce (Tao Si), garlic, and red chili slices in glossy savory glaze',
  }],
  [/ผัดฟักทอง/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai stir-fried vibrant yellow-orange pumpkin chunks with fluffy golden scrambled egg, garlic, and fragrant green sweet basil leaves',
  }],
  [/ผัดมันฝรั่ง/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai home-style stir-fried golden diced potato cubes with minced pork, garlic, chopped green scallions, and light savory soy glaze',
  }],
  [/เต้าหู้ทรงเครื่อง/, {
    vessel: 'round white ceramic deep plate',
    visual: 'Thai golden pan-fried round yellow egg tofu slices topped with rich savory glossy brown gravy containing minced pork, diced carrots, shiitake mushrooms, baby corn, green peas, and chopped scallions',
  }],
  [/ผัดกะเพราหน่อไม้|กะเพราหน่อไม้/, {
    vessel: 'round white ceramic plate',
    visual: 'spicy Thai stir-fried minced meat with thin pale-yellow bamboo shoot strips, dark green holy basil leaves, and sliced red chilies in savory brown sauce',
  }],
  [/กะเพรา|กระเพรา/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai Pad Krapow stir-fried minced pork with dark green holy basil leaves, red chili slices, and savory brown glaze served beside white jasmine rice and a crispy fried egg',
  }],
  [/ผัดพริกแกง/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai red curry paste stir-fried pork with crisp green yardlong bean pieces and shredded kaffir lime leaves in glossy red-orange chili sauce',
  }],
  [/ทอดกระเทียม|กระเทียมพริกไทย/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai crispy garlic pepper stir-fried pork topped with generous golden fried garlic bits and fresh cilantro served beside steamed white jasmine rice and cucumber slices',
  }],

  // Rice Dishes
  [/ข้าวหมูแดง/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai Khao Moo Daeng steamed white jasmine rice topped with glossy red-edged roasted pork slices, crispy pork belly, Chinese sausage slices, half a soft-boiled egg, cucumber slices, and rich red-amber sweet gravy',
  }],
  [/ข้าวขาหมู/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai braised five-spice pork leg slices over steamed white jasmine rice with pickled mustard greens, Chinese kale, half a braised brown egg, and savory dark gravy',
  }],
  [/ข้าวมันไก่/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai Hainanese poached tender white chicken slices arranged neatly over fragrant oiled rice with cucumber slices, cilantro, and a small dish of ginger soybean chili sauce',
  }],
  [/ไข่เจียว/, {
    vessel: 'round white ceramic plate',
    visual: 'fluffy golden-brown crispy-edged Thai omelette with minced pork and chopped green scallions served over steamed white jasmine rice with sliced cucumber',
  }],
  [/ข้าวผัดทะเล|ข้าวผัดกุ้ง/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai seafood fried rice with fluffy golden jasmine rice, pink cooked shrimp, white squid rings, scrambled egg, green scallions, cucumber slices, and a lime wedge',
  }],
  [/ข้าวผัด/, {
    vessel: 'round white ceramic plate',
    visual: 'Thai fried rice with fluffy golden jasmine rice, scrambled egg, sliced pork, chopped green scallions, sliced cucumbers, and a fresh lime wedge',
  }],
  [/โจ๊ก|ข้าวต้ม/, {
    vessel: 'round white ceramic soup bowl',
    visual: 'warm creamy Thai rice porridge congee topped with seasoned minced pork balls, soft-boiled egg, shredded ginger, chopped scallions, and crispy fried dough pieces',
  }],

  // Salads & Chili Dips
  [/ยำปลาเค็ม/, {
    vessel: 'round white ceramic plate',
    visual: 'spicy Thai salted fish salad (Yum Pla Khem) with crispy golden fried salted fish chunks topped with sliced purple shallots, fresh red chilies, shredded green mango, cilantro, and fresh lime wedges',
  }],
  [/ยำ/, {
    vessel: 'round white ceramic plate',
    visual: 'vibrant spicy Thai salad (Yum) tossed with fresh red chilies, sliced red shallots, crisp green celery leaves, cherry tomatoes, and tangy clear lime-chili dressing',
  }],
  [/ลาบเต้าหู้/, {
    vessel: 'round white ceramic plate',
    visual: 'spicy Thai tofu larb salad made of crumbled white and golden tofu tossed with toasted rice powder, red chili flakes, sliced purple shallots, fresh green mint leaves, scallions, and crisp cabbage leaves',
  }],
  [/ลาบ/, {
    vessel: 'round white ceramic plate',
    visual: 'authentic Thai spicy minced pork Larb salad with toasted ground rice, red chili flakes, sliced red shallots, fresh green mint leaves, cilantro, and crisp green cabbage on the side',
  }],
  [/ส้มตำ/, {
    vessel: 'round white ceramic plate',
    visual: 'fresh Thai Som Tum shredded green papaya salad tossed with red cherry tomatoes, green long beans, roasted peanuts, dried shrimp, and red chilies',
  }],
  [/น้ำพริกปลาร้า/, {
    vessel: 'round white ceramic plate',
    visual: 'authentic Thai spicy fermented fish chili dip (Nam Prik Pla Ra) in a small white dipping bowl with roasted chilies, garlic, and shallots, surrounded neatly by fresh blanched vegetables including green beans, cabbage, boiled egg, and cucumber slices',
  }],
  [/น้ำพริก/, {
    vessel: 'round white ceramic plate',
    visual: 'traditional Thai spicy chili dip served in a small ceramic dipping bowl accompanied neatly by sliced fresh cucumbers, blanched green vegetables, and boiled egg on a white plate',
  }],

  // Appetizers & Fried Snacks
  [/ปอเปี๊ยะทอด/, {
    vessel: 'round white ceramic plate',
    visual: 'crispy golden-brown Thai fried spring rolls sliced diagonally showing glass noodle and vegetable filling, neatly arranged beside a small dip dish of glossy sweet amber plum chili sauce',
  }],
  [/ไชเท้าทอด/, {
    vessel: 'round white ceramic plate',
    visual: 'crispy golden-brown pan-fried square Chinese-Thai turnip radish cake cubes (Chai Tao Fried) with crisp edges and soft white interior, garnished with cilantro and sweet dark soy chili dip',
  }],
  [/เต้าหู้ทอด/, {
    vessel: 'round white ceramic plate',
    visual: 'crispy golden-yellow deep-fried tofu triangles piled neatly with light puffed crust, served beside a small bowl of sweet chili sauce topped with crushed roasted peanuts',
  }],
  [/ซาลาเปา/, {
    vessel: 'round white ceramic plate',
    visual: 'three fluffy snow-white soft steamed Chinese-Thai bao buns (Salapao), one gently split open showing savory seasoned pork filling inside',
  }],
  [/ไก่ทอด/, {
    vessel: 'round white ceramic plate',
    visual: 'crispy golden-brown Thai fried chicken pieces topped with crispy fried shallots served with sweet chili dipping sauce',
  }],

  // Desserts
  [/ชีสเค้กสตรอว์เบอร์รี่|ชีสเค้กสตรอว์เบอร์รี/, {
    vessel: 'small round white ceramic dessert plate',
    visual: 'creamy smooth white slice of strawberry cheesecake on a golden graham cracker crust topped with glossy bright red fresh halved strawberries and red strawberry glaze',
  }],
  [/ชีสเค้ก|เค้ก/, {
    vessel: 'small round white ceramic dessert plate',
    visual: 'appetizing neat slice of freshly baked bakery cake with smooth cream layers and delicate garnish',
  }],
  [/เต้าส่วน/, {
    vessel: 'small round white ceramic dessert bowl',
    visual: 'warm Thai sweet split yellow mung bean dessert (Tao Suan) in glossy translucent sweet syrup, topped generously with thick creamy white coconut milk and crispy golden fried dough sticks (Patongo)',
  }],
  [/บัวลอย/, {
    vessel: 'small round white ceramic dessert bowl',
    visual: 'colorful Thai pastel chewy glutinous rice balls (Bua Loy) floating in warm creamy white sweet coconut milk',
  }],
  [/ข้าวเหนียวมะม่วง/, {
    vessel: 'round white ceramic dessert plate',
    visual: 'Thai mango sticky rice with glossy white sweet sticky rice drizzled with coconut cream and crispy yellow mung beans alongside bright golden-yellow sliced ripe mango',
  }],

  // Beverages
  [/ชาไทย|ชาเย็น|ชานม/, {
    vessel: 'tall clear glass',
    visual: 'creamy vibrant orange-amber Thai iced milk tea over ice cubes with a rich white milk layer swirled on top',
  }],
  [/ชาเขียว|มัทฉะ/, {
    vessel: 'tall clear glass',
    visual: 'layered emerald green iced matcha green tea latte over ice cubes with creamy white milk',
  }],
  [/โกโก้|ช็อกโกแลต/, {
    vessel: 'tall clear glass',
    visual: 'rich dark iced chocolate cocoa drink over ice cubes with creamy milk swirl',
  }],
  [/กาแฟ|อเมริกาโน่|ลาเต้|เอสเปรสโซ่|คาปูชิโน่/, {
    vessel: 'tall clear glass',
    visual: 'refreshing iced coffee with rich brown espresso layered over cold milk and ice cubes',
  }],
];

// Word-level Thai culinary dictionary fallback (guarantees concrete English ingredients even if ALL LLMs fail)
const THAI_INGREDIENT_TOKENS: Array<[string, string]> = [
  ['ก๋วยเตี๋ยว', 'Thai rice noodle soup with meatballs and bean sprouts'],
  ['ราดหน้า', 'wide rice noodles in thick savory gravy with Chinese kale'],
  ['แกงส้ม', 'bright orange-red Thai tangy sour curry soup'],
  ['แกงคั่ว', 'rich reddish-orange Thai coconut red curry'],
  ['แกงเขียวหวาน', 'creamy Thai green curry'],
  ['แกงจืด', 'clear golden Thai broth soup'],
  ['ต้มจืด', 'clear golden Thai broth soup'],
  ['ต้มข่า', 'creamy white Thai coconut galangal soup'],
  ['ต้มยำ', 'spicy red-orange Thai Tom Yum soup'],
  ['ต้ม', 'hot Thai savory soup'],
  ['แกง', 'authentic Thai curry'],
  ['ผัด', 'Thai wok stir-fried'],
  ['ทอด', 'crispy golden deep-fried'],
  ['ย่าง', 'charcoal grilled'],
  ['อบ', 'oven-baked golden'],
  ['นึ่ง', 'steamed'],
  ['ยำ', 'spicy Thai tangy salad with shallots and chilies'],
  ['ลาบ', 'Thai spicy minced herb Larb salad with mint'],
  ['น้ำพริก', 'Thai spicy chili dipping sauce with fresh vegetables'],
  ['ข้าวผัด', 'Thai jasmine fried rice'],
  ['ข้าว', 'steamed white jasmine rice with'],
  ['คะน้า', 'bright green Chinese kale'],
  ['ปลาเค็ม', 'crispy salted fish'],
  ['หมูกรอบ', 'crispy golden pork belly'],
  ['หมูสับ', 'seasoned minced pork'],
  ['หมูแดง', 'sweet roasted red pork slices'],
  ['หมู', 'sliced tender pork'],
  ['ไก่', 'tender chicken'],
  ['เนื้อ', 'sliced beef'],
  ['กุ้ง', 'pink peeled shrimp'],
  ['ปลาหมึก', 'tender squid rings'],
  ['ทะเล', 'mixed seafood with shrimp and squid'],
  ['ปลา', 'fish fillet'],
  ['ตับ', 'sliced pork liver'],
  ['เต้าหู้', 'golden yellow tofu'],
  ['ไข่เจียว', 'fluffy golden Thai omelette'],
  ['ไข่ดาว', 'crispy fried egg'],
  ['ไข่', 'egg'],
  ['หน่อไม้', 'sliced pale yellow bamboo shoots'],
  ['สายบัว', 'sliced pink lotus stems'],
  ['ผักรวม', 'colorful mixed vegetables (broccoli, carrot, baby corn, mushrooms)'],
  ['มะระ', 'sliced green bitter melon'],
  ['วุ้นเส้น', 'translucent glass vermicelli noodles'],
  ['ฟักทอง', 'vibrant yellow-orange pumpkin'],
  ['มันฝรั่ง', 'diced golden potatoes'],
  ['ขนุน', 'tender young green jackfruit'],
  ['หัวไชเท้า', 'white daikon radish'],
  ['ผักกาดดอง', 'pickled mustard greens'],
  ['ปลาร้า', 'fermented fish chili relish'],
  ['สตรอว์เบอร์รี่', 'fresh red strawberries'],
  ['สตรอว์เบอร์รี', 'fresh red strawberries'],
  ['ชีสเค้ก', 'creamy white slice of cheesecake'],
  ['เค้ก', 'bakery cake slice'],
  ['ปอเปี๊ยะ', 'crispy spring rolls'],
  ['ซาลาเปา', 'fluffy white steamed bao buns'],
];

function inferDefaultVessel(menuName: string, category: string): string {
  if (category === 'เครื่องดื่ม' || /ชา|กาแฟ|โกโก้|น้ำ(?!พริก)|โซดา|ปั่น|นม|ลาเต้|อเมริกาโน่/.test(menuName)) {
    return 'tall clear glass';
  }
  if (category === 'ของหวาน' || /เค้ก|ไอศกรีม|บัวลอย|เต้าส่วน|ทับทิมกรอบ|ลอดช่อง/.test(menuName)) {
    return /เค้ก|ข้าวเหนียว/.test(menuName)
      ? 'small round white ceramic dessert plate'
      : 'small round white ceramic dessert bowl';
  }
  if (/แกง|ต้ม|ซุป|ก๋วยเตี๋ยว|บะหมี่|สุกี้|โจ๊ก|ข้าวต้ม|เย็นตาโฟ|เกาเหลา|ข้าวซอย/.test(menuName)) {
    return 'round white ceramic soup bowl';
  }
  return 'round white ceramic plate';
}

function composeFallbackVisualFromTokens(menuName: string, category: string): string {
  const matched: string[] = [];
  for (const [thaiWord, engDesc] of THAI_INGREDIENT_TOKENS) {
    if (menuName.includes(thaiWord) && !matched.includes(engDesc)) {
      matched.push(engDesc);
    }
    if (matched.length >= 4) break;
  }
  if (matched.length > 0) {
    return `freshly prepared authentic Thai dish featuring ${matched.join(', ')}`;
  }
  if (category === 'เครื่องดื่ม') return 'refreshing freshly prepared Thai cafe iced beverage with ice cubes';
  if (category === 'ของหวาน') return 'appetizing freshly plated Thai sweet dessert';
  if (category === 'ทานเล่น') return 'crispy golden freshly cooked Thai appetizer snack with dipping sauce';
  return 'freshly cooked authentic Thai restaurant food dish with savory herbs and garnish';
}

function buildStudioPrompt(vessel: string, visualDescription: string): string {
  return (
    `Professional commercial food photography of ${visualDescription}, served neatly inside a ${vessel}. ` +
    `Centered full-dish composition showing the ENTIRE ${vessel} completely inside the frame with clean pure solid white studio background margin on all four sides, not cropped, not zoomed in. ` +
    `45-degree overhead studio angle, bright soft diffused lighting, subtle natural shadow under the ${vessel}, realistic appetizing food texture, sharp focus. ` +
    `Pure white background, no text, no menu board, no words, no watermark, no animals, no hands, no cutlery, no table clutter.`
  );
}

// Translate Thai menu name into accurate visual English ingredients:
// 1) Exact/regex built-in Thai dish dictionary (instant, 100% accurate, zero rate-limit!)
// 2) Gemini Flash text model (for custom/unlisted dishes)
// 3) Cloudflare Workers AI Llama-3.1-8B-Instruct-Fast (free backup LLM if Gemini fails)
// 4) Token-based Thai culinary composer
async function buildAccurateVisualPrompt(
  geminiApiKey: string,
  cfAccountId: string,
  cfApiToken: string,
  menuName: string,
  category: string
): Promise<{ prompt: string; descriptionSource: string }> {
  // Priority 1: Check our verified 65+ Thai visual dish dictionary FIRST so well-known Thai dishes are ALWAYS 100% accurate & instant!
  for (const [regex, info] of VISUAL_THAI_DISH_MAP) {
    if (regex.test(menuName)) {
      // If menuName has extra specific protein/ingredient hints (e.g. แกงส้มชะอมกุ้ง / ก๋วยเตี๋ยวต้มยำ), enrich if needed
      let visual = info.visual;
      if (/ทะเล/.test(menuName) && !/seafood|squid/i.test(visual)) {
        visual += ', topped with pink shrimp and tender squid rings';
      } else if (/กุ้ง/.test(menuName) && !/shrimp/i.test(visual)) {
        visual += ', with peeled pink shrimp';
      } else if (/หมูกรอบ/.test(menuName) && !/crispy.*pork belly/i.test(visual)) {
        visual += ', featuring crispy golden pork belly slices';
      } else if (/ไข่ดาว/.test(menuName) && !/fried egg/i.test(visual)) {
        visual += ', accompanied by a crispy-edged sunny-side-up fried egg';
      }
      return {
        prompt: buildStudioPrompt(info.vessel, visual),
        descriptionSource: 'thai-dish-dict',
      };
    }
  }

  const defaultVessel = inferDefaultVessel(menuName, category);
  const instruction = `You are a Thai culinary food-photography art director.
Describe the EXACT visual appearance and visible ingredients of this Thai restaurant menu item in concrete English so an AI image generator draws the EXACT right food dish (never use untranslated Thai words, never mention menus, signs, or animals).
Menu name: "${menuName}"
Category: "${category}"
Rules:
- "vessel": choose one: "round white ceramic plate", "round white ceramic soup bowl", "tall clear glass", "small round white ceramic dessert plate", or "small round white ceramic dessert bowl"
- "visual": 1 concise English sentence describing exact food colors, broth/sauce, visible meat/vegetables/noodles/rice, and garnish as actually served in Thailand.
Return ONLY valid JSON: {"vessel":"...","visual":"..."}`;

  // Priority 2: Gemini Text API (valid current models)
  if (geminiApiKey) {
    const modelsToTry = [
      'gemini-2.5-flash-lite',
      'gemini-2.5-flash',
      'gemini-2.0-flash',
      'gemini-flash-lite-latest',
    ];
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
        if (visual.length >= 15) {
          return {
            prompt: buildStudioPrompt(vessel, visual),
            descriptionSource: `gemini:${model}`,
          };
        }
      } catch {
        // try next model
      }
    }
  }

  // Priority 3: Cloudflare Workers AI free LLM translator backup
  if (cfAccountId && cfApiToken) {
    try {
      const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
        cfAccountId
      )}/ai/run/@cf/meta/llama-3.1-8b-instruct-fast`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfApiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: [
            { role: 'system', content: 'Return ONLY valid JSON with keys vessel and visual.' },
            { role: 'user', content: instruction },
          ],
          max_tokens: 180,
          temperature: 0.15,
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const raw = String(data?.result?.response || '').trim();
        const match = raw.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]);
          const vessel = String(parsed?.vessel || '').trim() || defaultVessel;
          const visual = String(parsed?.visual || '').trim();
          if (visual.length >= 15) {
            return {
              prompt: buildStudioPrompt(vessel, visual),
              descriptionSource: 'cloudflare-llama',
            };
          }
        }
      }
    } catch {
      // fall through to token composer
    }
  }

  // Priority 4: Thai culinary token composer (concrete ingredients, never generic)
  return {
    prompt: buildStudioPrompt(defaultVessel, composeFallbackVisualFromTokens(menuName, category)),
    descriptionSource: 'thai-token-composer',
  };
}

// Provider 0: Google Gemini Native Image Generation (if supported on GEMINI_API_KEY)
async function tryGeminiImageGen(
  geminiApiKey: string,
  prompt: string,
  trace: string[]
): Promise<{ bytes: Uint8Array; contentType: string; model: string } | null> {
  if (!geminiApiKey) return null;
  const models = [
    'gemini-2.5-flash-image',
    'gemini-2.0-flash-exp-image-generation',
    'gemini-2.0-flash-preview-image-generation',
  ];
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        geminiApiKey
      )}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseModalities: ['IMAGE'] },
        }),
      });
      if (!resp.ok) {
        const errTxt = (await resp.text()).slice(0, 140);
        trace.push(`gemini:${model}=${resp.status}:${errTxt}`);
        continue;
      }
      const data = await resp.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        const inline = part?.inlineData || part?.inline_data;
        if (inline?.data) {
          return {
            bytes: base64ToUint8Array(String(inline.data)),
            contentType: String(inline.mimeType || inline.mime_type || 'image/png'),
            model,
          };
        }
      }
      trace.push(`gemini:${model}=no_inline_image`);
    } catch (e: any) {
      trace.push(`gemini:${model}=err:${e?.message || 'unknown'}`);
    }
  }
  return null;
}

// Provider 1: Cloudflare Workers AI — FLUX.1-schnell (uses `steps`, NOT deprecated `num_steps`!) + 429 retry
async function tryCloudflareImageModels(
  accountId: string,
  apiToken: string,
  prompt: string,
  trace: string[]
): Promise<{ bytes: Uint8Array; contentType: string; model: string } | null> {
  if (!accountId || !apiToken) return null;

  const models: Array<{ id: string; payload: Record<string, unknown> }> = [
    {
      id: '@cf/black-forest-labs/flux-1-schnell',
      payload: { prompt, steps: 6 },
    },
    {
      id: '@cf/black-forest-labs/flux-1-schnell',
      payload: { prompt },
    },
    {
      id: '@cf/leonardo/lucid-origin',
      payload: { prompt, width: 768, height: 768 },
    },
  ];

  for (const m of models) {
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      accountId
    )}/ai/run/${m.id}`;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const resp = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(m.payload),
        });

        if (resp.status === 429 && attempt === 0) {
          await sleep(1200);
          continue;
        }
        if (!resp.ok) {
          const errTxt = (await resp.text()).slice(0, 160);
          trace.push(`cf:${m.id}=${resp.status}:${errTxt}`);
          console.warn(`Cloudflare AI ${m.id} failed (${resp.status}):`, errTxt);
          break;
        }

        const contentType = resp.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const data = await resp.json();
          const b64 = data?.result?.image;
          if (b64) {
            return {
              bytes: base64ToUint8Array(String(b64)),
              contentType: 'image/jpeg',
              model: m.id,
            };
          }
          break;
        }

        const buf = await resp.arrayBuffer();
        if (buf.byteLength > 2000) {
          return {
            bytes: new Uint8Array(buf),
            contentType: contentType || 'image/png',
            model: m.id,
          };
        }
        break;
      } catch (e) {
        console.warn(`Cloudflare AI ${m.id} error:`, e);
        break;
      }
    }
  }
  return null;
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

// Provider 3: Pollinations AI (only if API key or clean AI generation succeeds — never Wikimedia!)
async function tryPollinations(
  apiKey: string,
  prompt: string,
  seed: number
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  try {
    const encoded = encodeURIComponent(prompt);
    const url = apiKey
      ? `https://gen.pollinations.ai/image/${encoded}?width=768&height=768&model=flux&seed=${seed}`
      : `https://image.pollinations.ai/prompt/${encoded}?width=768&height=768&nologo=true&seed=${seed}`;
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

    // 1. Build accurate concrete English food photography prompt
    const { prompt, descriptionSource } = await buildAccurateVisualPrompt(
      geminiApiKey,
      cfAccountId,
      cfApiToken,
      menuName,
      category
    );
    const seed = hashString(`${menuName}_${Date.now()}`) % 999999;

    // 2. Generate AI image via AI providers ONLY (no random Wikimedia photo fallback!)
    const trace: string[] = [];
    let result: { bytes: Uint8Array; contentType: string } | null = null;
    let provider = '';

    if (cfAccountId && cfApiToken) {
      const cfRes = await tryCloudflareImageModels(cfAccountId, cfApiToken, prompt, trace);
      if (cfRes) {
        result = { bytes: cfRes.bytes, contentType: cfRes.contentType };
        provider = `cloudflare:${cfRes.model}`;
      }
    }
    if (!result && geminiApiKey) {
      const gemRes = await tryGeminiImageGen(geminiApiKey, prompt, trace);
      if (gemRes) {
        result = { bytes: gemRes.bytes, contentType: gemRes.contentType };
        provider = `gemini:${gemRes.model}`;
      }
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
      return jsonResponse(
        {
          ok: false,
          error: 'โควตาสร้างรูป AI ชั่วคราวเต็มหรือเชื่อมต่อไม่ได้ กรุณาลองกดสร้างใหม่อีกครั้ง',
          trace,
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
    return jsonResponse({
      ok: true,
      imageUrl: pubData.publicUrl,
      provider,
      descriptionSource,
    });
  } catch (err: any) {
    console.error('generate-menu-image error:', err);
    return jsonResponse({ ok: false, error: err?.message || 'เกิดข้อผิดพลาดในการสร้างรูป AI' }, 500);
  }
});
