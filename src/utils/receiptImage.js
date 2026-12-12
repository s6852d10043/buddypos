// src/utils/receiptImage.js
import { Platform } from 'react-native';
import { formatBaht, formatPromptPayDisplay } from './promptpay';

const escHtml = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * พิมพ์สลิป 80mm ผ่าน Hidden iframe (ไม่ติด Pop-up Blocker บนทุกเครื่อง/เบราว์เซอร์)
 */
export function printThermalReceiptWeb(receipt, fallbackStoreName = 'ร้านอาหาร') {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || !receipt) {
    return { ok: false, error: 'ไม่รองรับการพิมพ์บนอุปกรณ์นี้' };
  }

  const storeName = receipt.restaurantName || receipt.storeName || fallbackStoreName;
  const itemsHtml = (receipt.items || [])
    .filter((it) => it.status !== 'cancelled')
    .map((it) => {
      const name = escHtml(it.item_name || it.name || 'รายการอาหาร');
      const notes = it.notes ? `<div class="note">(${escHtml(it.notes)})</div>` : '';
      const qty = Number(it.quantity) || 1;
      const lineTotal = formatBaht(qty * (Number(it.price_per_item) || 0));
      return `<tr><td class="col-name">${name}${notes}</td><td class="col-qty">x${qty}</td><td class="col-price">${lineTotal}</td></tr>`;
    })
    .join('');

  const scRow =
    Number(receipt.serviceCharge || 0) > 0
      ? `<div class="row"><span>Service Charge${receipt.serviceChargeRate ? ` (${escHtml(receipt.serviceChargeRate)}%)` : ''}</span><span>฿${formatBaht(receipt.serviceCharge)}</span></div>`
      : '';
  const vatRow =
    Number(receipt.vat || 0) > 0
      ? `<div class="row"><span>VAT${receipt.vatRate ? ` (${escHtml(receipt.vatRate)}%)` : ''}</span><span>฿${formatBaht(receipt.vat)}</span></div>`
      : '';
  const cashRows =
    receipt.paymentMethod === 'cash'
      ? `<div class="row"><span>รับเงินสด</span><span>฿${formatBaht(receipt.paymentAmount)}</span></div>
         <div class="row"><span>เงินทอน</span><span>฿${formatBaht(receipt.changeAmount)}</span></div>`
      : '';
  const memberRow = receipt.memberPhone
    ? `<div class="row"><span>สมาชิก</span><span>${escHtml(receipt.memberName || 'สมาชิก')} (${escHtml(formatPromptPayDisplay(receipt.memberPhone))})</span></div>`
    : '';
  const orderIdText = Array.isArray(receipt.orderIds) && receipt.orderIds.length > 0
    ? `#${receipt.orderIds.join(', #')}`
    : receipt.id
    ? `#${receipt.id}`
    : '-';

  const html = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>ใบเสร็จรับเงิน - ${escHtml(storeName)}</title>
<style>
  @page { size: 80mm auto; margin: 4mm; }
  * { box-sizing: border-box; }
  body {
    width: 72mm;
    margin: 0 auto;
    padding: 8px 4px;
    font-family: -apple-system, BlinkMacSystemFont, "Sarabun", "Noto Sans Thai", sans-serif;
    font-size: 12px;
    color: #111;
    line-height: 1.45;
  }
  .center { text-align: center; }
  .title { font-size: 16px; font-weight: 800; margin-bottom: 2px; }
  .sub { font-size: 11px; color: #444; }
  .hr { border-top: 1px dashed #333; margin: 8px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { vertical-align: top; padding: 3px 0; }
  .col-name { width: 60%; padding-right: 4px; }
  .col-qty { width: 14%; text-align: center; white-space: nowrap; }
  .col-price { width: 26%; text-align: right; white-space: nowrap; }
  .note { font-size: 10px; color: #555; }
  .row { display: flex; justify-content: space-between; margin: 2px 0; gap: 8px; }
  .total { font-size: 15px; font-weight: 800; margin-top: 4px; }
  @media print { body { width: 100%; padding: 0; } }
</style>
</head>
<body>
  <div class="center">
    <div class="title">${escHtml(storeName)}</div>
    <div class="sub">ใบเสร็จรับเงิน / Receipt</div>
  </div>
  <div class="hr"></div>
  <div class="row"><span>โต๊ะ</span><span>${escHtml(receipt.tableName || receipt.tableNumber || '-')}</span></div>
  <div class="row"><span>เลขที่บิล</span><span>${escHtml(orderIdText)}</span></div>
  <div class="row"><span>เวลา</span><span>${escHtml(receipt.paidAt || receipt.date || new Date().toLocaleString('th-TH'))}</span></div>
  ${memberRow}
  <div class="hr"></div>
  <table>${itemsHtml}</table>
  <div class="hr"></div>
  <div class="row"><span>ยอดรวม (Subtotal)</span><span>฿${formatBaht(receipt.subtotal)}</span></div>
  ${scRow}
  ${vatRow}
  <div class="row total"><span>ยอดสุทธิ</span><span>฿${formatBaht(receipt.grandTotal)}</span></div>
  <div class="hr"></div>
  <div class="row"><span>วิธีชำระเงิน</span><span>${receipt.paymentMethod === 'promptpay' ? 'สแกน QR พร้อมเพย์' : 'เงินสด (Cash)'}</span></div>
  ${cashRows}
  <div class="hr"></div>
  <div class="center sub">ขอบคุณที่ใช้บริการ</div>
</body>
</html>`;

  try {
    const oldFrame = document.getElementById('buddypos-receipt-print-frame');
    if (oldFrame && oldFrame.parentNode) {
      oldFrame.parentNode.removeChild(oldFrame);
    }

    const iframe = document.createElement('iframe');
    iframe.id = 'buddypos-receipt-print-frame';
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) return { ok: false, error: 'ไม่สามารถเตรียมหน้าพิมพ์ได้' };
    doc.open();
    doc.write(html);
    doc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch (e) {
        console.warn('Receipt iframe print warning:', e);
      }
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 60000);
    }, 150);

    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'ไม่สามารถสั่งพิมพ์ใบเสร็จได้' };
  }
}

/**
 * สร้างไฟล์รูปใบเสร็จ (PNG) และดาวน์โหลดลงเครื่อง (รองรับบน Web ทั้งคอมและมือถือ)
 */
export function downloadReceiptPngWeb(receipt, fallbackStoreName = 'ร้านอาหาร') {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || !receipt) {
    return { ok: false, error: 'การบันทึกรูปใบเสร็จรองรับบนเว็บเบราว์เซอร์' };
  }

  try {
    const storeName = receipt.restaurantName || receipt.storeName || fallbackStoreName;
    const items = (receipt.items || []).filter((it) => it.status !== 'cancelled');
    const W = 680;
    const PAD = 36;
    const fontFamily = '"Sarabun", "Noto Sans Thai", -apple-system, BlinkMacSystemFont, sans-serif';

    // ประเมินความสูงตามจำนวนรายการอาหาร
    const baseHeight = 460;
    const itemsHeight = Math.max(1, items.length) * 56;
    const extraHeight =
      (Number(receipt.serviceCharge || 0) > 0 ? 32 : 0) +
      (Number(receipt.vat || 0) > 0 ? 32 : 0) +
      (receipt.paymentMethod === 'cash' ? 68 : 0) +
      (receipt.memberPhone ? 34 : 0);
    const H = baseHeight + itemsHeight + extraHeight;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // พื้นหลังสีขาวสะอาด + กรอบอ่อน
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, W - 4, H - 4);

    // แถบหัวสีเขียว BuddyPOS
    ctx.fillStyle = '#059669';
    ctx.fillRect(0, 0, W, 12);

    let y = 56;

    const drawCentered = (text, size, weight, color) => {
      ctx.font = `${weight} ${size}px ${fontFamily}`;
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.fillText(String(text || ''), W / 2, y);
      y += size + 10;
    };

    const drawDivider = () => {
      y += 6;
      ctx.save();
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      ctx.moveTo(PAD, y);
      ctx.lineTo(W - PAD, y);
      ctx.stroke();
      ctx.restore();
      y += 24;
    };

    const drawKeyVal = (left, right, size = 22, leftWeight = '500', rightWeight = '700', rightColor = '#0F172A') => {
      ctx.font = `${leftWeight} ${size}px ${fontFamily}`;
      ctx.fillStyle = '#475569';
      ctx.textAlign = 'left';
      ctx.fillText(String(left), PAD, y);

      ctx.font = `${rightWeight} ${size}px ${fontFamily}`;
      ctx.fillStyle = rightColor;
      ctx.textAlign = 'right';
      ctx.fillText(String(right), W - PAD, y);
      y += size + 12;
    };

    drawCentered(storeName, 32, '800', '#0F172A');
    drawCentered('ใบเสร็จรับเงิน / RECEIPT', 20, '600', '#64748B');
    drawDivider();

    const orderIdText =
      Array.isArray(receipt.orderIds) && receipt.orderIds.length > 0
        ? `#${receipt.orderIds.join(', #')}`
        : receipt.id
        ? `#${receipt.id}`
        : '-';
    drawKeyVal('โต๊ะ / ประเภท', receipt.tableName || receipt.tableNumber || '-');
    drawKeyVal('เลขที่บิล', orderIdText);
    drawKeyVal('วันที่-เวลา', receipt.paidAt || receipt.date || new Date().toLocaleString('th-TH'));
    if (receipt.memberPhone) {
      drawKeyVal(
        'สมาชิก',
        `${receipt.memberName || 'สมาชิก'} (${formatPromptPayDisplay(receipt.memberPhone)})`,
        20,
        '500',
        '700',
        '#059669'
      );
    }
    drawDivider();

    ctx.font = `700 21px ${fontFamily}`;
    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'left';
    ctx.fillText('รายการอาหาร', PAD, y);
    y += 34;

    items.forEach((it) => {
      const name = String(it.item_name || it.name || 'รายการอาหาร');
      const qty = Number(it.quantity) || 1;
      const lineTotal = `฿${formatBaht(qty * (Number(it.price_per_item) || 0))}`;
      const shortName = name.length > 34 ? `${name.slice(0, 33)}…` : name;

      ctx.font = `600 22px ${fontFamily}`;
      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'left';
      ctx.fillText(shortName, PAD, y);

      ctx.font = `600 21px ${fontFamily}`;
      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'right';
      ctx.fillText(`x${qty}`, W - PAD - 125, y);

      ctx.font = `700 22px ${fontFamily}`;
      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'right';
      ctx.fillText(lineTotal, W - PAD, y);
      y += 32;

      if (it.notes) {
        ctx.font = `500 18px ${fontFamily}`;
        ctx.fillStyle = '#64748B';
        ctx.textAlign = 'left';
        ctx.fillText(`  หมายเหตุ: ${String(it.notes).slice(0, 42)}`, PAD, y);
        y += 24;
      }
    });

    drawDivider();

    drawKeyVal('ยอดรวมค่าอาหาร', `฿${formatBaht(receipt.subtotal)}`, 22, '500', '700');
    if (Number(receipt.serviceCharge || 0) > 0) {
      drawKeyVal(
        `ค่าบริการ Service Charge${receipt.serviceChargeRate ? ` (${receipt.serviceChargeRate}%)` : ''}`,
        `฿${formatBaht(receipt.serviceCharge)}`,
        21
      );
    }
    if (Number(receipt.vat || 0) > 0) {
      drawKeyVal(
        `ภาษีมูลค่าเพิ่ม VAT${receipt.vatRate ? ` (${receipt.vatRate}%)` : ''}`,
        `฿${formatBaht(receipt.vat)}`,
        21
      );
    }
    y += 4;
    drawKeyVal('ยอดสุทธิ (TOTAL)', `฿${formatBaht(receipt.grandTotal)}`, 28, '800', '800', '#059669');
    drawDivider();

    drawKeyVal(
      'ช่องทางชำระเงิน',
      receipt.paymentMethod === 'promptpay' ? 'สแกน QR พร้อมเพย์' : 'เงินสด (Cash)',
      21
    );
    if (receipt.paymentMethod === 'cash') {
      drawKeyVal('รับเงินสดมา', `฿${formatBaht(receipt.paymentAmount)}`, 21);
      drawKeyVal('เงินทอน', `฿${formatBaht(receipt.changeAmount)}`, 21, '500', '700', '#059669');
    }

    drawDivider();
    drawCentered('ขอบคุณที่ใช้บริการ • BuddyPOS', 21, '700', '#059669');

    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    const fileId =
      Array.isArray(receipt.orderIds) && receipt.orderIds.length > 0
        ? receipt.orderIds[0]
        : receipt.id || Date.now();
    a.href = dataUrl;
    a.download = `buddypos-receipt-${fileId}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'ไม่สามารถสร้างรูปใบเสร็จได้' };
  }
}
