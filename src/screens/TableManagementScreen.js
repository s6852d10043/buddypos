// src/screens/TableManagementScreen.js
import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  SafeAreaView,
  StatusBar,
  ScrollView,
  TextInput,
  Alert,
  Platform,
  ActivityIndicator,
  Modal,
  Image,
  Share,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import QRCodeLib from 'qrcode';
import * as Clipboard from 'expo-clipboard';
import { supabase } from '../lib/supabase';
import Icon from '../theme/Icon';
import { colors, spacing, radius, fontSize, shadow } from '../theme';
import { showAppAlert, showAppConfirm } from '../components/AppDialogHost';

export default function TableManagementScreen({ store, onBack }) {
  const restaurantId = store?.restaurantId || store?.id;
  const [restaurantName, setRestaurantName] = useState(
    store?.restaurantName || store?.name || 'ร้านค้าของคุณ'
  );
  const [storeLogoUrl, setStoreLogoUrl] = useState(store?.image_url || null);

  const [tables, setTables] = useState([]);
  const [loading, setLoading] = useState(true);

  // State สำหรับ Modal เพิ่ม/แก้ไขเดี่ยว
  const [singleModalVisible, setSingleModalVisible] = useState(false);
  const [editingTable, setEditingTable] = useState(null);
  const [tableNumber, setTableNumber] = useState('');
  const [tableCapacity, setTableCapacity] = useState('4');

  // State สำหรับ Modal สร้างทีละหลายโต๊ะ
  const [bulkModalVisible, setBulkModalVisible] = useState(false);
  const [bulkCount, setBulkCount] = useState('5');
  const [prefix, setPrefix] = useState('โต๊ะ ');

  // State สำหรับ Modal แสดง QR Code ประจำโต๊ะ
  const [qrModalVisible, setQrModalVisible] = useState(false);
  const [selectedTableForQr, setSelectedTableForQr] = useState(null);

  // State ใหม่: ระบบพิมพ์ QR Code / บาร์โค้ด
  const [printModalVisible, setPrintModalVisible] = useState(false);
  const [selectedTableIds, setSelectedTableIds] = useState([]);
  const [printWidthCm, setPrintWidthCm] = useState('5'); // ขนาดความกว้าง (cm)
  const [printHeightCm, setPrintHeightCm] = useState('5'); // ขนาดความสูง (cm)

  // State โหมดเลือกหลายโต๊ะเพื่อลบพร้อมกัน
  const [selectMode, setSelectMode] = useState(false);
  const [bulkDeleteIds, setBulkDeleteIds] = useState([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const [submitting, setSubmitting] = useState(false);

  // Synchronous locks & lifecycle guards
  const isMountedRef = useRef(true);
  const isSavingTableRef = useRef(false);
  const isBulkAddingRef = useRef(false);
  const isDeletingTableRef = useRef(false);
  const isResettingQrRef = useRef(false);

  const BASE_ORDER_URL = Platform.OS === 'web' && typeof window !== 'undefined'
    ? `${window.location.origin}`
    : 'https://buddypos-beta.vercel.app';

  const generateUniqueToken = () => {
    return Math.random().toString(36).substring(2, 10) + Date.now().toString(36).slice(-4);
  };

  // จัดรูปแบบชื่อโต๊ะให้เป็นมาตรฐานเดียวกัน (เช่น แก้คำพิมพ์ผิด "โต็ะ" -> "โต๊ะ", "โต๊ะ1" -> "โต๊ะ 1", "1" -> "โต๊ะ 1")
  const formatTableDisplayName = (raw) => {
    let cleaned = (raw || '')
      .trim()
      .replace(/โต็ะ/g, 'โต๊ะ')
      .replace(/\s+/g, ' ');
    if (/^\d+$/.test(cleaned)) {
      return `โต๊ะ ${parseInt(cleaned, 10)}`;
    }
    const matchThaiTable = cleaned.match(/^โต๊ะ\s*(\d+)$/);
    if (matchThaiTable) {
      return `โต๊ะ ${parseInt(matchThaiTable[1], 10)}`;
    }
    return cleaned;
  };

  // คีย์เปรียบเทียบชื่อโต๊ะแบบไม่สนเว้นวรรค ตัวพิมพ์เล็ก-ใหญ่ หรือคำพิมพ์ผิด "โต็ะ"
  const getTableComparisonKey = (raw) => {
    return formatTableDisplayName(raw)
      .replace(/\s+/g, '')
      .toLowerCase();
  };

  // ดึงเลขประจำโต๊ะ (เช่น "โต๊ะ 1", "โต๊ะ1", "โต็ะ 1", "1" -> 1) เพื่อป้องกันเลขโต๊ะชนกันในร้านเดียวกัน
  const getTableNumericId = (raw) => {
    const cleaned = (raw || '').trim().replace(/โต็ะ/g, 'โต๊ะ');
    const match = cleaned.match(/^(?:โต๊ะ|table|t)?\s*(\d+)$/i);
    return match ? parseInt(match[1], 10) : null;
  };

  const sortTablesNaturally = (list) => {
    return [...(list || [])].sort((a, b) => {
      const numA = parseInt((a.table_number || '').replace(/\D/g, '') || '999999', 10);
      const numB = parseInt((b.table_number || '').replace(/\D/g, '') || '999999', 10);
      if (numA !== numB) return numA - numB;
      return (a.table_number || '').localeCompare(b.table_number || '', 'th');
    });
  };

  const getTableUrl = (table) => {
    if (!table) return '';
    const token = table.qr_token || table.id;
    return `${BASE_ORDER_URL}?token=${token}`;
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (restaurantId) {
      fetchStoreInfo();
      fetchTables();
    }
  }, [restaurantId]);

  const fetchStoreInfo = async () => {
    try {
      const { data } = await supabase
        .from('restaurants')
        .select('name, image_url')
        .eq('id', restaurantId)
        .maybeSingle();
      if (!isMountedRef.current) return;
      if (data?.name) setRestaurantName(data.name);
      if (data?.image_url !== undefined) setStoreLogoUrl(data.image_url || null);
    } catch (e) {
      console.warn('Fetch store info error:', e);
    }
  };

  const fetchTables = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('tables')
        .select('*')
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: true });

      if (error) throw error;
      if (isMountedRef.current) {
        setTables(sortTablesNaturally(data || []));
      }
    } catch (error) {
      console.error('Fetch Tables Error:', error);
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  const openSingleModal = (table = null) => {
    if (table) {
      setEditingTable(table);
      setTableNumber(table.table_number);
      setTableCapacity(String(table.capacity || 4));
    } else {
      setEditingTable(null);
      setTableNumber('');
      setTableCapacity('4');
    }
    setSingleModalVisible(true);
  };

  const openQrModal = (table) => {
    setSelectedTableForQr(table);
    setQrModalVisible(true);
  };

  // เปิด Modal เลือกพิมพ์โต๊ะ
  const openPrintModal = (table = null) => {
    if (table) {
      setSelectedTableIds([table.id]);
    } else {
      // ค่าเริ่มต้นเลือกทุกโต๊ะ
      setSelectedTableIds(tables.map((t) => t.id));
    }
    setPrintModalVisible(true);
  };

  const toggleSelectTable = (id) => {
    if (selectedTableIds.includes(id)) {
      setSelectedTableIds(selectedTableIds.filter((tId) => tId !== id));
    } else {
      setSelectedTableIds([...selectedTableIds, id]);
    }
  };

  const toggleSelectAll = () => {
    if (selectedTableIds.length === tables.length) {
      setSelectedTableIds([]);
    } else {
      setSelectedTableIds(tables.map((t) => t.id));
    }
  };

  const findDuplicateTable = (candidateName, tableList, ignoreId = null) => {
    const targetKey = getTableComparisonKey(candidateName);
    const targetNum = getTableNumericId(candidateName);

    return (tableList || []).find((t) => {
      if (ignoreId && t.id === ignoreId) return false;
      const existingKey = getTableComparisonKey(t.table_number);
      if (existingKey === targetKey) return true;
      const existingNum = getTableNumericId(t.table_number);
      if (targetNum !== null && existingNum !== null && targetNum === existingNum) {
        return true;
      }
      return false;
    });
  };

  const handleSaveSingleTable = async () => {
    if (isSavingTableRef.current) return;

    const normalizedName = formatTableDisplayName(tableNumber);
    if (!normalizedName) {
      const msg = 'กรุณากรอกชื่อหรือหมายเลขโต๊ะ';
      showAppAlert('คำเตือน', msg, { type: 'warning' });
      return;
    }

    const localDup = findDuplicateTable(normalizedName, tables, editingTable?.id);
    if (localDup) {
      const msg = `โต๊ะ "${normalizedName}" ซ้ำกับ "${localDup.table_number}" ที่มีอยู่ในร้านแล้ว กรุณาใช้ชื่อหรือหมายเลขอื่น`;
      showAppAlert('ชื่อโต๊ะซ้ำในร้าน', msg, { type: 'warning' });
      return;
    }

    try {
      isSavingTableRef.current = true;
      setSubmitting(true);

      // ตรวจสอบซ้ำกับฐานข้อมูลล่าสุดของร้านนี้อีกชั้นก่อนบันทึก
      const { data: latestTables } = await supabase
        .from('tables')
        .select('id, table_number')
        .eq('restaurant_id', restaurantId);

      const dbDup = findDuplicateTable(normalizedName, latestTables || tables, editingTable?.id);
      if (dbDup) {
        const msg = `โต๊ะ "${normalizedName}" ซ้ำกับ "${dbDup.table_number}" ที่มีอยู่ในร้านแล้ว กรุณาใช้ชื่อหรือหมายเลขอื่น`;
        showAppAlert('ชื่อโต๊ะซ้ำในร้าน', msg, { type: 'warning' });
        return;
      }

      const parsedCapacity = Math.max(1, parseInt(String(tableCapacity || '4').replace(/[^0-9]/g, ''), 10) || 4);

      if (editingTable) {
        const { error } = await supabase
          .from('tables')
          .update({ table_number: normalizedName, capacity: parsedCapacity })
          .eq('id', editingTable.id);

        if (error) throw error;
      } else {
        const { error } = await supabase.from('tables').insert([
          {
            restaurant_id: restaurantId,
            table_number: normalizedName,
            capacity: parsedCapacity,
            status: 'available',
            qr_token: generateUniqueToken(),
          },
        ]);

        if (error) throw error;
      }

      if (isMountedRef.current) {
        setSingleModalVisible(false);
        fetchTables();
      }
    } catch (error) {
      console.error('Save Table Error:', error);
      const errorMsg = error.message || 'ไม่สามารถบันทึกข้อมูลได้';
      showAppAlert('เกิดข้อผิดพลาด', errorMsg, { type: 'error' });
    } finally {
      isSavingTableRef.current = false;
      if (isMountedRef.current) {
        setSubmitting(false);
      }
    }
  };

  const handleBulkCreateTables = async () => {
    if (isBulkAddingRef.current) return;

    const count = parseInt(bulkCount, 10);
    if (isNaN(count) || count <= 0) {
      const msg = 'กรุณาระบุจำนวนโต๊ะที่ถูกต้อง';
      showAppAlert('คำเตือน', msg, { type: 'warning' });
      return;
    }

    try {
      isBulkAddingRef.current = true;
      setSubmitting(true);

      const { data: latestTables } = await supabase
        .from('tables')
        .select('id, table_number')
        .eq('restaurant_id', restaurantId);

      const currentTables = latestTables || tables || [];
      const cleanPrefix = (prefix || 'โต๊ะ ').replace(/โต็ะ/g, 'โต๊ะ');
      const newTables = [];
      const simulatedList = [...currentTables];
      let candidateNum = 1;

      while (newTables.length < count && candidateNum <= 5000) {
        const candidateName = formatTableDisplayName(`${cleanPrefix}${candidateNum}`);
        const conflict = findDuplicateTable(candidateName, simulatedList);
        if (!conflict) {
          const newEntry = {
            restaurant_id: restaurantId,
            table_number: candidateName,
            status: 'available',
            qr_token: generateUniqueToken(),
          };
          newTables.push(newEntry);
          simulatedList.push(newEntry);
        }
        candidateNum++;
      }

      const { error } = await supabase.from('tables').insert(newTables);
      if (error) throw error;

      if (isMountedRef.current) {
        setBulkModalVisible(false);
        fetchTables();
      }
    } catch (error) {
      console.error('Bulk Create Error:', error);
      const errorMsg = error.message || 'ไม่สามารถสร้างโต๊ะได้';
      showAppAlert('เกิดข้อผิดพลาด', errorMsg, { type: 'error' });
    } finally {
      isBulkAddingRef.current = false;
      if (isMountedRef.current) {
        setSubmitting(false);
      }
    }
  };

  const handleDeleteTable = (table) => {
    if (isDeletingTableRef.current) return;

    if (table.status === 'occupied') {
      const msg = `ไม่สามารถลบ ${table.table_number} ได้ เนื่องจากกำลังมีลูกค้าใช้งานอยู่ (กรุณาเช็กบิลหรือเคลียร์โต๊ะก่อนลบ)`;
      showAppAlert('ไม่สามารถลบโต๊ะได้', msg, { type: 'error' });
      return;
    }

    const confirmAction = async () => {
      if (isDeletingTableRef.current) return;
      try {
        isDeletingTableRef.current = true;
        setLoading(true);
        const { error } = await supabase
          .from('tables')
          .delete()
          .eq('id', table.id);

        if (error) throw error;
        if (isMountedRef.current) {
          fetchTables();
        }
      } catch (error) {
        console.error('Delete Table Error:', error);
      } finally {
        isDeletingTableRef.current = false;
        if (isMountedRef.current) {
          setLoading(false);
        }
      }
    };

    showAppConfirm(
      'ยืนยันการลบ',
      `คุณต้องการลบ "${table.table_number}" ใช่หรือไม่?`,
      confirmAction,
      { tone: 'danger', confirmLabel: 'ลบ' }
    );
  };

  // -------------------------------------------------------------
  // โหมดเลือกหลายโต๊ะเพื่อลบพร้อมกัน (Multi-Select Bulk Delete)
  // -------------------------------------------------------------
  const deletableTables = tables.filter((t) => t.status !== 'occupied');
  const isAllDeletableSelected =
    deletableTables.length > 0 &&
    deletableTables.every((t) => bulkDeleteIds.includes(t.id));

  const handleToggleSelectMode = () => {
    setSelectMode((prev) => {
      if (prev) setBulkDeleteIds([]);
      return !prev;
    });
  };

  const handleToggleBulkSelect = (table) => {
    if (table.status === 'occupied') {
      showAppAlert(
        'ไม่สามารถเลือกโต๊ะนี้ได้',
        `${table.table_number} กำลังมีลูกค้าใช้งานอยู่ กรุณาเช็กบิลหรือเคลียร์โต๊ะก่อนลบ`,
        { type: 'warning' }
      );
      return;
    }
    setBulkDeleteIds((prev) =>
      prev.includes(table.id)
        ? prev.filter((id) => id !== table.id)
        : [...prev, table.id]
    );
  };

  const handleToggleSelectAllDeletable = () => {
    if (isAllDeletableSelected) {
      setBulkDeleteIds([]);
    } else {
      setBulkDeleteIds(deletableTables.map((t) => t.id));
    }
  };

  const handleBulkDeleteTables = () => {
    if (isDeletingTableRef.current || bulkDeleting) return;
    const targetTables = tables.filter(
      (t) => bulkDeleteIds.includes(t.id) && t.status !== 'occupied'
    );
    if (targetTables.length === 0) {
      showAppAlert('ยังไม่ได้เลือกโต๊ะ', 'กรุณาแตะเลือกโต๊ะว่างที่ต้องการลบอย่างน้อย 1 โต๊ะ', {
        type: 'warning',
      });
      return;
    }

    const targetIds = targetTables.map((t) => t.id);
    const previewNames = targetTables
      .slice(0, 5)
      .map((t) => t.table_number)
      .join(', ');
    const moreText =
      targetTables.length > 5 ? ` และอีก ${targetTables.length - 5} โต๊ะ` : '';

    showAppConfirm(
      `ยืนยันการลบ ${targetTables.length} โต๊ะพร้อมกัน`,
      `คุณต้องการลบโต๊ะที่เลือกทั้งหมด ${targetTables.length} โต๊ะ (${previewNames}${moreText}) ใช่หรือไม่?\n\nQR Code ของโต๊ะเหล่านี้จะไม่สามารถใช้งานได้อีก`,
      async () => {
        if (isDeletingTableRef.current) return;
        try {
          isDeletingTableRef.current = true;
          if (isMountedRef.current) setBulkDeleting(true);
          const { error } = await supabase
            .from('tables')
            .delete()
            .in('id', targetIds)
            .eq('restaurant_id', restaurantId);

          if (error) throw error;
          if (isMountedRef.current) {
            setBulkDeleteIds([]);
            setSelectMode(false);
            await fetchTables();
            showAppAlert(
              'ลบโต๊ะสำเร็จ',
              `ลบโต๊ะทั้งหมด ${targetTables.length} โต๊ะเรียบร้อยแล้ว`,
              { type: 'success' }
            );
          }
        } catch (error) {
          console.error('Bulk Delete Tables Error:', error);
          if (isMountedRef.current) {
            showAppAlert('เกิดข้อผิดพลาด', error.message || 'ไม่สามารถลบโต๊ะที่เลือกได้', {
              type: 'error',
            });
          }
        } finally {
          isDeletingTableRef.current = false;
          if (isMountedRef.current) setBulkDeleting(false);
        }
      },
      { tone: 'danger', confirmLabel: `ยืนยันลบ ${targetTables.length} โต๊ะ`, requireDeleteWord: true }
    );
  };

  const handleRegenerateToken = async (table) => {
    if (isResettingQrRef.current) return;

    const confirmAction = async () => {
      if (isResettingQrRef.current) return;
      try {
        isResettingQrRef.current = true;
        setSubmitting(true);
        const newToken = generateUniqueToken();

        const { error } = await supabase
          .from('tables')
          .update({ qr_token: newToken })
          .eq('id', table.id);

        if (error) throw error;

        const updatedTable = { ...table, qr_token: newToken };
        if (isMountedRef.current) {
          setSelectedTableForQr(updatedTable);
          fetchTables();
        }

        const msg = 'เปลี่ยนลิงก์ QR Code ใหม่เรียบร้อยแล้ว (ลิงก์เก่าจะไม่สามารถใช้งานได้อีก)';
        showAppAlert('สำเร็จ', msg, { type: 'success' });

      } catch (error) {
        console.error('Regenerate Token Error:', error);
        const errorMsg = error.message || 'ไม่สามารถเปลี่ยนลิงก์ได้';
        showAppAlert('เกิดข้อผิดพลาด', errorMsg, { type: 'error' });
      } finally {
        isResettingQrRef.current = false;
        if (isMountedRef.current) {
          setSubmitting(false);
        }
      }
    };

    showAppConfirm(
      'ยืนยันการเปลี่ยน QR Code',
      `คุณต้องการรีเซ็ตและสร้างลิงก์ใหม่สำหรับ "${table.table_number}" ใช่หรือไม่?\n\n(QR Code เก่าที่เคยปริ้นท์ไว้จะใช้ไม่ได้ทันที)`,
      confirmAction,
      { tone: 'danger', confirmLabel: 'เปลี่ยนลิงก์ใหม่' }
    );
  };

  const copyTableUrl = async (table) => {
    const url = getTableUrl(table);
    if (!url) return;
    try {
      if (Platform.OS === 'web' && navigator?.clipboard) {
        await navigator.clipboard.writeText(url);
      } else {
        await Clipboard.setStringAsync(url);
      }
      const msg = 'คัดลอกลิงก์ประจำโต๊ะเรียบร้อยแล้ว!';
      showAppAlert('สำเร็จ', msg, { type: 'success' });
    } catch (err) {
      console.error('Copy Table URL Error:', err);
      showAppAlert('เกิดข้อผิดพลาด', 'ไม่สามารถคัดลอกลิงก์ได้', { type: 'error' });
    }
  };

  // Helper: สร้าง QR Code เป็น SVG ในตัว (คมชัด 100% ไม่ง้อเว็บนอก โหลดทันทุกเครื่อง)
  const buildQrSvgMarkup = (text) => {
    try {
      const qr = QRCodeLib.create(String(text || ''), { errorCorrectionLevel: 'H' });
      const size = qr.modules.size;
      const data = qr.modules.data;
      let path = '';
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (data[r * size + c]) {
            path += `M${c},${r}h1v1h-1z`;
          }
        }
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" class="qr-img"><rect width="100%" height="100%" fill="#ffffff"/><path d="${path}" fill="#000000"/></svg>`;
    } catch (e) {
      const fallbackUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&ecc=H&data=${encodeURIComponent(text || '')}`;
      return `<img src="${fallbackUrl}" class="qr-img" />`;
    }
  };

  // ฟังก์ชันคำสั่งพิมพ์ระบบ QR Code (รองรับทุกเครื่อง/เบราว์เซอร์ ไม่ติด Pop-up Blocker)
  const handleExecutePrint = () => {
    const selectedTables = tables.filter((t) => selectedTableIds.includes(t.id));

    if (selectedTables.length === 0) {
      const msg = 'กรุณาเลือกอย่างน้อย 1 โต๊ะเพื่อทำการพิมพ์';
      showAppAlert('คำเตือน', msg, { type: 'warning' });
      return;
    }

    const wCm = Math.max(3, Math.min(20, parseFloat(printWidthCm) || 5));
    const hCm = Math.max(3, Math.min(28, parseFloat(printHeightCm) || 5));

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const escHtml = (s) =>
        String(s ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');

      let qrCardsHtml = '';
      const showCenterLogo = Boolean(storeLogoUrl);

      selectedTables.forEach((table) => {
        const url = getTableUrl(table);
        const qrSvg = buildQrSvgMarkup(url);

        qrCardsHtml += `
          <div class="qr-card" style="width: ${wCm}cm; height: ${hCm}cm;">
            <div class="store-name">${escHtml(restaurantName)}</div>
            <div class="table-name">${escHtml(table.table_number)}</div>
            <div class="qr-wrap">
              ${qrSvg}
              ${showCenterLogo ? `<div class="center-logo-box"><img src="${escHtml(storeLogoUrl)}" class="center-logo-img" /></div>` : ''}
            </div>
            <div class="scan-tip">สแกนเพื่อสั่งอาหาร</div>
          </div>
        `;
      });

      const printHtml = `<!DOCTYPE html>
<html lang="th">
  <head>
    <meta charset="utf-8" />
    <title>พิมพ์ QR Code โต๊ะอาหาร - ${escHtml(restaurantName)}</title>
    <style>
      @page { margin: 10mm; }
      * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body {
        font-family: -apple-system, BlinkMacSystemFont, "Sarabun", "Noto Sans Thai", sans-serif;
        margin: 0;
        padding: 10px;
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
        background-color: #ffffff;
      }
      .qr-card {
        border: 2px dashed #333;
        border-radius: 8px;
        padding: 8px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: space-between;
        text-align: center;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .store-name {
        font-size: 10pt;
        color: #555;
        font-weight: bold;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 100%;
      }
      .table-name {
        font-size: 14pt;
        font-weight: bold;
        color: #000;
        margin: 2px 0;
      }
      .qr-wrap {
        position: relative;
        width: 68%;
        aspect-ratio: 1 / 1;
        max-height: 58%;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .qr-img {
        width: 100%;
        height: 100%;
        display: block;
      }
      .center-logo-box {
        position: absolute;
        width: 24%;
        height: 24%;
        background: #ffffff;
        border-radius: 6px;
        padding: 2px;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .center-logo-img {
        width: 100%;
        height: 100%;
        border-radius: 4px;
        object-fit: cover;
      }
      .scan-tip {
        font-size: 8pt;
        color: #666;
      }
    </style>
  </head>
  <body>
    ${qrCardsHtml}
  </body>
</html>`;

      try {
        // พิมพ์ผ่าน hidden iframe ในหน้าเดิม เพื่อหลีกเลี่ยง Pop-up Blocker บนทุกเครื่องและมือถือ
        const oldFrame = document.getElementById('buddypos-qr-print-frame');
        if (oldFrame && oldFrame.parentNode) {
          oldFrame.parentNode.removeChild(oldFrame);
        }

        const iframe = document.createElement('iframe');
        iframe.id = 'buddypos-qr-print-frame';
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = '0';
        iframe.style.visibility = 'hidden';
        document.body.appendChild(iframe);

        const iframeDoc = iframe.contentWindow?.document;
        if (!iframeDoc) {
          throw new Error('ไม่สามารถเตรียมหน้าพิมพ์ได้');
        }

        iframeDoc.open();
        iframeDoc.write(printHtml);
        iframeDoc.close();

        const triggerPrint = () => {
          try {
            iframe.contentWindow?.focus();
            iframe.contentWindow?.print();
          } catch (printErr) {
            console.warn('Iframe print error:', printErr);
          }
          setTimeout(() => {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
          }, 60000);
        };

        // รอให้รูปโลโก้ (ถ้ามี) โหลดเสร็จก่อนพิมพ์ หรือสูงสุด 1.5 วินาที
        const imgs = Array.from(iframeDoc.querySelectorAll('img'));
        if (imgs.length === 0) {
          setTimeout(triggerPrint, 120);
        } else {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            setTimeout(triggerPrint, 120);
          };
          let remaining = imgs.length;
          const onImgDone = () => {
            remaining -= 1;
            if (remaining <= 0) finish();
          };
          imgs.forEach((img) => {
            if (img.complete) {
              onImgDone();
            } else {
              img.addEventListener('load', onImgDone, { once: true });
              img.addEventListener('error', onImgDone, { once: true });
            }
          });
          setTimeout(finish, 1500);
        }

        setPrintModalVisible(false);
      } catch (err) {
        console.error('Print QR Error:', err);
        showAppAlert(
          'ไม่สามารถเปิดหน้าพิมพ์ได้',
          'เบราว์เซอร์เครื่องนี้ไม่รองรับการสั่งพิมพ์โดยตรง กรุณาลองเปิดผ่าน Chrome หรือ Safari ครับ',
          { type: 'error' }
        );
      }
    } else {
      const lines = selectedTables.map((t) => `${t.table_number}: ${getTableUrl(t)}`);
      Share.share({
        title: `QR Code โต๊ะอาหาร - ${restaurantName}`,
        message: `ลิงก์สั่งอาหารประจำโต๊ะ (${restaurantName})\n\n${lines.join('\n\n')}`,
      }).catch((err) => console.warn('Share tables error:', err));
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.surface} />
      
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={onBack} activeOpacity={0.7}>
          <Icon name="chevron-back" size={18} color={colors.primary} />
          <Text style={styles.backBtnText}>กลับแดชบอร์ด</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>{restaurantName}</Text>
        <View style={{ width: 80 }} />
      </View>

      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.sectionHeader}>
          <View>
            <View style={styles.sectionTitleRow}>
              <Icon name="grid-outline" size={20} color={colors.primary} />
              <Text style={styles.sectionTitle}>จัดการโต๊ะในร้าน</Text>
            </View>
            <Text style={styles.subTitle}>จำนวนโต๊ะทั้งหมด: {tables.length} โต๊ะ</Text>
          </View>
          
          <View style={styles.headerActions}>
            <TouchableOpacity style={styles.printHeaderBtn} onPress={() => openPrintModal()}>
              <Icon name="print-outline" size={16} color={colors.textOnPrimary} />
              <Text style={styles.printHeaderBtnText}>พิมพ์ QR โต๊ะ</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.addBulkBtn} onPress={() => setBulkModalVisible(true)}>
              <Icon name="add-circle-outline" size={16} color={colors.textOnPrimary} />
              <Text style={styles.addBulkBtnText}>สร้างหลายโต๊ะ</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.addSingleBtn} onPress={() => openSingleModal()}>
              <Icon name="add" size={16} color={colors.textSecondary} />
              <Text style={styles.addSingleBtnText}>เพิ่มเดี่ยว</Text>
            </TouchableOpacity>

            {tables.length > 0 && (
              <TouchableOpacity
                style={[styles.multiSelectToggleBtn, selectMode && styles.multiSelectToggleBtnActive]}
                onPress={handleToggleSelectMode}
                activeOpacity={0.8}
              >
                <Icon
                  name={selectMode ? 'close-circle-outline' : 'checkbox-outline'}
                  size={16}
                  color={selectMode ? '#FFFFFF' : colors.danger}
                />
                <Text
                  style={[
                    styles.multiSelectToggleText,
                    selectMode && styles.multiSelectToggleTextActive,
                  ]}
                >
                  {selectMode ? 'ออกจากโหมดเลือก' : 'เลือกหลายโต๊ะ'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* แถบจัดการเมื่อเปิดโหมดเลือกหลายโต๊ะ */}
        {selectMode && tables.length > 0 && (
          <View style={styles.bulkBar}>
            <View style={styles.bulkBarLeft}>
              <TouchableOpacity
                style={styles.bulkSelectAllBtn}
                onPress={handleToggleSelectAllDeletable}
                activeOpacity={0.8}
              >
                <Icon
                  name={isAllDeletableSelected ? 'checkbox' : 'square-outline'}
                  size={19}
                  color={isAllDeletableSelected ? colors.primary : colors.textSecondary}
                />
                <Text style={styles.bulkSelectAllText}>
                  เลือกโต๊ะว่างทั้งหมด ({deletableTables.length})
                </Text>
              </TouchableOpacity>
              <View style={styles.bulkCountPill}>
                <Text style={styles.bulkCountPillText}>เลือกไว้ {bulkDeleteIds.length} โต๊ะ</Text>
              </View>
            </View>

            <View style={styles.bulkBarRight}>
              <TouchableOpacity
                style={styles.bulkCancelBtn}
                onPress={handleToggleSelectMode}
                disabled={bulkDeleting}
              >
                <Text style={styles.bulkCancelText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.bulkDeleteBtn,
                  (bulkDeleteIds.length === 0 || bulkDeleting) && { opacity: 0.45 },
                ]}
                onPress={handleBulkDeleteTables}
                disabled={bulkDeleteIds.length === 0 || bulkDeleting}
                activeOpacity={0.85}
              >
                {bulkDeleting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Icon name="trash-outline" size={15} color="#FFFFFF" />
                    <Text style={styles.bulkDeleteText}>
                      ลบที่เลือก ({bulkDeleteIds.length})
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}

        {loading ? (
          <ActivityIndicator color={colors.primary} style={{ marginVertical: 30 }} />
        ) : tables.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconWrap}>
              <Icon name="grid-outline" size={28} color={colors.textFaint} />
            </View>
            <Text style={styles.emptyText}>ยังไม่มีโต๊ะในระบบ</Text>
            <TouchableOpacity style={styles.addBtnModal} onPress={() => setBulkModalVisible(true)}>
              <Icon name="add" size={16} color={colors.textOnPrimary} />
              <Text style={styles.addBtnModalText}>สร้างโต๊ะแบบรวดเร็ว</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.gridContainer}>
            {tables.map((item) => {
              const isSelectedForDelete = bulkDeleteIds.includes(item.id);
              const isOccupied = item.status === 'occupied';
              const CardWrapper = selectMode ? TouchableOpacity : View;
              return (
                <CardWrapper
                  key={item.id}
                  style={[
                    styles.tableCard,
                    selectMode && isSelectedForDelete && styles.tableCardSelectedDelete,
                    selectMode && isOccupied && styles.tableCardOccupiedDisabled,
                  ]}
                  {...(selectMode
                    ? { onPress: () => handleToggleBulkSelect(item), activeOpacity: 0.8 }
                    : {})}
                >
                  <View style={styles.tableCardHeader}>
                    {selectMode && (
                      <View style={{ marginRight: 10, justifyContent: 'center' }}>
                        <Icon
                          name={
                            isOccupied
                              ? 'lock-closed-outline'
                              : isSelectedForDelete
                              ? 'checkbox'
                              : 'square-outline'
                          }
                          size={22}
                          color={
                            isOccupied
                              ? colors.textFaint
                              : isSelectedForDelete
                              ? colors.danger
                              : colors.textSecondary
                          }
                        />
                      </View>
                    )}
                    <View style={{ flex: 1 }}>
                      <Text style={styles.tableName}>{item.table_number}</Text>
                      <Text style={{ fontSize: 11, color: colors.textMuted, marginTop: 2 }}>
                        {item.capacity || 4} ที่นั่ง
                        {selectMode && isOccupied ? ' • มีลูกค้า (ลบไม่ได้)' : ''}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.statusBadge,
                        { backgroundColor: isOccupied ? colors.dangerSoft : colors.successSoft },
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusText,
                          { color: isOccupied ? colors.danger : colors.primary },
                        ]}
                      >
                        {isOccupied ? 'มีลูกค้า' : 'ว่าง'}
                      </Text>
                    </View>
                  </View>

                  {!selectMode && (
                    <>
                      {/* ปุ่มเปิดดู QR Code ประจำโต๊ะ */}
                      <TouchableOpacity
                        style={styles.qrBtn}
                        onPress={() => openQrModal(item)}
                        activeOpacity={0.7}
                      >
                        <Icon name="qr-code-outline" size={15} color={colors.textSecondary} />
                        <Text style={styles.qrBtnText}>ดู QR Code / ลิงก์</Text>
                      </TouchableOpacity>

                      <View style={styles.cardActions}>
                        <TouchableOpacity style={styles.actionBtnEdit} onPress={() => openSingleModal(item)}>
                          <Icon name="create-outline" size={14} color={colors.info} />
                          <Text style={styles.actionBtnEditText}>แก้ไข</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.actionBtnPrint} onPress={() => openPrintModal(item)}>
                          <Icon name="print-outline" size={14} color={colors.primary} />
                          <Text style={styles.actionBtnPrintText}>พิมพ์</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.actionBtnDelete} onPress={() => handleDeleteTable(item)}>
                          <Icon name="trash-outline" size={14} color={colors.danger} />
                          <Text style={styles.actionBtnDeleteText}>ลบ</Text>
                        </TouchableOpacity>
                      </View>
                    </>
                  )}
                </CardWrapper>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* ------------------------------------------------------------- */}
      {/* MODAL 1: แสดง QR Code ประจำโต๊ะ */}
      {/* ------------------------------------------------------------- */}
      <Modal visible={qrModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { alignItems: 'center' }]}>
            <View style={styles.modalTitleRow}>
              <Icon name="qr-code-outline" size={20} color={colors.primary} />
              <Text style={styles.modalTitle}>QR Code สั่งอาหาร</Text>
            </View>
            <Text style={styles.qrStoreNameText}>ร้าน: {restaurantName}</Text>
            <Text style={styles.qrTableName}>{selectedTableForQr?.table_number}</Text>

            {selectedTableForQr && (
              <View style={styles.qrContainer}>
                <View style={styles.qrInnerWrap}>
                  <QRCode
                    value={getTableUrl(selectedTableForQr)}
                    size={180}
                    ecl="H"
                  />
                  {storeLogoUrl && (
                    <View style={styles.qrCenterLogoBadge}>
                      <Image source={{ uri: storeLogoUrl }} style={styles.qrCenterLogoImg} />
                    </View>
                  )}
                </View>
              </View>
            )}

            <Text style={styles.urlLabel}>ลิงก์ประจำโต๊ะ (ปลอดภัยสูง):</Text>
            <Text style={styles.urlText} numberOfLines={2}>
              {getTableUrl(selectedTableForQr)}
            </Text>

            <View style={{ flexDirection: 'row', gap: 8, width: '100%', marginBottom: 8 }}>
              <TouchableOpacity
                style={[styles.copyBtn, { flex: 1, marginBottom: 0 }]}
                onPress={() => copyTableUrl(selectedTableForQr)}
              >
                <Icon name="copy-outline" size={16} color={colors.textOnPrimary} />
                <Text style={styles.copyBtnText}>คัดลอกลิงก์</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.copyBtn, { flex: 1, marginBottom: 0, backgroundColor: colors.primary }]}
                onPress={() => {
                  setQrModalVisible(false);
                  openPrintModal(selectedTableForQr);
                }}
              >
                <Icon name="print-outline" size={16} color={colors.textOnPrimary} />
                <Text style={styles.copyBtnText}>สั่งพิมพ์</Text>
              </TouchableOpacity>
            </View>

            {/* ปุ่มกดสุ่ม / เปลี่ยนลิงก์โต๊ะใหม่ */}
            <TouchableOpacity
              style={styles.resetTokenBtn}
              onPress={() => handleRegenerateToken(selectedTableForQr)}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator color={colors.warning} size="small" />
              ) : (
                <View style={styles.resetTokenRow}>
                  <Icon name="refresh-outline" size={16} color={colors.warning} />
                  <Text style={styles.resetTokenBtnText}>สร้าง QR Code / ลิงก์ใหม่</Text>
                </View>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.closeQrBtn}
              onPress={() => setQrModalVisible(false)}
            >
              <Text style={styles.closeQrBtnText}>ปิดหน้าต่าง</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ------------------------------------------------------------- */}
      {/* MODAL 4 (NEW): ตั้งค่าและเลือโต๊ะที่จะพิมพ์ QR Code / บาร์โค้ด */}
      {/* ------------------------------------------------------------- */}
      <Modal visible={printModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalTitleRow}>
              <Icon name="print-outline" size={20} color={colors.primary} />
              <Text style={styles.modalTitle}>พิมพ์ QR Code ประจำโต๊ะ</Text>
            </View>

            {/* ส่วนที่ 1: ตั้งค่าขนาดรูปภาพพิมพ์ (cm) */}
            <Text style={styles.inputLabel}>กำหนดขนาดภาพพิมพ์ (หน่วย: ซม. / cm)</Text>
            <View style={styles.dimensionRow}>
              <View style={styles.dimensionInputContainer}>
                <Text style={styles.dimensionUnitLabel}>กว้าง</Text>
                <TextInput
                  style={styles.dimensionInput}
                  keyboardType="numeric"
                  value={printWidthCm}
                  onChangeText={setPrintWidthCm}
                  placeholder="5"
                  placeholderTextColor={colors.textFaint}
                />
                <Text style={styles.unitText}>cm</Text>
              </View>

              <Text style={styles.dimensionMultiply}>×</Text>

              <View style={styles.dimensionInputContainer}>
                <Text style={styles.dimensionUnitLabel}>สูง</Text>
                <TextInput
                  style={styles.dimensionInput}
                  keyboardType="numeric"
                  value={printHeightCm}
                  onChangeText={setPrintHeightCm}
                  placeholder="5"
                  placeholderTextColor={colors.textFaint}
                />
                <Text style={styles.unitText}>cm</Text>
              </View>
            </View>

            {/* ปุ่มลัดเลือกขนาดมาตรฐาน */}
            <View style={styles.presetContainer}>
              {[
                { label: '5x5 cm', w: '5', h: '5' },
                { label: '7x7 cm', w: '7', h: '7' },
                { label: '10x10 cm', w: '10', h: '10' },
                { label: '8x5 cm', w: '8', h: '5' },
              ].map((item) => (
                <TouchableOpacity
                  key={item.label}
                  style={styles.presetBtn}
                  onPress={() => {
                    setPrintWidthCm(item.w);
                    setPrintHeightCm(item.h);
                  }}
                >
                  <Text style={styles.presetBtnText}>{item.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* ส่วนที่ 2: เลือกโต๊ะที่ต้องการพิมพ์ */}
            <View style={styles.selectTableHeader}>
              <Text style={styles.inputLabel}>เลือกโต๊ะที่ต้องการพิมพ์ ({selectedTableIds.length}/{tables.length})</Text>
              <TouchableOpacity onPress={toggleSelectAll}>
                <Text style={styles.selectAllText}>
                  {selectedTableIds.length === tables.length ? 'ยกเลิกทั้งหมด' : 'เลือกทั้งหมด'}
                </Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.tableSelectList}>
              <View style={styles.checkboxGrid}>
                {tables.map((table) => {
                  const isSelected = selectedTableIds.includes(table.id);
                  return (
                    <TouchableOpacity
                      key={table.id}
                      style={[styles.checkboxCard, isSelected && styles.checkboxCardSelected]}
                      onPress={() => toggleSelectTable(table.id)}
                    >
                      <Icon
                        name={isSelected ? 'checkbox' : 'square-outline'}
                        size={16}
                        color={isSelected ? colors.primary : colors.textMuted}
                      />
                      <Text style={[styles.checkboxText, isSelected && styles.checkboxTextSelected]}>
                        {table.table_number}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>

            <View style={styles.modalButtons}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setPrintModalVisible(false)}>
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.printExecuteBtn} onPress={handleExecutePrint}>
                <Icon name="print-outline" size={16} color={colors.textOnPrimary} />
                <Text style={styles.printExecuteBtnText}>ยืนยันสั่งพิมพ์</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ------------------------------------------------------------- */}
      {/* MODAL 2: สร้างหลายโต๊ะ (Bulk Create) */}
      {/* ------------------------------------------------------------- */}
      <Modal visible={bulkModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalTitleRow}>
              <Icon name="flash-outline" size={20} color={colors.primary} />
              <Text style={styles.modalTitle}>สร้างโต๊ะหลายตัวอัตโนมัติ</Text>
            </View>
            
            <Text style={styles.inputLabel}>เลือกจำนวนโต๊ะที่ต้องการสร้าง</Text>
            <View style={styles.quickSelectContainer}>
              {['1', '5', '10', '15', '20'].map((num) => (
                <TouchableOpacity
                  key={num}
                  style={[styles.quickSelectBtn, bulkCount === num && styles.quickSelectBtnActive]}
                  onPress={() => setBulkCount(num)}
                >
                  <Text style={[styles.quickSelectText, bulkCount === num && styles.quickSelectTextActive]}>
                    {num} โต๊ะ
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.inputLabel}>หรือกรอกจำนวนเอง</Text>
            <TextInput
              style={styles.input}
              placeholder="ระบุจำนวนโต๊ะ"
              placeholderTextColor={colors.textFaint}
              keyboardType="numeric"
              value={bulkCount}
              onChangeText={setBulkCount}
            />

            <Text style={styles.inputLabel}>คำนำหน้าชื่อโต๊ะ</Text>
            <TextInput
              style={styles.input}
              placeholder="เช่น โต๊ะ , T-"
              placeholderTextColor={colors.textFaint}
              value={prefix}
              onChangeText={setPrefix}
            />

            <View style={styles.modalButtons}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setBulkModalVisible(false)}>
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.saveBtn} onPress={handleBulkCreateTables} disabled={submitting}>
                {submitting ? <ActivityIndicator color={colors.textOnPrimary} size="small" /> : <Text style={styles.saveBtnText}>ยืนยันสร้าง</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ------------------------------------------------------------- */}
      {/* MODAL 3: เพิ่มเดี่ยว / แก้ไข */}
      {/* ------------------------------------------------------------- */}
      <Modal visible={singleModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalTitleRow}>
              <Icon
                name={editingTable ? 'create-outline' : 'add-circle-outline'}
                size={20}
                color={colors.primary}
              />
              <Text style={styles.modalTitle}>
                {editingTable ? 'แก้ไขข้อมูลโต๊ะ' : 'เพิ่มโต๊ะใหม่'}
              </Text>
            </View>

            <Text style={styles.inputLabel}>ชื่อ / หมายเลขโต๊ะ</Text>
            <TextInput
              style={styles.input}
              placeholder="เช่น T-01, โต๊ะ 1, VIP 1"
              placeholderTextColor={colors.textFaint}
              value={tableNumber}
              onChangeText={setTableNumber}
            />

            <Text style={[styles.inputLabel, { marginTop: 12 }]}>จำนวนที่นั่ง (คน)</Text>
            <TextInput
              style={styles.input}
              placeholder="เช่น 2, 4, 6"
              placeholderTextColor={colors.textFaint}
              keyboardType="numeric"
              maxLength={3}
              value={tableCapacity}
              onChangeText={(txt) => setTableCapacity(txt.replace(/[^0-9]/g, ''))}
            />

            <View style={styles.modalButtons}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setSingleModalVisible(false)}>
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.saveBtn} onPress={handleSaveSingleTable} disabled={submitting}>
                {submitting ? <ActivityIndicator color={colors.textOnPrimary} size="small" /> : <Text style={styles.saveBtnText}>บันทึก</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: 10,
    backgroundColor: colors.primarySoft,
    borderRadius: radius.sm,
  },
  backBtnText: { color: colors.primary, fontWeight: '600', fontSize: fontSize.md, marginLeft: 2 },
  headerTitle: { fontSize: fontSize.lg, fontWeight: '700', color: colors.text, maxWidth: '50%' },
  container: { padding: spacing.xl },
  sectionHeader: { marginBottom: spacing.xl },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center' },
  sectionTitle: { fontSize: fontSize.lg + 2, fontWeight: '700', color: colors.text, marginLeft: 6 },
  subTitle: { fontSize: fontSize.sm, color: colors.textMuted, marginTop: 2, marginBottom: spacing.md },
  
  headerActions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  printHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.info,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
  },
  printHeaderBtnText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: fontSize.sm + 1, marginLeft: 4 },
  addBulkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
  },
  addBulkBtnText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: fontSize.sm + 1, marginLeft: 4 },
  addSingleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
  },
  addSingleBtnText: { color: colors.textSecondary, fontWeight: '700', fontSize: fontSize.sm + 1, marginLeft: 4 },

  gridContainer: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  tableCard: {
    width: '48%',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.card,
  },
  tableCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  tableName: { fontSize: fontSize.lg, fontWeight: '700', color: colors.text },
  statusBadge: { paddingVertical: 2, paddingHorizontal: 8, borderRadius: radius.pill },
  statusText: { fontSize: 10, fontWeight: '700' },

  qrBtn: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    paddingVertical: 8,
    borderRadius: radius.sm,
    marginBottom: 10,
  },
  qrBtnText: { fontSize: fontSize.sm, fontWeight: '600', color: colors.textSecondary, marginLeft: 6 },

  cardActions: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 },
  actionBtnEdit: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4, paddingHorizontal: 4 },
  actionBtnEditText: { color: colors.info, fontSize: 11, fontWeight: '600', marginLeft: 3 },
  actionBtnPrint: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4, paddingHorizontal: 4 },
  actionBtnPrintText: { color: colors.primary, fontSize: 11, fontWeight: '600', marginLeft: 3 },
  actionBtnDelete: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4, paddingHorizontal: 4 },
  actionBtnDeleteText: { color: colors.danger, fontSize: 11, fontWeight: '600', marginLeft: 3 },

  emptyCard: {
    backgroundColor: colors.surface,
    padding: 30,
    borderRadius: radius.md,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.card,
  },
  emptyIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  emptyText: { fontSize: fontSize.md, color: colors.textMuted, marginBottom: spacing.md },
  addBtnModal: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: radius.sm,
  },
  addBtnModalText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: fontSize.sm + 1, marginLeft: 4 },

  // Modal Styles
  modalOverlay: { flex: 1, backgroundColor: 'rgba(17, 24, 39, 0.5)', justifyContent: 'center', alignItems: 'center', padding: spacing.xl },
  modalContent: { width: '100%', maxWidth: 440, backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.xl },
  modalTitleRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  modalTitle: { fontSize: fontSize.lg + 2, fontWeight: '700', color: colors.text, marginLeft: 6 },
  
  // QR Modal Styles
  logoModeBar: {
    width: '100%',
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    padding: 8,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  logoModeLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textMuted,
    marginBottom: 6,
    textAlign: 'center',
  },
  logoModeTabs: {
    flexDirection: 'row',
    gap: 6,
  },
  logoModeTab: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: radius.sm,
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  logoModeTabActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  logoModeTabText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  logoModeTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  topStoreLogo: {
    width: 56,
    height: 56,
    borderRadius: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  qrStoreNameText: {
    fontSize: 13,
    color: colors.textSecondary,
    marginBottom: 2,
  },
  qrTableName: { fontSize: fontSize.lg, fontWeight: '700', color: colors.primary, marginBottom: spacing.lg },
  qrContainer: { padding: 12, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, marginBottom: spacing.lg },
  qrInnerWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrCenterLogoBadge: {
    position: 'absolute',
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    padding: 3,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.sm,
  },
  qrCenterLogoImg: {
    width: 38,
    height: 38,
    borderRadius: 8,
  },
  urlLabel: { fontSize: fontSize.sm, color: colors.textMuted, alignSelf: 'flex-start', marginBottom: 4 },
  urlText: { fontSize: 11, color: colors.text, backgroundColor: colors.surfaceMuted, padding: 8, borderRadius: 6, width: '100%', marginBottom: 12 },
  copyBtn: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.info,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: radius.sm,
    marginBottom: 8,
    width: '100%',
  },
  copyBtnText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: fontSize.sm + 1, marginLeft: 6 },
  
  resetTokenBtn: {
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: radius.sm,
    marginBottom: 12,
    width: '100%',
    alignItems: 'center',
  },
  resetTokenRow: { flexDirection: 'row', alignItems: 'center' },
  resetTokenBtnText: {
    color: colors.warning,
    fontWeight: '700',
    fontSize: fontSize.sm + 1,
    marginLeft: 6,
  },

  closeQrBtn: { paddingVertical: 8 },
  closeQrBtnText: { color: colors.textMuted, fontSize: fontSize.sm + 1, fontWeight: '600' },

  inputLabel: { fontSize: fontSize.sm + 1, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
  input: {
    height: 44,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    fontSize: fontSize.md,
    color: colors.text,
    marginBottom: 14,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  quickSelectContainer: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 },
  quickSelectBtn: { flex: 1, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.sm, paddingVertical: 8, alignItems: 'center', marginHorizontal: 2 },
  quickSelectBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  quickSelectText: { fontSize: fontSize.sm, color: colors.textSecondary, fontWeight: '600' },
  quickSelectTextActive: { color: colors.textOnPrimary },
  modalButtons: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 14 },
  cancelBtn: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: radius.sm, marginRight: 8 },
  cancelBtnText: { color: colors.textMuted, fontWeight: '700' },
  saveBtn: { backgroundColor: colors.primary, paddingVertical: 10, paddingHorizontal: 20, borderRadius: radius.sm },
  saveBtnText: { color: colors.textOnPrimary, fontWeight: '700' },

  // Print Modal Specific Styles
  dimensionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  dimensionInputContainer: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    height: 40,
    overflow: 'hidden',
  },
  dimensionMultiply: { fontSize: fontSize.md, fontWeight: '700', color: colors.textMuted, flexShrink: 0 },
  dimensionUnitLabel: { fontSize: 12, fontWeight: '600', color: colors.textSecondary, marginRight: 4, flexShrink: 0 },
  dimensionInput: {
    flex: 1,
    minWidth: 0,
    width: '100%',
    paddingVertical: 6,
    fontSize: fontSize.md,
    fontWeight: '700',
    textAlign: 'center',
    color: colors.text,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  unitText: { fontSize: fontSize.sm, color: colors.textMuted, fontWeight: '700', marginLeft: 4, flexShrink: 0 },
  
  presetContainer: { flexDirection: 'row', gap: 6, marginBottom: 14 },
  presetBtn: { flex: 1, backgroundColor: colors.surfaceMuted, paddingVertical: 6, borderRadius: radius.sm, alignItems: 'center', borderWidth: 1, borderColor: colors.border },
  presetBtnText: { fontSize: 11, color: colors.textSecondary, fontWeight: '600' },

  selectTableHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  selectAllText: { fontSize: fontSize.sm, color: colors.primary, fontWeight: '700' },
  tableSelectList: { maxHeight: 160, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, padding: 8, marginBottom: 10 },
  checkboxGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  checkboxCard: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
  checkboxCardSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  checkboxText: { fontSize: fontSize.sm, color: colors.textSecondary, marginLeft: 4 },
  checkboxTextSelected: { color: colors.primaryDeep, fontWeight: '700' },

  printExecuteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: radius.sm,
  },
  printExecuteBtnText: { color: colors.textOnPrimary, fontWeight: '700', marginLeft: 6 },
  multiSelectToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
  },
  multiSelectToggleBtnActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  multiSelectToggleText: {
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.danger,
  },
  multiSelectToggleTextActive: {
    color: '#FFFFFF',
  },
  bulkBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 14,
  },
  bulkBarLeft: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  bulkSelectAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bulkSelectAllText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text,
  },
  bulkCountPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  bulkCountPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.danger,
  },
  bulkBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bulkCancelBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
  },
  bulkCancelText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  bulkDeleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: radius.sm,
    backgroundColor: colors.danger,
  },
  bulkDeleteText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  tableCardSelectedDelete: {
    borderColor: colors.danger,
    borderWidth: 2,
    backgroundColor: '#FFF5F5',
  },
  tableCardOccupiedDisabled: {
    opacity: 0.55,
  },
});
