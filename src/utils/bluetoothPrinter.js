// src/utils/bluetoothPrinter.js
// โมดูลจัดการเครื่องพิมพ์ใบเสร็จความร้อนแบบ Bluetooth (ESC/POS 58mm / 80mm) สำหรับ Android / iOS
// รองรับการทำงานร่วมกับ Native Module (react-native-thermal-receipt-printer-image-qr หรือ react-native-bluetooth-escpos-printer)
// โดยโหลดแบบปลอดภัย (Lazy Require) เพื่อไม่ให้เว็บหรือ Expo Go แครชเมื่อยังไม่ได้ build Native APK/IPA

import { Platform, PermissionsAndroid, NativeModules } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_BT_PRINTER_KEY = 'buddypos_bt_printer_device';

function getNativeBlePrinter() {
  if (Platform.OS === 'web') return null;

  // 1. รองรับ react-native-thermal-receipt-printer-image-qr (NativeModules.RNBLEPrinter)
  if (NativeModules?.RNBLEPrinter) {
    return { driver: 'thermal-receipt-printer', api: NativeModules.RNBLEPrinter };
  }

  // 2. รองรับ react-native-bluetooth-escpos-printer (NativeModules.BluetoothManager + BluetoothEscposPrinter)
  if (NativeModules?.BluetoothManager && NativeModules?.BluetoothEscposPrinter) {
    return {
      driver: 'bluetooth-escpos-printer',
      manager: NativeModules.BluetoothManager,
      printer: NativeModules.BluetoothEscposPrinter,
    };
  }

  return null;
}

export function isBluetoothPrinterModuleAvailable() {
  return Boolean(getNativeBlePrinter());
}

export async function requestAndroidBluetoothPermissions() {
  if (Platform.OS !== 'android') return true;
  try {
    const apiLevel = Number(Platform.Version) || 0;
    if (apiLevel >= 31) {
      const granted = await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
      ]);
      return (
        granted[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] ===
          PermissionsAndroid.RESULTS.GRANTED &&
        granted[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN] ===
          PermissionsAndroid.RESULTS.GRANTED
      );
    }
    const loc = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
    );
    return loc === PermissionsAndroid.RESULTS.GRANTED;
  } catch (err) {
    console.warn('Bluetooth permission error:', err);
    return false;
  }
}

export async function getSavedBluetoothPrinter() {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_BT_PRINTER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

export async function saveBluetoothPrinter(device) {
  try {
    if (!device) {
      await AsyncStorage.removeItem(STORAGE_BT_PRINTER_KEY);
    } else {
      await AsyncStorage.setItem(STORAGE_BT_PRINTER_KEY, JSON.stringify(device));
    }
  } catch (e) {
    console.warn('Save BT printer warning:', e);
  }
}

export async function scanBluetoothPrinters() {
  const native = getNativeBlePrinter();
  if (!native) {
    return {
      ok: false,
      needsDevBuild: true,
      devices: [],
      error:
        'แอปนี้กำลังรันในโหมดที่ยังไม่ได้ฝังไดรเวอร์ Bluetooth Native (ต้อง Build เป็น APK/IPA ด้วย EAS Build พร้อมแพ็กเกจ react-native-thermal-receipt-printer-image-qr)',
    };
  }

  const permitted = await requestAndroidBluetoothPermissions();
  if (!permitted) {
    return {
      ok: false,
      devices: [],
      error: 'กรุณาอนุญาตสิทธิ์ Bluetooth และตำแหน่งที่ตั้งเพื่อค้นหาเครื่องพิมพ์',
    };
  }

  try {
    if (native.driver === 'thermal-receipt-printer') {
      await native.api.init();
      const list = await native.api.getDeviceList();
      const devices = (list || []).map((d) => ({
        name: d.device_name || d.name || 'Bluetooth Printer',
        address: d.inner_mac_address || d.mac_address || d.address || '',
      }));
      return { ok: true, devices: devices.filter((d) => d.address) };
    }

    if (native.driver === 'bluetooth-escpos-printer') {
      const enabled = await native.manager.isBluetoothEnabled();
      if (!enabled) {
        await native.manager.enableBluetooth();
      }
      const raw = await native.manager.scanDevices();
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const paired = Array.isArray(parsed?.paired) ? parsed.paired : [];
      const found = Array.isArray(parsed?.found) ? parsed.found : [];
      const merged = [...paired, ...found]
        .filter((d) => d?.address)
        .map((d) => ({
          name: d.name || 'Bluetooth Printer',
          address: d.address,
        }));
      const unique = Array.from(new Map(merged.map((d) => [d.address, d])).values());
      return { ok: true, devices: unique };
    }

    return { ok: false, devices: [], error: 'ไม่พบไดรเวอร์เครื่องพิมพ์ Bluetooth' };
  } catch (err) {
    return {
      ok: false,
      devices: [],
      error: err?.message || 'ไม่สามารถค้นหาเครื่องพิมพ์ Bluetooth ได้',
    };
  }
}

export function formatReceiptPlainText(receipt, fallbackStoreName = 'BuddyPOS') {
  const line = '--------------------------------';
  const storeName = receipt?.storeName || receipt?.restaurantName || fallbackStoreName;
  const tableName = receipt?.tableNumber || receipt?.tableName || '-';
  const paidAt = receipt?.date || receipt?.paidAt || new Date().toLocaleString('th-TH');
  const lines = [
    storeName,
    'ใบเสร็จรับเงิน / RECEIPT',
    line,
    `โต๊ะ: ${tableName}`,
    `เวลา: ${paidAt}`,
    line,
  ];

  (receipt?.items || []).forEach((it) => {
    const qty = Number(it.quantity) || 1;
    const price = Math.round(qty * (Number(it.price_per_item) || 0)).toLocaleString();
    const name = it.item_name || it.name || 'รายการอาหาร';
    lines.push(`${name}`);
    lines.push(`  x${qty}                    ${price}`);
    if (it.notes) {
      lines.push(`  (${it.notes})`);
    }
  });

  lines.push(line);
  lines.push(`ยอดรวม (Subtotal):      ${Math.round(Number(receipt?.subtotal || 0)).toLocaleString()}`);
  if (Number(receipt?.serviceCharge || 0) > 0) {
    lines.push(
      `Service Charge (${receipt?.serviceChargeRate || 0}%):  ${Math.round(Number(receipt.serviceCharge)).toLocaleString()}`
    );
  }
  if (Number(receipt?.vat || 0) > 0) {
    lines.push(`VAT (${receipt?.vatRate || 0}%):             ${Math.round(Number(receipt.vat)).toLocaleString()}`);
  }
  lines.push(`ยอดสุทธิ (TOTAL):       ${Math.round(Number(receipt?.grandTotal || 0)).toLocaleString()}`);
  lines.push(line);
  lines.push(
    `ชำระโดย: ${receipt?.paymentMethod === 'promptpay' ? 'พร้อมเพย์ (QR)' : 'เงินสด (Cash)'}`
  );
  if (receipt?.paymentMethod === 'cash') {
    lines.push(`รับเงินสด:              ${Math.round(Number(receipt?.paymentAmount || 0)).toLocaleString()}`);
    lines.push(`เงินทอน:                ${Math.round(Number(receipt?.changeAmount || 0)).toLocaleString()}`);
  }
  lines.push(line);
  lines.push('       ขอบคุณที่ใช้บริการ');
  lines.push('\n\n');
  return lines.join('\n');
}

export async function printReceiptViaBluetooth(receipt, deviceOverride = null, fallbackStoreName = 'BuddyPOS') {
  const native = getNativeBlePrinter();
  if (!native) {
    return {
      ok: false,
      needsDevBuild: true,
      error:
        'อุปกรณ์นี้ยังไม่ได้ติดตั้ง Native Bluetooth Driver กรุณา Build แอป Android/iOS ด้วย EAS Build (ติดตั้งแพ็กเกจ react-native-thermal-receipt-printer-image-qr) เพื่อพิมพ์ออกเครื่องพิมพ์ความร้อน Bluetooth โดยตรง',
    };
  }

  const device = deviceOverride || (await getSavedBluetoothPrinter());
  if (!device?.address) {
    return {
      ok: false,
      needsPrinterSelection: true,
      error: 'ยังไม่ได้เลือกเครื่องพิมพ์ Bluetooth กรุณากดตั้งค่าเลือกเครื่องพิมพ์ก่อน',
    };
  }

  const permitted = await requestAndroidBluetoothPermissions();
  if (!permitted) {
    return { ok: false, error: 'ไม่ได้รับสิทธิ์ใช้งาน Bluetooth' };
  }

  const textPayload = formatReceiptPlainText(receipt, fallbackStoreName);

  try {
    if (native.driver === 'thermal-receipt-printer') {
      await native.api.init();
      await native.api.connectPrinter(device.address);
      await native.api.printBill(textPayload);
      return { ok: true };
    }

    if (native.driver === 'bluetooth-escpos-printer') {
      await native.manager.connect(device.address);
      await native.printer.printerInit();
      await native.printer.printText(textPayload, { encoding: 'TIS-620', codepage: 21 });
      return { ok: true };
    }

    return { ok: false, error: 'ไม่รองรับไดรเวอร์เครื่องพิมพ์นี้' };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || 'พิมพ์ใบเสร็จผ่าน Bluetooth ไม่สำเร็จ กรุณาตรวจสอบว่าเปิดเครื่องพิมพ์แล้ว',
    };
  }
}
