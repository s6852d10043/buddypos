// src/screens/StaffMainScreen.js
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  SafeAreaView,
  StatusBar,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Alert,
  Platform,
  Modal,
  Image,
  Vibration,
  useWindowDimensions,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { supabase } from '../lib/supabase';
import Icon from '../theme/Icon';
import { colors, spacing, radius, fontSize, shadow } from '../theme';
import { showAppAlert } from '../components/AppDialogHost';
import MenuOptionPickerModal from '../components/MenuOptionPickerModal';
import SupportChatModal from '../components/SupportChatModal';
import {
  SharedIngredientToggleList,
  getMenuIngredientStatus,
} from '../components/Ingredient86Modal';
import {
  generatePromptPayPayload,
  formatPromptPayDisplay,
  calculateBillBreakdown,
  formatBaht,
} from '../utils/promptpay';
import {
  getSavedBluetoothPrinter,
  saveBluetoothPrinter,
  scanBluetoothPrinters,
  printReceiptViaBluetooth,
} from '../utils/bluetoothPrinter';
import {
  printThermalReceiptWeb,
  downloadReceiptPngWeb,
} from '../utils/receiptImage';

// Helper: เสียงกระดิ่งและสั่นแจ้งเตือนเมื่อมีออเดอร์ใหม่เข้าครัว
const playChimeSound = () => {
  try {
    if (Platform.OS !== 'web') {
      Vibration.vibrate([0, 280, 120, 350]);
    } else if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([200, 100, 250]);
    }
  } catch (vibErr) {
    console.warn('Vibration warning:', vibErr);
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const now = ctx.currentTime;

        // โน้ตตัวที่ 1 (D5)
        const osc1 = ctx.createOscillator();
        const gain1 = ctx.createGain();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(587.33, now);
        gain1.gain.setValueAtTime(0.25, now);
        gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
        osc1.connect(gain1);
        gain1.connect(ctx.destination);
        osc1.start(now);
        osc1.stop(now + 0.4);

        // โน้ตตัวที่ 2 (A5)
        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(880, now + 0.12);
        gain2.gain.setValueAtTime(0.25, now + 0.12);
        gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
        osc2.connect(gain2);
        gain2.connect(ctx.destination);
        osc2.start(now + 0.12);
        osc2.stop(now + 0.6);
      }
    } catch (e) {
      console.warn('Audio chime warning:', e);
    }
  }
};

export default function StaffMainScreen({ store, onBack }) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isMobile = windowWidth < 680;
  const isCompactMobile = windowWidth < 520;
  const isNarrowPhone = windowWidth < 380;
  const isShortScreen = windowHeight < 700;

  // คำนวณขนาดการ์ดเมนูและผังโต๊ะตามความกว้างหน้าจอจริง (รองรับมือถือจอเล็กถึงเดสก์ท็อป)
  const gridColumns = windowWidth >= 1024 ? 4 : windowWidth >= 680 ? 3 : 2;
  const menuCardWidth = Math.max(
    130,
    Math.floor((Math.max(windowWidth, 300) - 24 - 10 * (gridColumns - 1)) / gridColumns)
  );
  const tableGridHPad = isCompactMobile ? 24 : 32;
  const tableGridGap = isCompactMobile ? 10 : 12;
  const tableCardWidth = Math.max(
    130,
    Math.floor((Math.max(windowWidth, 300) - tableGridHPad - tableGridGap * (gridColumns - 1)) / gridColumns)
  );

  const restaurantId = store?.restaurantId || store?.id;
  const restaurantName = store?.restaurantName || store?.name || 'ร้านค้าของคุณ';
  const staffRole = store?.staffRole === 'kitchen' ? 'kitchen' : 'cashier';
  const isKitchenRole = staffRole === 'kitchen';
  const [supportChatVisible, setSupportChatVisible] = useState(false);
  const isCashierRole = staffRole === 'cashier';

  // แท็บหลักของพนักงาน: แยกตามสิทธิ์ ('kitchen' สำหรับพนักงานครัว | 'cashier', 'take_order', 'tables' สำหรับแคชเชียร์)
  const [activeTab, setActiveTab] = useState(isKitchenRole ? 'kitchen' : 'cashier');

  useEffect(() => {
    setActiveTab(isKitchenRole ? 'kitchen' : 'cashier');
  }, [isKitchenRole]);

  // ข้อมูลหลัก
  const [tables, setTables] = useState([]);
  const [menus, setMenus] = useState([]);
  const [allMenus, setAllMenus] = useState([]);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);

  // โมดอลจัดการเมนูหมด / วัตถุดิบหมด (86) สำหรับพนักงานครัวและแคชเชียร์
  const [menu86ModalVisible, setMenu86ModalVisible] = useState(false);
  const [menu86Tab, setMenu86Tab] = useState('ingredients'); // 'ingredients' | 'menus'
  const [menu86Search, setMenu86Search] = useState('');
  const [togglingMenuId, setTogglingMenuId] = useState(null);
  const [storeOptionGroups, setStoreOptionGroups] = useState([]);
  const [disabledIngredients, setDisabledIngredients] = useState([]);
  const [togglingIngredientName, setTogglingIngredientName] = useState(null);

  // โมดอลยกเลิกรายการอาหารรายจาน (Void Item)
  const [voidItemTarget, setVoidItemTarget] = useState(null);
  const [voidReasonInput, setVoidReasonInput] = useState('');
  const [voidingItem, setVoidingItem] = useState(false);

  // ระบบเครื่องพิมพ์ Bluetooth (Android / iOS)
  const [btModalVisible, setBtModalVisible] = useState(false);
  const [btDevices, setBtDevices] = useState([]);
  const [btScanning, setBtScanning] = useState(false);
  const [btPrinting, setBtPrinting] = useState(false);
  const [savedBtPrinter, setSavedBtPrinter] = useState(null);
  const [btStatusMsg, setBtStatusMsg] = useState('');
  const [openingTableId, setOpeningTableId] = useState(null);

  useEffect(() => {
    if (Platform.OS !== 'web') {
      getSavedBluetoothPrinter().then((dev) => {
        if (isMountedRef.current && dev) setSavedBtPrinter(dev);
      });
    }
  }, []);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(true);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  // ตัวกรองห้องครัว: 'all' | 'pending' | 'cooking'
  const [kitchenFilter, setKitchenFilter] = useState('all');

  // แท็บย่อยของหน้าแคชเชียร์: 'serve' (1. รอเสิร์ฟ) | 'billing' (2. คิดเงิน) | 'history' (3. ประวัติบิล)
  const [cashierSubTab, setCashierSubTab] = useState('serve');
  const [paidBills, setPaidBills] = useState([]);
  const [loadingPaidBills, setLoadingPaidBills] = useState(false);
  const [refundTargetBill, setRefundTargetBill] = useState(null);
  const [refundReasonInput, setRefundReasonInput] = useState('');
  const [refundingBill, setRefundingBill] = useState(false);

  // ตะกร้ารับออเดอร์หน้าร้าน (Take Order)
  const [selectedTableForOrder, setSelectedTableForOrder] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState('ทั้งหมด');
  const [searchMenuQuery, setSearchMenuQuery] = useState('');
  const [cart, setCart] = useState([]);
  const [cartModalVisible, setCartModalVisible] = useState(false);
  const [itemNoteModal, setItemNoteModal] = useState(null); // สำหรับระบุหมายเหตุ เช่น เผ็ดน้อย
  const [tempNoteText, setTempNoteText] = useState('');
  const [optionPickerMenu, setOptionPickerMenu] = useState(null);
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // แคชเชียร์ & เช็กบิลเต็ม
  const [selectedOrderForPayment, setSelectedOrderForPayment] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('promptpay'); // 'cash' | 'promptpay'
  const [cashReceived, setCashReceived] = useState('');
  const [processingPayment, setProcessingPayment] = useState(false);
  const [restaurantPaymentInfo, setRestaurantPaymentInfo] = useState(null);
  const [receiptModalVisible, setReceiptModalVisible] = useState(false);
  const [lastCompletedReceipt, setLastCompletedReceipt] = useState(null);

  // ระบบสมาชิกกลาง (Global Member) ตอนเช็กบิล
  const [memberPhoneInput, setMemberPhoneInput] = useState('');
  const [selectedMember, setSelectedMember] = useState(null);
  const [memberNotFound, setMemberNotFound] = useState(false);
  const [newMemberNameInput, setNewMemberNameInput] = useState('');
  const [searchingMember, setSearchingMember] = useState(false);
  const isMemberActionRef = useRef(false);

  // ระบบย้ายโต๊ะ / รวมโต๊ะ
  const [moveTableModalVisible, setMoveTableModalVisible] = useState(false);
  const [sourceTable, setSourceTable] = useState(null);
  const [targetTableId, setTargetTableId] = useState(null);
  const [movingTable, setMovingTable] = useState(false);

  // โมดอลยืนยันการเคลียร์โต๊ะว่าง
  const [tableToClear, setTableToClear] = useState(null);
  const [clearingTable, setClearingTable] = useState(false);

  // แบนเนอร์แจ้งเตือนเมื่อมีออเดอร์ใหม่เข้ามาแบบ Realtime
  const [newOrderBanner, setNewOrderBanner] = useState(null);
  const newOrderTimerRef = useRef(null);

  const prevOrdersCountRef = useRef(0);
  const kickedOutRef = useRef(false);
  const isMountedRef = useRef(true);
  const isSubmittingStaffOrderRef = useRef(false);
  const isProcessingPaymentRef = useRef(false);
  const isMovingTableRef = useRef(false);
  const isClearingTableRef = useRef(false);
  const updatingOrderIdsRef = useRef(new Set());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (newOrderTimerRef.current) {
        clearTimeout(newOrderTimerRef.current);
      }
    };
  }, []);

  const handleKickOutInvalidToken = () => {
    if (kickedOutRef.current) return;
    kickedOutRef.current = true;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        localStorage.removeItem('buddypos_recent_staff_store');
      } catch (e) {}
    }
    showAppAlert(
      'QR Code พนักงานถูกเปลี่ยนใหม่',
      'เจ้าของร้านได้สร้าง QR Code พนักงานชุดใหม่แล้ว กรุณาสแกนเข้าสู่ระบบใหม่อีกครั้ง',
      { type: 'warning', onPress: () => onBack && onBack() }
    );
  };

  const verifyStaffTokenSession = async () => {
    if (!restaurantId) return false;
    if (!store?.staffToken) {
      handleKickOutInvalidToken();
      return false;
    }
    try {
      const { data: verifyRes, error } = await supabase.rpc('staff_verify_session', {
        p_restaurant_id: restaurantId,
        p_staff_token: store.staffToken,
        p_staff_account_id: store?.staffAccountId || null,
      });

      if (error) {
        console.warn('verifyStaffTokenSession transient warning:', error);
        return true;
      }
      if (!verifyRes || !verifyRes.ok || !verifyRes.restaurant) {
        handleKickOutInvalidToken();
        return false;
      }

      const data = verifyRes.restaurant;
      if (isMountedRef.current) {
        setRestaurantPaymentInfo({
          name: data.name,
          promptpay_id: data.promptpay_id,
          promptpay_type: data.promptpay_type || 'phone',
          promptpay_name: data.promptpay_name,
          bank_name: data.bank_name,
          bank_account_no: data.bank_account_no,
          bank_account_name: data.bank_account_name,
          vat_rate: Number(data.vat_rate) || 0,
          service_charge_rate: Number(data.service_charge_rate) || 0,
        });
      }
      return true;
    } catch (e) {
      return true;
    }
  };

  useEffect(() => {
    fetchInitialData();

    // เปิดรับข้อมูล Realtime จากตาราง orders (กรองเฉพาะร้านนี้)
    const ordersChannel = supabase
      .channel(`staff-orders-realtime-${restaurantId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `restaurant_id=eq.${restaurantId}`,
        },
        (payload) => {
          if (!isMountedRef.current) return;
          if (payload.eventType === 'INSERT') {
            const newOrd = payload.new;
            if (!newOrd?.restaurant_id || newOrd.restaurant_id === restaurantId) {
              if (soundEnabledRef.current) playChimeSound();
              const tableLabel = newOrd?.table_id ? `โต๊ะ ${newOrd.table_id}` : 'ลูกค้าหน้าร้าน';
              setNewOrderBanner({
                id: newOrd?.id || Date.now(),
                tableLabel,
                amount: Number(newOrd?.total_amount) || 0,
              });
              if (newOrderTimerRef.current) {
                clearTimeout(newOrderTimerRef.current);
              }
              newOrderTimerRef.current = setTimeout(() => {
                if (isMountedRef.current) {
                  setNewOrderBanner(null);
                }
              }, 6000);
            }
          }
          fetchOrders();
          fetchTables();
        }
      )
      .subscribe();

    // เปิดรับข้อมูล Realtime จากตาราง order_items (ซิงค์เมื่อครัวอัปเดตรายการอาหาร)
    const orderItemsChannel = supabase
      .channel(`staff-order-items-realtime-${restaurantId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'order_items',
        },
        () => {
          if (!isMountedRef.current) return;
          fetchOrders();
        }
      )
      .subscribe();

    // เปิดรับข้อมูล Realtime จากตาราง tables (กรองเฉพาะร้านนี้)
    const tablesChannel = supabase
      .channel(`staff-tables-realtime-${restaurantId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'tables',
          filter: `restaurant_id=eq.${restaurantId}`,
        },
        () => {
          if (!isMountedRef.current) return;
          fetchTables();
        }
      )
      .subscribe();

    // เปิดรับข้อมูล Realtime จากตาราง menu_items (ซิงค์สถานะเมนู/ของหมดทันที)
    const menusChannel = supabase
      .channel(`staff-menus-realtime-${restaurantId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'menu_items',
          filter: `restaurant_id=eq.${restaurantId}`,
        },
        () => {
          if (!isMountedRef.current) return;
          fetchMenus();
        }
      )
      .subscribe();

    // เปิดรับข้อมูล Realtime จากตาราง restaurants เพื่อตรวจสอบเมื่อเจ้าของร้านเปลี่ยน staff_token
    const restaurantChannel = supabase
      .channel(`staff-restaurant-token-${restaurantId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'restaurants',
          filter: `id=eq.${restaurantId}`,
        },
        () => {
          if (!isMountedRef.current) return;
          verifyStaffTokenSession();
          fetchStoreOptionConfig();
        }
      )
      .subscribe();

    // Auto-sync สำรองทุก 3.5 วินาที (ป้องกันกรณี WebSocket หลุด/มือถือพักหน้าจอ ทำให้แคชเชียร์เห็นสถานะ "พร้อมเสิร์ฟ" จากครัวอัตโนมัติโดยไม่ต้องรีเฟรช)
    const syncTimer = setInterval(() => {
      if (!isMountedRef.current) return;
      if (Platform.OS === 'web' && typeof document !== 'undefined' && document.hidden) return;
      fetchOrders();
      fetchTables();
    }, 3500);

    // รีเฟรชทันทีเมื่อกลับมาเปิดแท็บเบราว์เซอร์
    const handleVisibilityChange = () => {
      if (!isMountedRef.current) return;
      if (typeof document !== 'undefined' && !document.hidden) {
        fetchOrders();
        fetchTables();
      }
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      clearInterval(syncTimer);
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      supabase.removeChannel(ordersChannel);
      supabase.removeChannel(orderItemsChannel);
      supabase.removeChannel(tablesChannel);
      supabase.removeChannel(menusChannel);
      supabase.removeChannel(restaurantChannel);
    };
  }, [restaurantId, store?.staffToken]);

  // โหลดข้อมูลเริ่มต้น: ตรวจสอบ Token, โต๊ะ, เมนู, ออเดอร์
  const fetchInitialData = async () => {
    try {
      if (isMountedRef.current) setLoading(true);
      const isValid = await verifyStaffTokenSession();
      if (!isValid) return;
      await Promise.all([fetchTables(), fetchMenus(), fetchOrders(), fetchStoreOptionConfig()]);
    } catch (err) {
      console.error('Initial data error:', err);
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  const fetchTables = async () => {
    try {
      const { data, error } = await supabase
        .from('tables')
        .select('*')
        .eq('restaurant_id', restaurantId)
        .order('table_number', { ascending: true });

      if (!isMountedRef.current) return;

      if (!error && data) {
        const sortedTables = [...data].sort((a, b) => {
          const numA = parseInt((a.table_number || '').replace(/\D/g, '') || '999', 10);
          const numB = parseInt((b.table_number || '').replace(/\D/g, '') || '999', 10);
          return numA - numB;
        });
        setTables(sortedTables);
        if (!selectedTableForOrder && sortedTables.length > 0) {
          setSelectedTableForOrder(sortedTables[0]);
        }
      }
    } catch (err) {
      console.warn('Fetch tables error:', err);
    }
  };

  const fetchMenus = async () => {
    try {
      const { data, error } = await supabase
        .from('menu_items')
        .select('*')
        .eq('restaurant_id', restaurantId)
        .order('name', { ascending: true });

      if (!isMountedRef.current) return;
      if (error) throw error;
      const list = data || [];
      setAllMenus(list);
      setMenus(list.filter((m) => m.is_available !== false));
    } catch (err) {
      console.warn('Fetch menus error:', err);
      if (isMountedRef.current) {
        setAllMenus([]);
        setMenus([]);
      }
    }
  };

  const fetchStoreOptionConfig = async () => {
    if (!restaurantId) return;
    try {
      const { data, error } = await supabase
        .from('restaurants')
        .select('store_option_groups, disabled_ingredients')
        .eq('id', restaurantId)
        .maybeSingle();
      if (!error && data && isMountedRef.current) {
        setStoreOptionGroups(Array.isArray(data.store_option_groups) ? data.store_option_groups : []);
        setDisabledIngredients(Array.isArray(data.disabled_ingredients) ? data.disabled_ingredients : []);
      }
    } catch (err) {
      console.warn('fetchStoreOptionConfig warning:', err);
    }
  };

  const fetchOrders = async () => {
    try {
      // ดึงออเดอร์เฉพาะร้านนี้โดยตรงด้วย restaurant_id (พร้อม table_uuid และสถานะ void ของรายการ)
      const { data, error } = await supabase
        .from('orders')
        .select(`
          id,
          restaurant_id,
          table_id,
          table_uuid,
          order_type,
          queue_label,
          total_amount,
          status,
          notes,
          created_at,
          payment_method,
          order_items (
            id,
            quantity,
            price_per_item,
            notes,
            status,
            void_reason,
            voided_by,
            menu_item_id,
            item_name,
            category
          )
        `)
        .eq('restaurant_id', restaurantId)
        .in('status', ['pending', 'cooking', 'ready', 'served'])
        .order('created_at', { ascending: true });

      if (!isMountedRef.current) return;
      if (!error && data) {
        setOrders(data);
        prevOrdersCountRef.current = data.length;
      }
    } catch (err) {
      console.warn('Fetch orders error:', err);
    }
  };

  const showNotice = (title, msg) => {
    showAppAlert(title, msg);
  };

  // แมปชื่อโต๊ะจาก table_uuid หรือ table_id
  const getTableName = (tableIdOrUuid, fallbackTableId) => {
    const found = tables.find(
      (t) =>
        (tableIdOrUuid && t.id === tableIdOrUuid) ||
        t.table_number === `โต๊ะ ${fallbackTableId ?? tableIdOrUuid}`
    );
    return found ? found.table_number : `โต๊ะ ${fallbackTableId ?? tableIdOrUuid ?? '-'}`;
  };

  const resolveTableUuid = (tableUuid, tableId) => {
    if (tableUuid) return tableUuid;
    const found = tables.find((t) => {
      const raw = t.table_number ? t.table_number.replace(/\D/g, '') : '';
      const tNum = raw ? parseInt(raw, 10) : null;
      return tNum === Number(tableId);
    });
    return found?.id || null;
  };

  // Helper คำนวณเวลาที่สั่ง (เช่น "5 นาทีที่แล้ว")
  const getTimeElapsed = (dateString) => {
    if (!dateString) return '';
    const diffMin = Math.floor((new Date() - new Date(dateString)) / 60000);
    if (diffMin <= 0) return 'เมื่อสักครู่';
    if (diffMin < 60) return `${diffMin} นาทีที่แล้ว`;
    return `${Math.floor(diffMin / 60)} ชม. ที่แล้ว`;
  };

  // ฟังก์ชันเคลียร์สถานะโต๊ะกลับเป็น 'available' (ว่าง) โดยค้นหา UUID ของโต๊ะจากหมายเลขโต๊ะ
  const releaseTableByOrder = async (tableIdOrNum) => {
    if (!tableIdOrNum) return;
    try {
      // ตรวจสอบก่อนว่าโต๊ะนี้ยังมีออเดอร์อื่นที่ยังไม่ชำระเงินค้างอยู่หรือไม่
      const { data: remainingOrders } = await supabase
        .from('orders')
        .select('id')
        .eq('restaurant_id', restaurantId)
        .eq('table_id', Number(tableIdOrNum))
        .in('status', ['pending', 'cooking', 'ready', 'served']);

      if (remainingOrders && remainingOrders.length > 0) {
        return;
      }

      // ค้นหาโต๊ะจากรายการโต๊ะของร้านนี้ที่ตรงกับเลขโต๊ะ
      const matchedTables = tables.filter((t) => {
        const raw = t.table_number ? t.table_number.replace(/\D/g, '') : '';
        const tNum = raw ? parseInt(raw, 10) : null;
        return t.id === tableIdOrNum || tNum === Number(tableIdOrNum);
      });

      if (matchedTables.length > 0) {
        const ids = matchedTables.map((t) => t.id);
        await supabase.from('tables').update({ status: 'available', occupied_at: null }).in('id', ids);
      } else {
        await supabase
          .from('tables')
          .update({ status: 'available', occupied_at: null })
          .eq('restaurant_id', restaurantId)
          .eq('table_number', `โต๊ะ ${tableIdOrNum}`);
      }
    } catch (err) {
      console.warn('Release table error:', err);
    }
  };

  // เปิดหน้าต่างยืนยันก่อนเคลียร์โต๊ะ
  const handleOpenClearTableModal = (table, tableOrders = [], tableTotal = 0) => {
    if (!table) return;
    setTableToClear({ table, tableOrders, tableTotal });
  };

  // เปิดโต๊ะเพื่อให้ลูกค้าสแกน QR เดิมสั่งอาหารได้ (ผ่าน staff_open_table RPC)
  const handleOpenTable = async (table) => {
    if (!table || openingTableId) return;
    try {
      setOpeningTableId(table.id);
      const { data, error } = await supabase.rpc('staff_open_table', {
        p_restaurant_id: restaurantId,
        p_staff_token: store?.staffToken || '',
        p_table_uuid: table.id,
      });
      if (error) throw error;
      if (!data || !data.ok) {
        throw new Error(data?.error || 'ไม่สามารถเปิดโต๊ะได้');
      }
      await fetchTables();
      if (isMountedRef.current) {
        showNotice(
          'เปิดโต๊ะสำเร็จ',
          `เปิด ${table.table_number} แล้ว ลูกค้าสามารถสแกน QR บนโต๊ะเพื่อสั่งอาหารได้ทันทีครับ`
        );
      }
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเปิดโต๊ะได้');
      }
    } finally {
      if (isMountedRef.current) setOpeningTableId(null);
    }
  };

  // ยืนยันเคลียร์โต๊ะว่าง (ผ่าน staff_clear_table RPC)
  const handleConfirmClearTable = async () => {
    if (isClearingTableRef.current) return;
    if (!tableToClear?.table) return;
    const { table } = tableToClear;
    try {
      isClearingTableRef.current = true;
      if (isMountedRef.current) {
        setClearingTable(true);
      }

      const { data: clearRes, error: clearErr } = await supabase.rpc('staff_clear_table', {
        p_restaurant_id: restaurantId,
        p_staff_token: store?.staffToken || '',
        p_table_uuid: table.id,
      });
      if (clearErr) throw clearErr;
      if (!clearRes || !clearRes.ok) {
        throw new Error(clearRes?.error || 'ไม่สามารถเคลียร์โต๊ะได้');
      }

      if (isMountedRef.current) {
        setTableToClear(null);
      }
      await Promise.all([fetchOrders(), fetchTables()]);
      if (isMountedRef.current) {
        showNotice(
          'เคลียร์โต๊ะสำเร็จ',
          `ปรับสถานะ ${table.table_number} กลับเป็น "โต๊ะว่าง" และล็อก QR โต๊ะเรียบร้อยแล้ว`
        );
      }
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเคลียร์โต๊ะได้');
      }
    } finally {
      isClearingTableRef.current = false;
      if (isMountedRef.current) {
        setClearingTable(false);
      }
    }
  };

  // ตรวจสอบโต๊ะที่ถูกสแกน QR ค้างไว้แต่ไม่สั่งอาหารเกิน 15 นาที เพื่อคืนสถานะเป็น "ว่าง" อัตโนมัติ
  useEffect(() => {
    const IDLE_LIMIT_MS = 15 * 60 * 1000;
    const timer = setInterval(async () => {
      if (!isMountedRef.current || !tables || tables.length === 0) return;
      const now = Date.now();

      for (const t of tables) {
        if (t.status === 'occupied' && t.occupied_at) {
          const raw = t.table_number ? t.table_number.replace(/\D/g, '') : '';
          const tNum = raw ? parseInt(raw, 10) : null;
          const hasActiveOrder = orders.some((o) => Number(o.table_id) === tNum);

          if (!hasActiveOrder) {
            const elapsed = now - new Date(t.occupied_at).getTime();
            if (elapsed >= IDLE_LIMIT_MS) {
              await supabase.rpc('staff_clear_table', {
                p_restaurant_id: restaurantId,
                p_staff_token: store?.staffToken || '',
                p_table_uuid: t.id,
              });
              if (isMountedRef.current) {
                fetchTables();
              }
            }
          }
        }
      }
    }, 10000);

    return () => clearInterval(timer);
  }, [tables, orders]);

  // -------------------------------------------------------------
  // ระบบห้องครัว (Kitchen KDS)
  // -------------------------------------------------------------
  const updateOrderStatus = async (orderId, newStatus) => {
    if (updatingOrderIdsRef.current.has(orderId)) return;
    try {
      updatingOrderIdsRef.current.add(orderId);
      const { data: res, error } = await supabase.rpc('staff_update_order_status', {
        p_restaurant_id: restaurantId,
        p_staff_token: store?.staffToken || '',
        p_order_id: orderId,
        p_status: newStatus,
      });

      if (error) throw error;
      if (!res || !res.ok) {
        throw new Error(res?.error || 'ไม่สามารถอัปเดตสถานะออเดอร์ได้');
      }

      await Promise.all([fetchOrders(), fetchTables()]);
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', err.message);
      }
    } finally {
      updatingOrderIdsRef.current.delete(orderId);
    }
  };

  // คำนวณลำดับรอบของออเดอร์แต่ละโต๊ะสำหรับแสดงป้าย "สั่งเพิ่ม #2" บนการ์ดห้องครัว
  const tableOrderRoundMap = useMemo(() => {
    const map = {};
    const countsByTable = {};
    orders.forEach((o) => {
      const tKey = String(o.table_id);
      countsByTable[tKey] = (countsByTable[tKey] || 0) + 1;
      const roundNum = countsByTable[tKey];
      const hasNoteAddOn = o.notes && o.notes.includes('สั่งเพิ่ม');
      const isAddOn = roundNum > 1 || hasNoteAddOn;
      map[o.id] = {
        roundNum,
        isAddOn,
        badgeText: hasNoteAddOn ? o.notes : roundNum > 1 ? `สั่งเพิ่ม #${roundNum}` : null,
      };
    });
    return map;
  }, [orders]);

  // รวมบิลทุกรอบของโต๊ะเดียวกันให้เป็น 1 บิลรวมของโต๊ะในหน้าแคชเชียร์ (พร้อมแยกสถานะและปุ่มเสิร์ฟรายรอบ)
  const cashierTableBills = useMemo(() => {
    const grouped = {};
    orders.forEach((order) => {
      const isTakeaway =
        order.order_type === 'takeaway' || (!order.table_uuid && Number(order.table_id) === 0);
      const tKey = isTakeaway
        ? `takeaway-${order.id}`
        : order.table_uuid
        ? String(order.table_uuid)
        : String(order.table_id);
      if (!grouped[tKey]) {
        grouped[tKey] = {
          id: order.id,
          orderIds: [],
          table_id: order.table_id,
          table_uuid: order.table_uuid || null,
          order_type: isTakeaway ? 'takeaway' : 'dine_in',
          queue_label: order.queue_label || (isTakeaway ? order.notes || `กลับบ้าน #${order.id}` : null),
          restaurant_id: order.restaurant_id,
          total_amount: 0,
          created_at: order.created_at,
          ordersCount: 0,
          unservedCount: 0,
          readyToServeCount: 0,
          rounds: [],
          order_items: [],
        };
      }
      const group = grouped[tKey];
      group.orderIds.push(order.id);
      if (!group.table_uuid && order.table_uuid) {
        group.table_uuid = order.table_uuid;
      }
      group.ordersCount += 1;
      group.total_amount += Number(order.total_amount || 0);
      if (order.status !== 'served') {
        group.unservedCount += 1;
      }
      if (order.status === 'ready') {
        group.readyToServeCount += 1;
      }
      const roundNum = group.ordersCount;
      const hasNoteAddOn = order.notes && order.notes.includes('สั่งเพิ่ม');
      const roundLabel = hasNoteAddOn
        ? order.notes
        : roundNum > 1
        ? `สั่งเพิ่ม #${roundNum}`
        : 'ออเดอร์เปิดโต๊ะ';

      group.rounds.push({
        id: order.id,
        roundNum,
        roundLabel,
        status: order.status,
        total_amount: order.total_amount,
        created_at: order.created_at,
        order_items: order.order_items || [],
      });

      (order.order_items || []).forEach((item) => {
        group.order_items.push({
          ...item,
          roundNum,
          orderId: order.id,
          orderStatus: order.status,
        });
      });
    });
    return Object.values(grouped);
  }, [orders]);

  // รายการออเดอร์ที่ครัวกดยืนยันพร้อมเสิร์ฟแล้ว ('ready') สำหรับแท็บย่อย "1. รอเสิร์ฟ" ในหน้าแคชเชียร์
  const readyToServeOrders = useMemo(() => {
    return orders.filter((o) => o.status === 'ready');
  }, [orders]);

  // คิวงานหลักของห้องครัว: แสดงเฉพาะออเดอร์ที่รอทำ ('pending') และกำลังปรุง ('cooking')
  // เมื่อครัวกด "ยืนยันพร้อมเสิร์ฟ" ('ready') การ์ดจะออกจากคิวห้องครัวทันทีเพื่อไปรอเสิร์ฟที่หน้าแคชเชียร์
  const activeKitchenOrders = useMemo(() => {
    return orders.filter((o) => o.status === 'pending' || o.status === 'cooking');
  }, [orders]);

  const kitchenOrders = useMemo(() => {
    const list =
      kitchenFilter === 'all'
        ? [...activeKitchenOrders]
        : activeKitchenOrders.filter((o) => o.status === kitchenFilter);
    const statusWeight = { pending: 1, cooking: 2 };
    return list.sort((a, b) => {
      const wA = statusWeight[a.status] || 9;
      const wB = statusWeight[b.status] || 9;
      if (wA !== wB) return wA - wB;
      return new Date(a.created_at) - new Date(b.created_at);
    });
  }, [activeKitchenOrders, kitchenFilter]);

  // -------------------------------------------------------------
  // ระบบแคชเชียร์ & เช็กบิล (Cashier & Checkout - รวมทุกรอบของโต๊ะเดียวกัน)
  // -------------------------------------------------------------
  const currentCheckoutBreakdown = useMemo(() => {
    if (!selectedOrderForPayment) return { subtotal: 0, serviceCharge: 0, vat: 0, grandTotal: 0 };
    const subtotal = Number(selectedOrderForPayment.total_amount || 0);
    const vatRate = Number(restaurantPaymentInfo?.vat_rate || 0);
    const serviceRate = Number(restaurantPaymentInfo?.service_charge_rate || 0);
    return calculateBillBreakdown(subtotal, vatRate, serviceRate);
  }, [selectedOrderForPayment, restaurantPaymentInfo]);

  const handleOpenPaymentModal = async (orderOrTableBill) => {
    setSelectedOrderForPayment(orderOrTableBill);
    setPaymentMethod('promptpay');
    setCashReceived('');
    setMemberNotFound(false);
    setNewMemberNameInput('');

    // ดึงเบอร์สมาชิกที่ลูกค้ากรอกไว้ตอนสแกน QR โต๊ะมาผูกให้อัตโนมัติ (แคชเชียร์เปลี่ยนหรือเอาออกได้)
    const matchedTable = tables.find(
      (t) =>
        (orderOrTableBill?.table_uuid && t.id === orderOrTableBill.table_uuid) ||
        t.table_number === `โต๊ะ ${orderOrTableBill?.table_id}`
    );
    if (matchedTable?.active_customer_id && matchedTable?.active_customer_phone) {
      setMemberPhoneInput(matchedTable.active_customer_phone);
      setSelectedMember({
        id: matchedTable.active_customer_id,
        phone: matchedTable.active_customer_phone,
        name: matchedTable.active_customer_name || 'ลูกค้าสมาชิก',
        visit_count: 0,
        total_spent: 0,
      });
      try {
        const { data: lookupRes } = await supabase.rpc('staff_lookup_customer', {
          p_restaurant_id: restaurantId,
          p_staff_token: store?.staffToken || '',
          p_phone: matchedTable.active_customer_phone,
        });
        if (isMountedRef.current && lookupRes?.ok && lookupRes.customer) {
          setSelectedMember(lookupRes.customer);
        }
      } catch (e) {}
    } else {
      setMemberPhoneInput('');
      setSelectedMember(null);
    }
  };

  const handleLookupMember = async () => {
    if (isMemberActionRef.current) return;
    const cleanPhone = (memberPhoneInput || '').replace(/[^0-9]/g, '');
    if (cleanPhone.length !== 10 || !cleanPhone.startsWith('0')) {
      showNotice('คำเตือน', 'กรุณาระบุเบอร์โทรศัพท์สมาชิก 10 หลัก (ขึ้นต้นด้วย 0)');
      return;
    }

    try {
      isMemberActionRef.current = true;
      if (isMountedRef.current) setSearchingMember(true);

      const { data: rpcRes, error } = await supabase.rpc('staff_lookup_customer', {
        p_restaurant_id: restaurantId,
        p_staff_token: store?.staffToken || '',
        p_phone: cleanPhone,
      });

      if (error) throw error;
      if (!rpcRes || !rpcRes.ok) {
        throw new Error(rpcRes?.error || 'ค้นหาสมาชิกไม่สำเร็จ');
      }

      if (isMountedRef.current) {
        if (rpcRes.found && rpcRes.customer) {
          setSelectedMember(rpcRes.customer);
          setMemberNotFound(false);
        } else {
          setSelectedMember(null);
          setMemberNotFound(true);
          setNewMemberNameInput('');
        }
      }
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', 'ค้นหาสมาชิกไม่สำเร็จ: ' + err.message);
      }
    } finally {
      isMemberActionRef.current = false;
      if (isMountedRef.current) setSearchingMember(false);
    }
  };

  const handleQuickRegisterMember = async () => {
    if (isMemberActionRef.current) return;
    const cleanPhone = (memberPhoneInput || '').replace(/[^0-9]/g, '');
    if (cleanPhone.length !== 10 || !cleanPhone.startsWith('0')) {
      showNotice('คำเตือน', 'เบอร์โทรศัพท์ต้องมี 10 หลัก');
      return;
    }

    const cleanName = newMemberNameInput.trim() || 'ลูกค้าสมาชิก';

    try {
      isMemberActionRef.current = true;
      if (isMountedRef.current) setSearchingMember(true);

      const { data: rpcRes, error } = await supabase.rpc('staff_register_customer', {
        p_restaurant_id: restaurantId,
        p_staff_token: store?.staffToken || '',
        p_phone: cleanPhone,
        p_name: cleanName,
      });

      if (error) throw error;
      if (!rpcRes || !rpcRes.ok || !rpcRes.customer) {
        throw new Error(rpcRes?.error || 'ไม่สามารถลงทะเบียนสมาชิกได้');
      }

      const data = rpcRes.customer;
      if (isMountedRef.current && data) {
        setSelectedMember(data);
        setMemberNotFound(false);
      }
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', 'ไม่สามารถสมัครสมาชิกได้: ' + err.message);
      }
    } finally {
      isMemberActionRef.current = false;
      if (isMountedRef.current) setSearchingMember(false);
    }
  };

  const handleConfirmPayment = async () => {
    if (isProcessingPaymentRef.current) return;
    if (!selectedOrderForPayment) return;

    const subtotal = Number(selectedOrderForPayment.total_amount || 0);
    const vatRate = Number(restaurantPaymentInfo?.vat_rate || 0);
    const serviceRate = Number(restaurantPaymentInfo?.service_charge_rate || 0);
    const breakdown = calculateBillBreakdown(subtotal, vatRate, serviceRate);
    const targetGrandTotal = breakdown.grandTotal;

    if (paymentMethod === 'cash') {
      const received = parseFloat(cashReceived);
      if (isNaN(received) || received < targetGrandTotal) {
        showNotice('คำเตือน', 'กรุณาระบุจำนวนเงินที่รับมาให้ครบตามยอดชำระ');
        return;
      }
    }

    try {
      isProcessingPaymentRef.current = true;
      if (isMountedRef.current) {
        setProcessingPayment(true);
      }

      const targetOrderIds = selectedOrderForPayment.orderIds || [selectedOrderForPayment.id];
      const tableUuid = resolveTableUuid(
        selectedOrderForPayment.table_uuid,
        selectedOrderForPayment.table_id
      );
      const received =
        paymentMethod === 'cash'
          ? parseFloat(cashReceived) || targetGrandTotal
          : targetGrandTotal;
      const change = Math.max(0, received - targetGrandTotal);

      // ปิดบิลแบบ Atomic ผ่าน Server RPC (รวมหลายรอบ + บันทึก paid_at + คำนวณ VAT/SC + อัปเดตสมาชิก + ปล่อยโต๊ะ)
      const { data: checkoutRes, error: checkoutErr } = await supabase.rpc(
        'checkout_table_orders',
        {
          p_restaurant_id: restaurantId,
          p_staff_token: store?.staffToken || '',
          p_order_ids: targetOrderIds,
          p_table_uuid: tableUuid,
          p_payment_method: paymentMethod,
          p_payment_amount: received,
          p_change_amount: change,
          p_customer_id: selectedMember ? selectedMember.id : null,
          p_customer_phone: selectedMember ? selectedMember.phone : null,
          p_customer_name: selectedMember ? selectedMember.name : null,
        }
      );

      if (checkoutErr) throw checkoutErr;
      if (!checkoutRes || !checkoutRes.ok) {
        throw new Error(checkoutRes?.error || 'ไม่สามารถปิดบิลชำระเงินได้');
      }

      const finalSubtotal = Number(checkoutRes.subtotal ?? breakdown.subtotal);
      const finalSC = Number(checkoutRes.service_charge ?? breakdown.serviceCharge);
      const finalVat = Number(checkoutRes.vat ?? breakdown.vat);
      const finalGrandTotal = Number(checkoutRes.grand_total ?? targetGrandTotal);

      const receiptData = {
        storeName: restaurantPaymentInfo?.name || restaurantName,
        restaurantName: restaurantPaymentInfo?.name || restaurantName,
        tableName: getTableName(selectedOrderForPayment.table_uuid, selectedOrderForPayment.table_id),
        tableNumber: getTableName(selectedOrderForPayment.table_uuid, selectedOrderForPayment.table_id),
        orderIds: targetOrderIds,
        date: new Date(checkoutRes.paid_at || Date.now()).toLocaleString('th-TH'),
        paidAt: new Date(checkoutRes.paid_at || Date.now()).toLocaleString('th-TH'),
        items: (selectedOrderForPayment.order_items || []).filter((it) => it.status !== 'cancelled'),
        subtotal: finalSubtotal,
        serviceCharge: finalSC,
        serviceChargeRate: serviceRate,
        vat: finalVat,
        vatRate: vatRate,
        grandTotal: finalGrandTotal,
        paymentMethod: paymentMethod,
        paymentAmount: received,
        changeAmount: Math.max(0, received - finalGrandTotal),
        memberName: selectedMember ? selectedMember.name : null,
        memberPhone: selectedMember ? selectedMember.phone : null,
        memberVisits: selectedMember ? (Number(selectedMember.visit_count) || 0) + 1 : null,
        memberTotalSpent: selectedMember
          ? (Number(selectedMember.total_spent) || 0) + finalGrandTotal
          : null,
      };

      if (isMountedRef.current) {
        setSelectedOrderForPayment(null);
        setLastCompletedReceipt(receiptData);
        // เว้นจังหวะสั้นๆ ให้ Modal คิดเงินปิดสนิทก่อนเปิด Modal ใบเสร็จ (ป้องกันจอดำ/หลุดบน Web & iOS)
        setTimeout(() => {
          if (isMountedRef.current) {
            setReceiptModalVisible(true);
          }
        }, 120);
      }
      await Promise.all([fetchOrders(), fetchTables(), fetchPaidBills()]);
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', err.message);
      }
    } finally {
      isProcessingPaymentRef.current = false;
      if (isMountedRef.current) {
        setProcessingPayment(false);
      }
    }
  };

  // ยกเลิกรายการอาหารรายจาน (Void Item) พร้อมเหตุผล
  const handleConfirmVoidItem = async () => {
    if (voidingItem || !voidItemTarget?.id) return;
    try {
      setVoidingItem(true);
      const { data, error } = await supabase.rpc('void_order_item', {
        p_restaurant_id: restaurantId,
        p_staff_token: store?.staffToken || '',
        p_order_item_id: voidItemTarget.id,
        p_reason: voidReasonInput.trim() || 'พนักงานยกเลิกรายการ',
        p_staff_name: store?.staffName || (isKitchenRole ? 'พนักงานครัว' : 'แคชเชียร์'),
      });
      if (error) throw error;
      if (!data || !data.ok) {
        throw new Error(data?.error || 'ไม่สามารถยกเลิกรายการได้');
      }
      if (isMountedRef.current) {
        setVoidItemTarget(null);
        setVoidReasonInput('');
        showNotice('ยกเลิกรายการแล้ว', `ยกเลิก "${voidItemTarget.item_name}" เรียบร้อยแล้ว`);
      }
      await Promise.all([fetchOrders(), fetchTables()]);
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถยกเลิกรายการได้');
      }
    } finally {
      if (isMountedRef.current) setVoidingItem(false);
    }
  };

  // สลับสถานะเมนูหมด (86) จากหน้าพนักงานครัว/แคชเชียร์
  // โหลดประวัติบิลที่ชำระเงินแล้ว (สำหรับพิมพ์ใบเสร็จซ้ำ / คืนเงิน)
  const fetchPaidBills = async () => {
    if (!restaurantId || !store?.staffToken) return;
    try {
      if (isMountedRef.current) setLoadingPaidBills(true);
      const { data: res, error } = await supabase.rpc('staff_get_paid_bills', {
        p_restaurant_id: restaurantId,
        p_staff_token: store.staffToken,
        p_limit: 40,
      });
      if (error) throw error;
      if (isMountedRef.current && res?.ok) {
        setPaidBills(Array.isArray(res.bills) ? res.bills : []);
      }
    } catch (err) {
      console.warn('fetchPaidBills warning:', err);
    } finally {
      if (isMountedRef.current) setLoadingPaidBills(false);
    }
  };

  const handleReprintBill = (bill) => {
    if (!bill) return;
    const isTakeaway = bill.order_type === 'takeaway' || (!bill.table_uuid && Number(bill.table_id) === 0);
    const label = isTakeaway
      ? bill.queue_label || `กลับบ้าน #${bill.id}`
      : getTableName(bill.table_uuid, bill.table_id);

    setLastCompletedReceipt({
      storeName: restaurantPaymentInfo?.name || restaurantName,
      restaurantName: restaurantPaymentInfo?.name || restaurantName,
      tableName: label,
      tableNumber: label,
      orderIds: [bill.id],
      date: new Date(bill.paid_at || bill.created_at).toLocaleString('th-TH'),
      paidAt: new Date(bill.paid_at || bill.created_at).toLocaleString('th-TH'),
      items: Array.isArray(bill.order_items) ? bill.order_items : [],
      subtotal: Number(bill.subtotal || 0),
      serviceCharge: Number(bill.service_charge_amount || 0),
      serviceChargeRate: Number(restaurantPaymentInfo?.service_charge_rate || 0),
      vat: Number(bill.vat_amount || 0),
      vatRate: Number(restaurantPaymentInfo?.vat_rate || 0),
      grandTotal: Number(bill.total_amount || 0),
      paymentMethod: bill.payment_method || 'promptpay',
      paymentAmount: Number(bill.payment_amount || bill.total_amount || 0),
      changeAmount: Number(bill.change_amount || 0),
      memberName: bill.customer_name || null,
      memberPhone: bill.customer_phone || null,
    });
    setReceiptModalVisible(true);
  };

  const handleConfirmRefund = async () => {
    if (refundingBill || !refundTargetBill?.id) return;
    try {
      setRefundingBill(true);
      const { data: res, error } = await supabase.rpc('staff_refund_order', {
        p_restaurant_id: restaurantId,
        p_staff_token: store?.staffToken || '',
        p_order_id: refundTargetBill.id,
        p_reason: refundReasonInput.trim() || 'คืนเงินให้ลูกค้า',
        p_staff_name: store?.staffName || 'แคชเชียร์',
      });
      if (error) throw error;
      if (!res || !res.ok) {
        throw new Error(res?.error || 'ไม่สามารถทำรายการคืนเงินได้');
      }
      if (isMountedRef.current) {
        setRefundTargetBill(null);
        setRefundReasonInput('');
        showNotice('คืนเงินสำเร็จ', `บันทึกคืนเงินบิล #${refundTargetBill.id} เรียบร้อยแล้ว`);
      }
      await fetchPaidBills();
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถคืนเงินได้');
      }
    } finally {
      if (isMountedRef.current) setRefundingBill(false);
    }
  };

  const handleToggleMenu86 = async (menuItem) => {
    if (togglingMenuId) return;
    const nextAvail = menuItem.is_available === false;
    try {
      setTogglingMenuId(menuItem.id);
      const { data, error } = await supabase.rpc('staff_toggle_menu_availability', {
        p_restaurant_id: restaurantId,
        p_staff_token: store?.staffToken || '',
        p_menu_item_id: menuItem.id,
        p_is_available: nextAvail,
      });
      if (error) throw error;
      if (!data || !data.ok) {
        throw new Error(data?.error || 'ไม่สามารถอัปเดตสถานะเมนูได้');
      }
      await fetchMenus();
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถอัปเดตสถานะเมนูได้');
      }
    } finally {
      if (isMountedRef.current) setTogglingMenuId(null);
    }
  };

  const handleToggleIngredient86 = async (ingredientName, isCurrentlyDisabled, alsoToggleNamedMenus) => {
    if (togglingIngredientName || !ingredientName) return;
    const nextAvail = Boolean(isCurrentlyDisabled);
    try {
      setTogglingIngredientName(ingredientName);
      const { data, error } = await supabase.rpc('toggle_ingredient_availability', {
        p_restaurant_id: restaurantId,
        p_ingredient_name: ingredientName,
        p_is_available: nextAvail,
        p_staff_token: store?.staffToken || '',
        p_also_toggle_matching_menus: Boolean(alsoToggleNamedMenus),
      });
      if (error) throw error;
      if (!data || !data.ok) {
        throw new Error(data?.error || 'ไม่สามารถอัปเดตสถานะวัตถุดิบได้');
      }
      if (isMountedRef.current && Array.isArray(data.disabled_ingredients)) {
        setDisabledIngredients(data.disabled_ingredients);
      }
      await Promise.all([fetchMenus(), fetchStoreOptionConfig()]);
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถอัปเดตสถานะวัตถุดิบได้');
      }
    } finally {
      if (isMountedRef.current) setTogglingIngredientName(null);
    }
  };

  // -------------------------------------------------------------
  // ระบบรับออเดอร์หน้าร้าน (Take Order)
  // -------------------------------------------------------------
  const handleAddToCart = (menuItem) => {
    if (Array.isArray(menuItem?.option_groups) && menuItem.option_groups.length > 0) {
      setOptionPickerMenu(menuItem);
      return;
    }
    setCart((prev) => {
      const index = prev.findIndex((i) => (i.cartKey || i.id) === menuItem.id);
      if (index > -1) {
        const next = [...prev];
        next[index].qty += 1;
        return next;
      }
      return [
        ...prev,
        {
          ...menuItem,
          menuId: menuItem.id,
          cartKey: String(menuItem.id),
          displayName: menuItem.name,
          selectedOptions: [],
          qty: 1,
          note: '',
        },
      ];
    });
  };

  const handleConfirmOptionPicker = ({
    menuItem,
    quantity,
    selectedOptions,
    unitPrice,
    displayName,
    optionsKey,
  }) => {
    setCart((prev) => {
      const index = prev.findIndex((i) => (i.cartKey || i.id) === optionsKey);
      if (index > -1) {
        const next = [...prev];
        next[index].qty += quantity;
        return next;
      }
      return [
        ...prev,
        {
          ...menuItem,
          menuId: menuItem.id,
          cartKey: optionsKey,
          price: unitPrice,
          displayName,
          selectedOptions,
          qty: quantity,
          note: '',
        },
      ];
    });
    setOptionPickerMenu(null);
  };

  const handleUpdateCartQty = (targetKey, delta) => {
    setCart((prev) => {
      return prev
        .map((item) => {
          if ((item.cartKey || item.id) === targetKey) {
            const newQty = item.qty + delta;
            return newQty > 0 ? { ...item, qty: newQty } : null;
          }
          return item;
        })
        .filter(Boolean);
    });
  };

  const handleUpdateCartNote = (targetKey, noteText) => {
    setCart((prev) =>
      prev.map((item) =>
        (item.cartKey || item.id) === targetKey ? { ...item, note: noteText } : item
      )
    );
  };

  const handleClearCart = () => {
    setCart([]);
    setCartModalVisible(false);
  };

  const handlePrintThermalReceipt = (receipt) => {
    if (!receipt) return;
    if (Platform.OS === 'web') {
      const res = printThermalReceiptWeb(receipt, restaurantName);
      if (!res.ok) {
        showNotice('ไม่สามารถเปิดหน้าพิมพ์ได้', res.error || 'กรุณาลองใหม่อีกครั้ง');
      }
    } else {
      // แอปมือถือ (Android / iOS): พิมพ์ออกเครื่องพิมพ์ความร้อน Bluetooth (ESC/POS)
      handlePrintMobileBluetooth(receipt);
    }
  };

  const handleSaveReceiptImage = (receipt) => {
    if (!receipt) return;
    const res = downloadReceiptPngWeb(receipt, restaurantName);
    if (res.ok) {
      showAppAlert('บันทึกรูปใบเสร็จแล้ว', 'ดาวน์โหลดไฟล์รูปใบเสร็จ (PNG) ลงเครื่องเรียบร้อยครับ', {
        type: 'success',
      });
    } else {
      showNotice('ไม่สามารถบันทึกรูปได้', res.error || 'กรุณาลองใหม่อีกครั้ง');
    }
  };

  const handleOpenBluetoothModal = async () => {
    setBtModalVisible(true);
    setBtStatusMsg('');
    setBtScanning(true);
    const res = await scanBluetoothPrinters();
    if (isMountedRef.current) {
      setBtScanning(false);
      if (res.ok) {
        setBtDevices(res.devices || []);
        if (!res.devices || res.devices.length === 0) {
          setBtStatusMsg('ไม่พบเครื่องพิมพ์ Bluetooth ที่จับคู่ไว้ กรุณาจับคู่ในตั้งค่า Bluetooth ของมือถือก่อน');
        }
      } else {
        setBtDevices([]);
        setBtStatusMsg(res.error || 'ไม่สามารถค้นหาเครื่องพิมพ์ Bluetooth ได้');
      }
    }
  };

  const handleSelectBluetoothPrinter = async (dev) => {
    setSavedBtPrinter(dev);
    await saveBluetoothPrinter(dev);
    setBtModalVisible(false);
    showNotice('บันทึกเครื่องพิมพ์แล้ว', `เชื่อมต่อเครื่องพิมพ์เริ่มต้น: ${dev.name} (${dev.address})`);
  };

  const handlePrintMobileBluetooth = async (receipt) => {
    if (btPrinting) return;
    try {
      setBtPrinting(true);
      const res = await printReceiptViaBluetooth(receipt, savedBtPrinter, restaurantName);
      if (!isMountedRef.current) return;
      if (res.ok) {
        showNotice('พิมพ์ใบเสร็จสำเร็จ', `ส่งใบเสร็จไปยังเครื่องพิมพ์ ${savedBtPrinter?.name || 'Bluetooth'} เรียบร้อยแล้ว`);
      } else if (res.needsPrinterSelection) {
        handleOpenBluetoothModal();
      } else {
        showNotice('พิมพ์ผ่าน Bluetooth ไม่สำเร็จ', res.error || 'กรุณาตรวจสอบการเชื่อมต่อเครื่องพิมพ์');
      }
    } finally {
      if (isMountedRef.current) setBtPrinting(false);
    }
  };

  const cartTotalAmount = cart.reduce((sum, item) => sum + item.price * item.qty, 0);

  const handleSubmitStaffOrder = async () => {
    if (isSubmittingStaffOrderRef.current) return;
    if (!selectedTableForOrder) {
      showNotice('คำเตือน', 'กรุณาเลือกโต๊ะอาหารก่อนส่งออเดอร์');
      return;
    }
    if (cart.length === 0) {
      showNotice('คำเตือน', 'กรุณาเลือกรายการอาหารอย่างน้อย 1 รายการ');
      return;
    }

    try {
      isSubmittingStaffOrderRef.current = true;
      if (isMountedRef.current) {
        setSubmittingOrder(true);
      }

      const rpcItems = cart.map((item) => ({
        menu_item_id: item.menuId || item.id,
        quantity: item.qty,
        selected_options: item.selectedOptions || [],
        notes: item.note || null,
      }));

      const isTakeaway = Boolean(selectedTableForOrder?.isTakeaway);

      // ส่งออเดอร์ผ่าน Server RPC (submit_table_order) เพื่อบันทึก table_uuid / คิวสั่งกลับบ้าน และคำนวณราคาจริงจากฐานข้อมูล
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('submit_table_order', {
        p_restaurant_id: restaurantId,
        p_table_uuid: isTakeaway ? null : selectedTableForOrder.id,
        p_items: rpcItems,
        p_notes: null,
        p_staff_token: store?.staffToken || '',
        p_order_type: isTakeaway ? 'takeaway' : 'dine_in',
      });

      if (rpcErr) throw rpcErr;
      if (!rpcRes || !rpcRes.ok) {
        throw new Error(rpcRes?.error || 'ไม่สามารถส่งออเดอร์ได้');
      }

      if (soundEnabledRef.current) playChimeSound();

      if (isMountedRef.current) {
        const label = isTakeaway
          ? rpcRes.queue_label || 'สั่งกลับบ้าน'
          : selectedTableForOrder.table_number;
        showNotice('สำเร็จ!', `ส่งออเดอร์ของ ${label} เข้าห้องครัวแล้ว`);
        setCart([]);
        setCartModalVisible(false);
        setActiveTab(isKitchenRole ? 'kitchen' : 'cashier');
      }
      await Promise.all([fetchOrders(), fetchTables()]);
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาดในการส่งออเดอร์', err.message);
      }
    } finally {
      isSubmittingStaffOrderRef.current = false;
      if (isMountedRef.current) {
        setSubmittingOrder(false);
      }
    }
  };

  // -------------------------------------------------------------
  // ระบบย้ายโต๊ะ / รวมโต๊ะ (Move Table)
  // -------------------------------------------------------------
  const handleOpenMoveTable = (tbl) => {
    setSourceTable(tbl);
    setTargetTableId(null);
    setMoveTableModalVisible(true);
  };

  const handleExecuteMoveTable = async () => {
    if (isMovingTableRef.current) return;
    if (!sourceTable || !targetTableId) {
      showNotice('คำเตือน', 'กรุณาเลือกโต๊ะปลายทางที่ต้องการย้ายไป');
      return;
    }

    const targetTableObj = tables.find((t) => t.id === targetTableId);
    if (!targetTableObj) return;

    try {
      isMovingTableRef.current = true;
      if (isMountedRef.current) {
        setMovingTable(true);
      }

      const { data: moveRes, error: moveErr } = await supabase.rpc('staff_move_table', {
        p_restaurant_id: restaurantId,
        p_staff_token: store?.staffToken || '',
        p_source_table_uuid: sourceTable.id,
        p_target_table_uuid: targetTableObj.id,
      });
      if (moveErr) throw moveErr;
      if (!moveRes || !moveRes.ok) {
        throw new Error(moveRes?.error || 'ไม่สามารถย้ายโต๊ะได้');
      }

      if (isMountedRef.current) {
        showNotice('สำเร็จ', `ย้ายจาก ${sourceTable.table_number} ไปยัง ${targetTableObj.table_number} เรียบร้อยแล้ว`);
        setMoveTableModalVisible(false);
      }
      await Promise.all([fetchTables(), fetchOrders()]);
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('ย้ายโต๊ะไม่สำเร็จ', err.message);
      }
    } finally {
      isMovingTableRef.current = false;
      if (isMountedRef.current) {
        setMovingTable(false);
      }
    }
  };

  // สร้างหมวดหมู่ไดนามิกจากเมนูของร้านนี้เท่านั้น
  const dynamicCategories = useMemo(() => {
    const cats = new Set(['ทั้งหมด']);
    menus.forEach((m) => {
      if (m.category && m.category.trim()) cats.add(m.category.trim());
    });
    return Array.from(cats);
  }, [menus]);

  // เมนูที่ผ่านการกรองค้นหา & หมวดหมู่
  const filteredMenuItems = useMemo(() => {
    return menus.filter((m) => {
      const matchCat = selectedCategory === 'ทั้งหมด' || m.category === selectedCategory;
      const matchQuery = m.name.toLowerCase().includes(searchMenuQuery.toLowerCase());
      return matchCat && matchQuery;
    });
  }, [menus, selectedCategory, searchMenuQuery]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.surface} />

      {/* Top Header (Responsive: บนมือถือแยกเป็น 2 แถวให้เห็นปุ่มครบไม่ล้นจอ) */}
      <View style={[styles.header, isMobile && styles.headerMobile]}>
        <View style={[styles.headerTopRow, !isMobile && { flex: 1 }]}>
          <TouchableOpacity style={styles.backBtn} onPress={onBack} activeOpacity={0.7}>
            <Icon name="chevron-back" size={16} color={colors.textSecondary} />
            <Text style={styles.backBtnText}>ออกจากร้าน</Text>
          </TouchableOpacity>

          <View style={[styles.storeInfoBox, isMobile && styles.storeInfoBoxMobile]}>
            <Text style={[styles.storeTitle, isMobile && { maxWidth: '100%' }]} numberOfLines={1}>
              {restaurantName}
            </Text>
            <View style={styles.roleBadge}>
              <View
                style={[
                  styles.greenPulseDot,
                  isKitchenRole && { backgroundColor: colors.warning },
                ]}
              />
              <Text
                style={[
                  styles.roleBadgeText,
                  isKitchenRole && { color: colors.warning },
                ]}
                numberOfLines={1}
              >
                {isKitchenRole
                  ? isMobile
                    ? 'พนักงานครัว'
                    : 'โหมดพนักงานครัว (Kitchen Staff)'
                  : isMobile
                  ? 'แคชเชียร์ / รับออเดอร์'
                  : 'โหมดพนักงานขาย / แคชเชียร์ (Cashier)'}
              </Text>
            </View>
          </View>
        </View>

        {/* ปุ่มแชทแอดมิน + เมนูหมด + เสียงแจ้งเตือน */}
        <View style={[styles.headerActionsRow, isMobile && styles.headerActionsRowMobile]}>
          <TouchableOpacity
            style={[
              styles.soundBtn,
              isMobile && styles.soundBtnMobile,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.primaryBorder,
                borderWidth: 1,
              },
            ]}
            onPress={() => setSupportChatVisible(true)}
            activeOpacity={0.8}
          >
            <Icon name="chatbubble-ellipses-outline" size={14} color={colors.primaryDark} />
            <Text style={[styles.soundBtnText, { color: colors.primaryDark }]} numberOfLines={1}>
              แชทแอดมิน
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.soundBtn,
              isMobile && styles.soundBtnMobile,
              {
                backgroundColor: colors.warningSoft,
                borderColor: colors.warningBorder,
                borderWidth: 1,
              },
            ]}
            onPress={() => {
              setMenu86Search('');
              setMenu86ModalVisible(true);
            }}
            activeOpacity={0.8}
          >
            <Icon name="ban-outline" size={14} color={colors.warning} />
            <Text style={[styles.soundBtnText, { color: colors.warning }]} numberOfLines={1}>
              {disabledIngredients.length > 0 ? `เมนู/วัตถุดิบหมด (${disabledIngredients.length})` : 'เมนู/วัตถุดิบหมด'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.soundBtn,
              isMobile && styles.soundBtnMobile,
              soundEnabled ? styles.soundBtnOn : styles.soundBtnOff,
              { borderWidth: 1, borderColor: soundEnabled ? colors.primaryBorder : colors.dangerBorder },
            ]}
            onPress={() => {
              const nextState = !soundEnabled;
              setSoundEnabled(nextState);
              if (nextState) {
                playChimeSound();
              }
            }}
            activeOpacity={0.8}
          >
            <Icon
              name={soundEnabled ? 'notifications-outline' : 'notifications-off-outline'}
              size={15}
              color={soundEnabled ? colors.primaryDeep : colors.danger}
            />
            <Text
              style={[styles.soundBtnText, !soundEnabled && { color: colors.danger }]}
              numberOfLines={1}
            >
              {soundEnabled ? 'เตือนเปิด' : 'ปิดเตือน'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* แบนเนอร์แจ้งเตือนเมื่อมีออเดอร์ใหม่เข้ามาแบบ Realtime */}
      {newOrderBanner && (
        <View style={styles.newOrderBanner}>
          <View style={styles.newOrderBannerLeft}>
            <View style={styles.newOrderBannerIcon}>
              <Icon name="notifications" size={18} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.newOrderBannerTitle}>
                มีออเดอร์ใหม่เข้า! ({newOrderBanner.tableLabel})
              </Text>
              <Text style={styles.newOrderBannerSub}>
                ยอดออเดอร์ ฿{Number(newOrderBanner.amount || 0).toLocaleString()} •{' '}
                {isKitchenRole ? 'แตะเพื่อดูคิวในห้องครัว' : 'แตะเพื่อดูรายการออเดอร์'}
              </Text>
            </View>
          </View>
          <View style={styles.newOrderBannerActions}>
            <TouchableOpacity
              style={styles.newOrderBannerViewBtn}
              onPress={() => {
                setActiveTab(isKitchenRole ? 'kitchen' : 'cashier');
                setNewOrderBanner(null);
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.newOrderBannerViewText}>ดูออเดอร์</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.newOrderBannerCloseBtn}
              onPress={() => setNewOrderBanner(null)}
              activeOpacity={0.75}
            >
              <Icon name="close" size={16} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* แถบ Tab หลัก แยกตามสิทธิ์บทบาท (พนักงานครัว vs แคชเชียร์) */}
      <View style={styles.tabBar}>
        {isKitchenRole && (
          <TouchableOpacity
            style={[styles.tabItem, activeTab === 'kitchen' && styles.tabItemActive]}
            onPress={() => setActiveTab('kitchen')}
          >
            <View style={styles.tabIconBadgeRow}>
              <Icon
                name="flame-outline"
                size={18}
                color={activeTab === 'kitchen' ? colors.primary : colors.textMuted}
              />
              {orders.filter((o) => o.status === 'pending' || o.status === 'cooking').length > 0 && (
                <View style={styles.badgeCountInline}>
                  <Text style={styles.badgeCountText}>
                    {orders.filter((o) => o.status === 'pending' || o.status === 'cooking').length}
                  </Text>
                </View>
              )}
            </View>
            <Text
              style={[
                styles.tabLabel,
                isNarrowPhone && { fontSize: 11.5 },
                activeTab === 'kitchen' && styles.tabLabelActive,
              ]}
              numberOfLines={1}
            >
              ห้องครัว (คิวทำอาหาร)
            </Text>
          </TouchableOpacity>
        )}

        {isCashierRole && (
          <>
            <TouchableOpacity
              style={[styles.tabItem, activeTab === 'cashier' && styles.tabItemActive]}
              onPress={() => setActiveTab('cashier')}
            >
              <View style={styles.tabIconBadgeRow}>
                <Icon
                  name="cash-outline"
                  size={18}
                  color={activeTab === 'cashier' ? colors.primary : colors.textMuted}
                />
                {cashierTableBills.length > 0 && (
                  <View style={[styles.badgeCountInline, { backgroundColor: colors.info }]}>
                    <Text style={styles.badgeCountText}>{cashierTableBills.length}</Text>
                  </View>
                )}
              </View>
              <Text
                style={[
                  styles.tabLabel,
                  isNarrowPhone && { fontSize: 11.5 },
                  activeTab === 'cashier' && styles.tabLabelActive,
                ]}
                numberOfLines={1}
              >
                แคชเชียร์
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabItem, activeTab === 'take_order' && styles.tabItemActive]}
              onPress={() => setActiveTab('take_order')}
            >
              <View style={styles.tabIconBadgeRow}>
                <Icon
                  name="create-outline"
                  size={18}
                  color={activeTab === 'take_order' ? colors.primary : colors.textMuted}
                />
              </View>
              <Text
                style={[
                  styles.tabLabel,
                  isNarrowPhone && { fontSize: 11.5 },
                  activeTab === 'take_order' && styles.tabLabelActive,
                ]}
                numberOfLines={1}
              >
                รับออเดอร์
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabItem, activeTab === 'tables' && styles.tabItemActive]}
              onPress={() => setActiveTab('tables')}
            >
              <View style={styles.tabIconBadgeRow}>
                <Icon
                  name="grid-outline"
                  size={18}
                  color={activeTab === 'tables' ? colors.primary : colors.textMuted}
                />
              </View>
              <Text
                style={[
                  styles.tabLabel,
                  isNarrowPhone && { fontSize: 11.5 },
                  activeTab === 'tables' && styles.tabLabelActive,
                ]}
                numberOfLines={1}
              >
                ผังโต๊ะ
              </Text>
            </TouchableOpacity>
          </>
        )}
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.loadingText}>กำลังเชื่อมต่อข้อมูลร้านค้าแบบ Realtime...</Text>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          {/* ========================================================= */}
          {/* TAB 1: ห้องครัว (Kitchen Display KDS) */}
          {/* ========================================================= */}
          {activeTab === 'kitchen' && (
            <View style={{ flex: 1, padding: isCompactMobile ? 12 : 16 }}>
              {/* ตัวกรองสถานะในครัว (เฉพาะรอทำและกำลังปรุง เมื่อกดยืนยันพร้อมเสิร์ฟจะย้ายไปรอเสิร์ฟที่หน้าแคชเชียร์ทันที) */}
              <View style={styles.filterRow}>
                {[
                  { id: 'all', icon: 'list-outline', label: `คิวทำอาหาร (${activeKitchenOrders.length})` },
                  { id: 'pending', icon: 'time-outline', label: `รอทำ (${orders.filter((o) => o.status === 'pending').length})` },
                  { id: 'cooking', icon: 'flame-outline', label: `กำลังปรุง (${orders.filter((o) => o.status === 'cooking').length})` },
                ].map((chip) => (
                  <TouchableOpacity
                    key={chip.id}
                    style={[styles.filterChip, kitchenFilter === chip.id && styles.filterChipActive]}
                    onPress={() => setKitchenFilter(chip.id)}
                  >
                    <Icon
                      name={chip.icon}
                      size={14}
                      color={kitchenFilter === chip.id ? colors.textOnPrimary : colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.filterChipText,
                        kitchenFilter === chip.id && styles.filterChipTextActive,
                      ]}
                    >
                      {chip.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <ScrollView contentContainerStyle={{ paddingBottom: 20 }}>
                {kitchenOrders.length === 0 ? (
                  <View style={styles.emptyState}>
                    <View style={styles.emptyIconCircle}>
                      <Icon name="restaurant-outline" size={32} color={colors.textFaint} />
                    </View>
                    <Text style={styles.emptyTitle}>ไม่มีออเดอร์ค้างในห้องครัว</Text>
                    <Text style={styles.emptySubtitle}>
                      เมื่อมีออเดอร์ใหม่เข้ามา รายการจะแสดงขึ้นที่นี่อัตโนมัติ (ออเดอร์ที่ยืนยันพร้อมเสิร์ฟแล้วจะส่งต่อให้หน้าแคชเชียร์ทันที)
                    </Text>
                  </View>
                ) : (
                  kitchenOrders.map((order) => {
                    const isPending = order.status === 'pending';
                    const isCooking = order.status === 'cooking';
                    const roundInfo = tableOrderRoundMap[order.id];

                    return (
                      <View
                        key={order.id}
                        style={[
                          styles.kitchenCard,
                          isPending && styles.cardPending,
                          isCooking && styles.cardCooking,
                        ]}
                      >
                        <View style={styles.kitchenCardHeader}>
                          <View style={{ flex: 1, paddingRight: 8 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                              <Text style={styles.tableName}>
                                {getTableName(order.table_id)}
                                {roundInfo?.isAddOn ? ` (${roundInfo.badgeText})` : ''} • ออเดอร์ #{order.id}
                              </Text>
                              {roundInfo?.isAddOn && (
                                <View style={styles.addOnBadge}>
                                  <Icon name="add-circle-outline" size={12} color={colors.danger} />
                                  <Text style={styles.addOnBadgeText}>{roundInfo.badgeText}</Text>
                                </View>
                              )}
                            </View>
                            <Text style={styles.orderTime}>{getTimeElapsed(order.created_at)}</Text>
                          </View>

                          <View
                            style={[
                              styles.statusTag,
                              isPending && styles.statusPendingTag,
                              isCooking && styles.statusCookingTag,
                            ]}
                          >
                            <Text
                              style={[
                                styles.statusTagText,
                                isPending && styles.statusPendingText,
                                isCooking && styles.statusCookingText,
                              ]}
                            >
                              {isPending && 'รอเริ่มทำ'}
                              {isCooking && 'กำลังปรุง'}
                            </Text>
                          </View>
                        </View>

                        <View style={styles.divider} />

                        {/* รายการอาหาร */}
                        <View style={styles.itemsList}>
                          {(order.order_items || []).map((sub, sIdx) => {
                            const isVoided = sub.status === 'cancelled';
                            return (
                              <View key={sub.id || sIdx} style={[styles.orderItemRow, { alignItems: 'center' }]}>
                                <View style={{ flex: 1 }}>
                                  <Text
                                    style={[
                                      styles.orderItemName,
                                      isVoided && { textDecorationLine: 'line-through', color: colors.textMuted },
                                    ]}
                                  >
                                    • {sub.item_name || (sub.notes ? sub.notes.split(' (')[0] : `เมนู #${sIdx + 1}`)}
                                    {isVoided ? ' (ยกเลิกแล้ว)' : ''}
                                  </Text>
                                  {sub.notes && !isVoided && (
                                    <Text style={styles.orderItemNote}>({sub.notes})</Text>
                                  )}
                                  {isVoided && sub.void_reason ? (
                                    <Text style={[styles.orderItemNote, { color: colors.danger }]}>
                                      เหตุผล: {sub.void_reason}
                                    </Text>
                                  ) : null}
                                </View>
                                <Text style={[styles.orderItemQty, isVoided && { textDecorationLine: 'line-through' }]}>
                                  x{sub.quantity}
                                </Text>
                                {!isVoided && sub.id ? (
                                  <TouchableOpacity
                                    onPress={() => {
                                      setVoidItemTarget(sub);
                                      setVoidReasonInput('');
                                    }}
                                    style={{
                                      marginLeft: 8,
                                      paddingHorizontal: 8,
                                      paddingVertical: 3,
                                      borderRadius: 6,
                                      backgroundColor: colors.dangerSoft,
                                      borderWidth: 1,
                                      borderColor: colors.dangerBorder,
                                    }}
                                  >
                                    <Text style={{ fontSize: 11, fontWeight: '700', color: colors.danger }}>
                                      ยกเลิก
                                    </Text>
                                  </TouchableOpacity>
                                ) : null}
                              </View>
                            );
                          })}
                        </View>

                        {/* ปุ่มเปลี่ยนสถานะของห้องครัว (รับออเดอร์ -> ยืนยันพร้อมเสิร์ฟ แล้วส่งต่อให้หน้าแคชเชียร์ทันที) */}
                        <View style={styles.actionBtnRow}>
                          {isPending && (
                            <TouchableOpacity
                              style={styles.btnStartCook}
                              onPress={() => updateOrderStatus(order.id, 'cooking')}
                            >
                              <Icon name="flame-outline" size={16} color={colors.textOnPrimary} />
                              <Text style={styles.btnActionText}>รับออเดอร์ / เริ่มปรุงอาหาร</Text>
                            </TouchableOpacity>
                          )}

                          {isCooking && (
                            <TouchableOpacity
                              style={styles.btnFinishCook}
                              onPress={() => updateOrderStatus(order.id, 'ready')}
                            >
                              <Icon name="checkmark-circle-outline" size={16} color={colors.textOnPrimary} />
                              <Text style={styles.btnActionText}>ยืนยันพร้อมเสิร์ฟ (ส่งต่อหน้าแคชเชียร์)</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      </View>
                    );
                  })
                )}
              </ScrollView>
            </View>
          )}

          {/* ========================================================= */}
          {/* TAB 2: แคชเชียร์ (แบ่งเป็น 2 ส่วน: 1. รอเสิร์ฟ | 2. คิดเงิน) */}
          {/* ========================================================= */}
          {activeTab === 'cashier' && (
            <View style={{ flex: 1, padding: isCompactMobile ? 12 : 16 }}>
              {/* แถบปุ่มสลับ 3 ส่วนในหน้าแคชเชียร์: รอเสิร์ฟ | คิดเงิน | ประวัติบิล */}
              <View style={styles.cashierSubTabBar}>
                <TouchableOpacity
                  style={[
                    styles.cashierSubTabBtn,
                    isCompactMobile && styles.cashierSubTabBtnCompact,
                    cashierSubTab === 'serve' && styles.cashierSubTabBtnActiveServe,
                  ]}
                  onPress={() => setCashierSubTab('serve')}
                >
                  <Icon
                    name="notifications-outline"
                    size={16}
                    color={cashierSubTab === 'serve' ? colors.textOnPrimary : colors.textSecondary}
                  />
                  <Text
                    style={[
                      styles.cashierSubTabText,
                      isCompactMobile && styles.cashierSubTabTextCompact,
                      cashierSubTab === 'serve' && styles.cashierSubTabTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    {isCompactMobile ? `รอเสิร์ฟ (${readyToServeOrders.length})` : `1. รอเสิร์ฟ (${readyToServeOrders.length})`}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.cashierSubTabBtn,
                    isCompactMobile && styles.cashierSubTabBtnCompact,
                    cashierSubTab === 'billing' && styles.cashierSubTabBtnActiveBilling,
                  ]}
                  onPress={() => setCashierSubTab('billing')}
                >
                  <Icon
                    name="wallet-outline"
                    size={16}
                    color={cashierSubTab === 'billing' ? colors.textOnPrimary : colors.textSecondary}
                  />
                  <Text
                    style={[
                      styles.cashierSubTabText,
                      isCompactMobile && styles.cashierSubTabTextCompact,
                      cashierSubTab === 'billing' && styles.cashierSubTabTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    {isCompactMobile ? `คิดเงิน (${cashierTableBills.length})` : `2. คิดเงิน (${cashierTableBills.length})`}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.cashierSubTabBtn,
                    isCompactMobile && styles.cashierSubTabBtnCompact,
                    cashierSubTab === 'history' && styles.cashierSubTabBtnActiveBilling,
                  ]}
                  onPress={() => {
                    setCashierSubTab('history');
                    fetchPaidBills();
                  }}
                >
                  <Icon
                    name="time-outline"
                    size={16}
                    color={cashierSubTab === 'history' ? colors.textOnPrimary : colors.textSecondary}
                  />
                  <Text
                    style={[
                      styles.cashierSubTabText,
                      isCompactMobile && styles.cashierSubTabTextCompact,
                      cashierSubTab === 'history' && styles.cashierSubTabTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    {isCompactMobile ? 'ประวัติบิล' : '3. ประวัติบิล'}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* --------------------------------------------------------- */}
              {/* ส่วนที่ 1: รอเสิร์ฟ (แสดงเฉพาะใบออเดอร์ที่ครัวยืนยันพร้อมเสิร์ฟแล้ว) */}
              {/* --------------------------------------------------------- */}
              {cashierSubTab === 'serve' && (
                <ScrollView contentContainerStyle={{ paddingBottom: 30 }}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>รายการอาหารพร้อมเสิร์ฟ (รอเดินเสิร์ฟ)</Text>
                    <Text style={styles.sectionSub}>
                      มีทั้งหมด {readyToServeOrders.length} ใบออเดอร์ที่ครัวทำเสร็จแล้ว รอกดยืนยันเสิร์ฟ
                    </Text>
                  </View>

                  {readyToServeOrders.length === 0 ? (
                    <View style={styles.emptyState}>
                      <View style={styles.emptyIconCircle}>
                        <Icon name="restaurant-outline" size={32} color={colors.textFaint} />
                      </View>
                      <Text style={styles.emptyTitle}>ไม่มีรายการรอเสิร์ฟในขณะนี้</Text>
                      <Text style={styles.emptySubtitle}>
                        เมื่อห้องครัวกด "ยืนยันพร้อมเสิร์ฟ" ใบออเดอร์จะเด้งขึ้นมาที่นี่ทันที
                      </Text>
                    </View>
                  ) : (
                    readyToServeOrders.map((order) => {
                      const roundInfo = tableOrderRoundMap[order.id];

                      return (
                        <View
                          key={`serve-order-${order.id}`}
                          style={[styles.kitchenCard, { borderLeftColor: colors.orangeStrong }]}
                        >
                          <View style={styles.kitchenCardHeader}>
                            <View style={{ flex: 1, paddingRight: 8 }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                                <Text style={styles.tableName}>
                                  {getTableName(order.table_id)}
                                  {roundInfo?.isAddOn ? ` (${roundInfo.badgeText})` : ''} • ออเดอร์ #{order.id}
                                </Text>
                                {roundInfo?.isAddOn ? (
                                  <View style={styles.addOnBadge}>
                                    <Icon name="add-circle-outline" size={12} color={colors.danger} />
                                    <Text style={styles.addOnBadgeText}>{roundInfo.badgeText}</Text>
                                  </View>
                                ) : (
                                  <View style={styles.cashierRoundTag}>
                                    <Text style={styles.cashierRoundTagText}>รอบที่ 1 (ออเดอร์เปิดโต๊ะ)</Text>
                                  </View>
                                )}
                              </View>
                              <Text style={styles.orderTime}>{getTimeElapsed(order.created_at)}</Text>
                            </View>

                            <View style={[styles.statusTag, { backgroundColor: colors.orangeSoft }]}>
                              <Icon name="notifications-outline" size={12} color={colors.orange} />
                              <Text style={[styles.statusTagText, { color: colors.orange, marginLeft: 4 }]}>
                                พร้อมเสิร์ฟ!
                              </Text>
                            </View>
                          </View>

                          <View style={styles.divider} />

                          <View style={styles.itemsList}>
                            {(order.order_items || []).map((sub, sIdx) => (
                              <View key={sub.id || sIdx} style={styles.orderItemRow}>
                                <View style={{ flex: 1, paddingRight: 8 }}>
                                  <Text style={styles.orderItemName}>
                                    • {sub.item_name || (sub.notes ? sub.notes.split(' (')[0] : `เมนู #${sIdx + 1}`)}
                                  </Text>
                                  {sub.notes ? (
                                    <Text style={styles.orderItemNote}>({sub.notes})</Text>
                                  ) : null}
                                </View>
                                <Text style={styles.orderItemQty}>x{sub.quantity}</Text>
                              </View>
                            ))}
                          </View>

                          <View style={styles.actionBtnRow}>
                            <TouchableOpacity
                              style={styles.btnConfirmServeRound}
                              onPress={() => updateOrderStatus(order.id, 'served')}
                            >
                              <Icon name="checkmark-done-outline" size={16} color={colors.textOnPrimary} />
                              <Text style={styles.btnConfirmServeRoundText}>
                                กดยืนยัน: เสิร์ฟออเดอร์แล้ว
                              </Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })
                  )}
                </ScrollView>
              )}

              {/* --------------------------------------------------------- */}
              {/* ส่วนที่ 2: คิดเงิน (แสดงทุกโต๊ะที่มีบิลเปิดอยู่ รวมบิลตามโต๊ะ) */}
              {/* --------------------------------------------------------- */}
              {cashierSubTab === 'billing' && (
                <ScrollView contentContainerStyle={{ paddingBottom: 30 }}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>รายการรอชำระเงิน (รวมบิลตามโต๊ะ)</Text>
                    <Text style={styles.sectionSub}>
                      มีทั้งหมด {cashierTableBills.length} โต๊ะที่ยังไม่ปิดยอด (จาก {orders.length} รอบออเดอร์)
                    </Text>
                  </View>

                  {cashierTableBills.length === 0 ? (
                    <View style={styles.emptyState}>
                      <View style={styles.emptyIconCircle}>
                        <Icon name="receipt-outline" size={32} color={colors.textFaint} />
                      </View>
                      <Text style={styles.emptyTitle}>ไม่มีบิลค้างชำระ</Text>
                      <Text style={styles.emptySubtitle}>ทุกโต๊ะชำระเงินเรียบร้อยแล้ว</Text>
                    </View>
                  ) : (
                    cashierTableBills.map((bill) => (
                      <View
                        key={bill.order_type === 'takeaway' ? `takeaway-bill-${bill.id}` : `table-bill-${bill.table_uuid || bill.table_id}`}
                        style={styles.cashierCard}
                      >
                        <View style={styles.cashierCardHeader}>
                          <View style={{ flex: 1, paddingRight: 8 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <Text style={styles.cashierTableTitle}>
                                {bill.order_type === 'takeaway'
                                  ? bill.queue_label || `กลับบ้าน #${bill.id}`
                                  : getTableName(bill.table_uuid, bill.table_id)}
                              </Text>
                              {bill.ordersCount > 1 && (
                                <View style={styles.cashierRoundTag}>
                                  <Text style={styles.cashierRoundTagText}>
                                    รวม {bill.ordersCount} รอบออเดอร์
                                  </Text>
                                </View>
                              )}
                            </View>
                            <Text style={styles.cashierOrderSub}>
                              {bill.ordersCount > 1
                                ? `ออเดอร์ #${bill.orderIds.join(', #')} • เปิดโต๊ะ ${getTimeElapsed(bill.created_at)}`
                                : `บิล #${bill.id} • ${getTimeElapsed(bill.created_at)}`}
                            </Text>
                          </View>
                          <Text style={styles.cashierTotalAmount}>฿{formatBaht(bill.total_amount)}</Text>
                        </View>

                        <View style={styles.divider} />

                        {/* แสดงรายการอาหารแยกตามรอบ พร้อมสถานะของแต่ละรอบ */}
                        {(bill.rounds || []).map((round, rIdx) => {
                          const isRoundPending = round.status === 'pending';
                          const isRoundCooking = round.status === 'cooking';
                          const isRoundReady = round.status === 'ready';
                          const isRoundServed = round.status === 'served';

                          return (
                            <View
                              key={round.id}
                              style={[
                                styles.cashierRoundBox,
                                rIdx > 0 && { marginTop: 10 },
                                isRoundReady && styles.cashierRoundBoxReady,
                              ]}
                            >
                              <View style={styles.cashierRoundHeader}>
                                <Text style={styles.cashierRoundTitle}>
                                  รอบที่ {round.roundNum} ({round.roundLabel}) • #{round.id}
                                </Text>

                                {isRoundPending && (
                                  <View style={[styles.statusTag, styles.statusPendingTag]}>
                                    <Icon name="time-outline" size={12} color={colors.warning} />
                                    <Text style={[styles.statusTagText, styles.statusPendingText, { marginLeft: 4 }]}>
                                      รอครัวรับออเดอร์
                                    </Text>
                                  </View>
                                )}

                                {isRoundCooking && (
                                  <View style={[styles.statusTag, styles.statusCookingTag]}>
                                    <Icon name="flame-outline" size={12} color={colors.info} />
                                    <Text style={[styles.statusTagText, styles.statusCookingText, { marginLeft: 4 }]}>
                                      ครัวกำลังปรุง
                                    </Text>
                                  </View>
                                )}

                                {isRoundReady && (
                                  <TouchableOpacity
                                    style={[styles.statusTag, { backgroundColor: colors.orangeSoft }]}
                                    onPress={() => setCashierSubTab('serve')}
                                  >
                                    <Icon name="notifications-outline" size={12} color={colors.orange} />
                                    <Text style={[styles.statusTagText, { color: colors.orange, marginLeft: 4 }]}>
                                      รอเสิร์ฟ (ไปแท็บรอเสิร์ฟ)
                                    </Text>
                                  </TouchableOpacity>
                                )}

                                {isRoundServed && (
                                  <View style={[styles.statusTag, styles.statusServedTag]}>
                                    <Icon name="checkmark-circle-outline" size={12} color={colors.success} />
                                    <Text style={[styles.statusTagText, styles.statusServedText, { marginLeft: 4 }]}>
                                      เสิร์ฟออเดอร์แล้ว
                                    </Text>
                                  </View>
                                )}
                              </View>

                              {(round.order_items || []).map((item, idx) => (
                                <View key={item.id || idx} style={styles.cashierItemRow}>
                                  <Text style={styles.cashierItemName} numberOfLines={1}>
                                    • {item.item_name || (item.notes ? item.notes.split(' (')[0] : `เมนู #${idx + 1}`)}
                                    {item.notes ? ` (${item.notes})` : ''}
                                  </Text>
                                  <Text style={styles.cashierItemQty}>x{item.quantity}</Text>
                                  <Text style={styles.cashierItemPrice}>
                                    ฿{formatBaht(item.price_per_item * item.quantity)}
                                  </Text>
                                </View>
                              ))}
                            </View>
                          );
                        })}

                        <View style={styles.divider} />

                        {/* แถบแจ้งสถานะภาพรวมการเสิร์ฟของโต๊ะนี้ก่อนคิดเงิน */}
                        {bill.unservedCount > 0 ? (
                          <View style={styles.unservedWarningBanner}>
                            <Icon name="warning-outline" size={15} color={colors.warning} />
                            <Text style={styles.unservedWarningText}>
                              มีออเดอร์ยังเสิร์ฟไม่ครบ ({bill.unservedCount} รอบจาก {bill.ordersCount} รอบ)
                              {bill.readyToServeCount > 0
                                ? ` • รอกดเสิร์ฟ ${bill.readyToServeCount} รอบ`
                                : ' • กำลังทำในครัว'}
                            </Text>
                          </View>
                        ) : (
                          <View style={styles.allServedBanner}>
                            <Icon name="checkmark-circle-outline" size={15} color={colors.primaryDeep} />
                            <Text style={styles.allServedBannerText}>
                              เสิร์ฟอาหารครบทุกรอบแล้ว พร้อมคิดเงิน
                            </Text>
                          </View>
                        )}

                        {/* 2 ปุ่มการทำงาน: ย้ายโต๊ะ (เฉพาะทานที่ร้าน) และ คิดเงิน */}
                        <View style={styles.cashierActionRow}>
                          {bill.order_type !== 'takeaway' && (
                            <TouchableOpacity
                              style={styles.btnMoveTableQuick}
                              onPress={() => {
                                const tblObj = tables.find(
                                  (t) =>
                                    t.id === bill.table_id ||
                                    t.id === bill.table_uuid ||
                                    t.table_number === `โต๊ะ ${bill.table_id}` ||
                                    parseInt((t.table_number || '').replace(/\D/g, '') || 0, 10) === Number(bill.table_id)
                                );
                                handleOpenMoveTable(
                                  tblObj || { table_number: getTableName(bill.table_id), id: bill.table_id }
                                );
                              }}
                            >
                              <Icon name="swap-horizontal-outline" size={14} color={colors.textSecondary} />
                              <Text style={styles.btnMoveTableQuickText}>ย้ายโต๊ะ</Text>
                            </TouchableOpacity>
                          )}

                          <TouchableOpacity
                            style={styles.btnCheckout}
                            onPress={() => handleOpenPaymentModal(bill)}
                          >
                            <Icon name="wallet-outline" size={15} color={colors.textOnPrimary} />
                            <Text style={styles.btnCheckoutText}>คิดเงิน</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ))
                  )}
                </ScrollView>
              )}

              {/* --------------------------------------------------------- */}
              {/* ส่วนที่ 3: ประวัติบิลที่ชำระแล้ว (พิมพ์ใบเสร็จซ้ำ / คืนเงิน) */}
              {/* --------------------------------------------------------- */}
              {cashierSubTab === 'history' && (
                <ScrollView contentContainerStyle={{ paddingBottom: 30 }}>
                  <View style={styles.sectionHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                      <Text style={[styles.sectionTitle, { flexShrink: 1 }]}>ประวัติบิลล่าสุด (พิมพ์ซ้ำ / คืนเงิน)</Text>
                      <TouchableOpacity
                        onPress={fetchPaidBills}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 999,
                          backgroundColor: colors.primarySoft,
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primaryDeep }}>
                          รีเฟรช
                        </Text>
                      </TouchableOpacity>
                    </View>
                    <Text style={styles.sectionSub}>แสดงบิลที่ปิดยอดแล้วล่าสุด 40 รายการ</Text>
                  </View>

                  {loadingPaidBills ? (
                    <View style={styles.emptyState}>
                      <ActivityIndicator size="large" color={colors.primary} />
                    </View>
                  ) : paidBills.length === 0 ? (
                    <View style={styles.emptyState}>
                      <View style={styles.emptyIconCircle}>
                        <Icon name="receipt-outline" size={32} color={colors.textFaint} />
                      </View>
                      <Text style={styles.emptyTitle}>ยังไม่มีประวัติบิลที่ชำระแล้ว</Text>
                    </View>
                  ) : (
                    paidBills.map((bill) => {
                      const isRefunded = bill.status === 'refunded';
                      const isTakeaway =
                        bill.order_type === 'takeaway' || (!bill.table_uuid && Number(bill.table_id) === 0);
                      const billLabel = isTakeaway
                        ? bill.queue_label || `กลับบ้าน #${bill.id}`
                        : getTableName(bill.table_uuid, bill.table_id);

                      return (
                        <View
                          key={`paid-bill-${bill.id}`}
                          style={[
                            styles.cashierCard,
                            isRefunded && { opacity: 0.72, borderColor: colors.dangerBorder },
                          ]}
                        >
                          <View style={styles.cashierCardHeader}>
                            <View style={{ flex: 1, paddingRight: 8 }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <Text style={styles.cashierTableTitle}>
                                  {billLabel} • บิล #{bill.id}
                                </Text>
                                <View
                                  style={{
                                    paddingHorizontal: 8,
                                    paddingVertical: 2,
                                    borderRadius: 999,
                                    backgroundColor: isRefunded ? colors.dangerSoft : colors.primarySoft,
                                  }}
                                >
                                  <Text
                                    style={{
                                      fontSize: 11,
                                      fontWeight: '700',
                                      color: isRefunded ? colors.danger : colors.primaryDark,
                                    }}
                                  >
                                    {isRefunded
                                      ? 'คืนเงินแล้ว'
                                      : bill.payment_method === 'cash'
                                      ? 'เงินสด'
                                      : bill.payment_method === 'mixed'
                                      ? 'ผสม (แยกบิล)'
                                      : 'พร้อมเพย์'}
                                  </Text>
                                </View>
                              </View>
                              <Text style={styles.cashierOrderSub}>
                                {new Date(bill.paid_at || bill.created_at).toLocaleString('th-TH')}
                                {isRefunded && bill.refund_reason ? ` • เหตุผล: ${bill.refund_reason}` : ''}
                              </Text>
                            </View>
                            <Text
                              style={[
                                styles.cashierTotalAmount,
                                isRefunded && { textDecorationLine: 'line-through', color: colors.danger },
                              ]}
                            >
                              ฿{formatBaht(bill.total_amount)}
                            </Text>
                          </View>

                          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                            <TouchableOpacity
                              onPress={() => handleReprintBill(bill)}
                              style={{
                                flex: 1,
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 6,
                                paddingVertical: 9,
                                borderRadius: radius.md,
                                backgroundColor: colors.primarySoft,
                                borderWidth: 1,
                                borderColor: colors.primaryBorder,
                              }}
                            >
                              <Icon name="print-outline" size={15} color={colors.primaryDark} />
                              <Text style={{ fontSize: 13, fontWeight: '700', color: colors.primaryDark }}>
                                พิมพ์สลิปซ้ำ
                              </Text>
                            </TouchableOpacity>

                            {!isRefunded && (
                              <TouchableOpacity
                                onPress={() => {
                                  setRefundTargetBill(bill);
                                  setRefundReasonInput('');
                                }}
                                style={{
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: 5,
                                  paddingHorizontal: 14,
                                  paddingVertical: 9,
                                  borderRadius: radius.md,
                                  backgroundColor: colors.dangerSoft,
                                  borderWidth: 1,
                                  borderColor: colors.dangerBorder,
                                }}
                              >
                                <Icon name="return-down-back-outline" size={15} color={colors.danger} />
                                <Text style={{ fontSize: 13, fontWeight: '700', color: colors.danger }}>
                                  คืนเงิน
                                </Text>
                              </TouchableOpacity>
                            )}
                          </View>
                        </View>
                      );
                    })
                  )}
                </ScrollView>
              )}
            </View>
          )}

          {/* ========================================================= */}
          {/* TAB 3: รับออเดอร์หน้าร้าน (Take Order) */}
          {/* ========================================================= */}
          {activeTab === 'take_order' && (
            <View style={{ flex: 1 }}>
              {/* แถบเลือกโต๊ะอาหาร หรือ สั่งกลับบ้าน (Take-Away) */}
              <View style={styles.tableSelectorBar}>
                <Text style={styles.tableSelectorLabel}>เลือกโต๊ะ / กลับบ้าน:</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  <TouchableOpacity
                    style={[
                      styles.tableChip,
                      selectedTableForOrder?.isTakeaway && styles.tableChipSelected,
                      !selectedTableForOrder?.isTakeaway && {
                        borderColor: colors.orangeStrong,
                        backgroundColor: colors.orangeSoft,
                      },
                    ]}
                    onPress={() =>
                      setSelectedTableForOrder({
                        id: 'TAKEAWAY',
                        table_number: 'สั่งกลับบ้าน (ออกเลขคิว)',
                        isTakeaway: true,
                      })
                    }
                  >
                    <Icon
                      name="bag-handle-outline"
                      size={13}
                      color={selectedTableForOrder?.isTakeaway ? colors.textOnPrimary : colors.orange}
                    />
                    <Text
                      style={[
                        styles.tableChipText,
                        { marginLeft: 4 },
                        selectedTableForOrder?.isTakeaway
                          ? styles.tableChipTextSelected
                          : { color: colors.orange },
                      ]}
                    >
                      สั่งกลับบ้าน
                    </Text>
                  </TouchableOpacity>

                  {tables.map((t) => {
                    const isSelected = selectedTableForOrder?.id === t.id;
                    const isOccupied = t.status === 'occupied';

                    return (
                      <TouchableOpacity
                        key={t.id}
                        style={[
                          styles.tableChip,
                          isSelected && styles.tableChipSelected,
                          isOccupied && !isSelected && styles.tableChipOccupied,
                        ]}
                        onPress={() => setSelectedTableForOrder(t)}
                      >
                        {isOccupied && (
                          <View
                            style={[
                              styles.tableOccupiedDot,
                              isSelected && { backgroundColor: colors.textOnPrimary },
                            ]}
                          />
                        )}
                        <Text
                          style={[
                            styles.tableChipText,
                            isSelected && styles.tableChipTextSelected,
                            isOccupied && !isSelected && styles.tableChipTextOccupied,
                          ]}
                        >
                          {t.table_number}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>

              {/* หมวดหมู่อาหาร & ช่องค้นหา */}
              <View style={styles.menuFilterBar}>
                <View style={styles.searchInputWrap}>
                  <Icon name="search-outline" size={16} color={colors.textFaint} />
                  <TextInput
                    style={styles.searchMenuInput}
                    placeholder="ค้นหาเมนูอาหาร..."
                    placeholderTextColor={colors.textFaint}
                    value={searchMenuQuery}
                    onChangeText={setSearchMenuQuery}
                  />
                  {searchMenuQuery !== '' && (
                    <TouchableOpacity onPress={() => setSearchMenuQuery('')}>
                      <Icon name="close-circle" size={16} color={colors.textFaint} />
                    </TouchableOpacity>
                  )}
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginTop: 8 }}>
                  {dynamicCategories.map((cat) => (
                    <TouchableOpacity
                      key={cat}
                      style={[styles.catChip, selectedCategory === cat && styles.catChipActive]}
                      onPress={() => setSelectedCategory(cat)}
                    >
                      <Text style={[styles.catChipText, selectedCategory === cat && styles.catChipTextActive]}>
                        {cat}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>

              {/* รายการเมนูให้กดสั่ง */}
              <ScrollView contentContainerStyle={{ padding: 12, paddingBottom: 100 }}>
                {filteredMenuItems.length === 0 ? (
                  <View style={{ alignItems: 'center', paddingVertical: 48 }}>
                    <View style={styles.emptyIconCircle}>
                      <Icon name="restaurant-outline" size={32} color={colors.textFaint} />
                    </View>
                    <Text style={styles.emptyText}>
                      {menus.length === 0
                        ? 'ร้านนี้ยังไม่มีรายการอาหาร กรุณาเพิ่มเมนูในหน้าจัดการเมนู'
                        : 'ไม่พบเมนูอาหารในหมวดนี้'}
                    </Text>
                  </View>
                ) : (
                  <View style={styles.menuGrid}>
                    {filteredMenuItems.map((item) => {
                      const ingStatus = getMenuIngredientStatus(item, disabledIngredients);
                      return (
                      <TouchableOpacity
                        key={item.id}
                        style={[
                          styles.menuCard,
                          { width: menuCardWidth },
                          ingStatus.blocked && { opacity: 0.65, borderColor: colors.dangerBorder },
                        ]}
                        activeOpacity={0.8}
                        disabled={ingStatus.blocked}
                        onPress={() => handleAddToCart(item)}
                      >
                        {item.image_url ? (
                          <Image source={{ uri: item.image_url }} style={styles.menuImage} />
                        ) : (
                          <View style={styles.menuImagePlaceholder}>
                            <Icon name="fast-food-outline" size={26} color={colors.textFaint} />
                          </View>
                        )}
                        <View style={styles.menuCardBody}>
                          <Text style={styles.menuName} numberOfLines={1}>
                            {item.name}
                          </Text>
                          <Text style={styles.menuPrice}>฿{item.price}</Text>
                          {ingStatus.blocked ? (
                            <View style={[styles.btnAddMenu, { backgroundColor: colors.dangerSoft }]}>
                              <Icon name="ban-outline" size={13} color={colors.danger} />
                              <Text style={[styles.btnAddMenuText, { color: colors.danger }]}>
                                วัตถุดิบหมด
                              </Text>
                            </View>
                          ) : (
                            <View style={styles.btnAddMenu}>
                              <Icon name="add" size={14} color={colors.primary} />
                              <Text style={styles.btnAddMenuText}>
                                {Array.isArray(item.option_groups) && item.option_groups.length > 0
                                  ? 'เลือกตัวเลือก'
                                  : 'เพิ่ม'}
                              </Text>
                            </View>
                          )}
                        </View>
                      </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </ScrollView>

              {/* แถบตะกร้าด้านล่าง (Bottom Cart Bar) */}
              {cart.length > 0 && (
                <View style={styles.cartBottomBar}>
                  <TouchableOpacity
                    style={{ flex: 1, paddingRight: 10 }}
                    activeOpacity={0.75}
                    onPress={() => setCartModalVisible(true)}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                      <Text style={[styles.cartBarTable, { flexShrink: 1 }]} numberOfLines={1}>
                        {selectedTableForOrder?.table_number || 'ยังไม่ได้เลือกโต๊ะ'}
                      </Text>
                      <View
                        style={{
                          backgroundColor: 'rgba(255,255,255,0.18)',
                          paddingHorizontal: 7,
                          paddingVertical: 2,
                          borderRadius: 999,
                        }}
                      >
                        <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: '700' }}>
                          ดู/แก้ไขตะกร้า
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.cartBarSummary}>
                      รวม {cart.reduce((s, i) => s + i.qty, 0)} รายการ • ฿{formatBaht(cartTotalAmount)}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.btnSubmitOrder}
                    disabled={submittingOrder}
                    onPress={handleSubmitStaffOrder}
                  >
                    {submittingOrder ? (
                      <ActivityIndicator color={colors.textOnPrimary} />
                    ) : (
                      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <Icon name="send-outline" size={15} color={colors.textOnPrimary} />
                        <Text style={styles.btnSubmitOrderText}>ส่งเข้าครัว</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}

          {/* ========================================================= */}
          {/* TAB 4: ผังโต๊ะอาหาร (Tables Overview) */}
          {/* ========================================================= */}
          {activeTab === 'tables' && (
            <ScrollView contentContainerStyle={{ padding: isCompactMobile ? 12 : 16, paddingBottom: 30 }}>
              <View style={styles.tableLegendRow}>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: colors.primary }]} />
                  <Text style={styles.legendText}>โต๊ะว่าง</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: colors.danger }]} />
                  <Text style={styles.legendText}>มีลูกค้า (กำลังเลือกเมนู / สั่งอาหารแล้ว)</Text>
                </View>
              </View>

              <View style={[styles.tableGrid, { gap: tableGridGap }]}>
                {tables.map((table) => {
                  const rawNum = table.table_number ? table.table_number.replace(/\D/g, '') : '';
                  const parsedNum = rawNum ? parseInt(rawNum, 10) : null;
                  const tableOrders = orders.filter((o) => Number(o.table_id) === parsedNum);
                  const hasOrders = tableOrders.length > 0;
                  const isOccupied = table.status === 'occupied' || hasOrders;
                  const tableTotal = tableOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);

                  return (
                    <TouchableOpacity
                      key={table.id}
                      style={[
                        styles.tableBlock,
                        { width: tableCardWidth, padding: isCompactMobile ? 10 : 14 },
                        isOccupied ? styles.tableBlockOccupied : styles.tableBlockAvailable,
                      ]}
                      onPress={() => {
                        setSelectedTableForOrder(table);
                        setActiveTab('take_order');
                      }}
                    >
                      <Text style={styles.tableBlockNumber}>{table.table_number}</Text>
                      <View style={styles.tableCapacityRow}>
                        <Icon name="people-outline" size={13} color={colors.textMuted} />
                        <Text style={styles.tableBlockCapacity}>{table.capacity || 4} ที่นั่ง</Text>
                      </View>
                      <View
                        style={[
                          styles.tableBlockBadge,
                          isOccupied ? styles.tableBadgeOccupied : styles.tableBadgeAvailable,
                        ]}
                      >
                        <View
                          style={[
                            styles.tableBadgeDot,
                            { backgroundColor: isOccupied ? colors.danger : colors.primary },
                          ]}
                        />
                        <Text
                          style={[
                            styles.tableBadgeText,
                            isOccupied ? styles.tableBadgeTextOccupied : styles.tableBadgeTextAvailable,
                          ]}
                        >
                          {isOccupied ? 'มีลูกค้า' : 'ว่าง'}
                        </Text>
                      </View>

                      {/* ข้อความย่อยแสดงสถานะ: กำลังเลือกเมนู vs สั่งอาหารแล้ว */}
                      {isOccupied && hasOrders && (
                        <View style={styles.tableSubStatusOrdered}>
                          <Icon name="restaurant-outline" size={11} color={colors.primaryDeep} />
                          <Text style={styles.tableSubStatusOrderedText}>
                            สั่งอาหารแล้ว ({tableOrders.length} รอบ • ฿{formatBaht(tableTotal)})
                          </Text>
                        </View>
                      )}

                      {isOccupied && !hasOrders && (
                        <View style={{ alignItems: 'center', width: '100%', marginTop: 6 }}>
                          <View style={styles.tableSubStatusBrowsing}>
                            <Icon name="phone-portrait-outline" size={11} color={colors.warning} />
                            <Text style={styles.tableSubStatusBrowsingText}>
                              กำลังเลือกเมนู {table.occupied_at ? `(${getTimeElapsed(table.occupied_at)})` : ''}
                            </Text>
                          </View>
                        </View>
                      )}

                      {/* ปุ่มเปิดโต๊ะ (ปลดล็อก QR โต๊ะเดิมให้ลูกค้าสั่งได้) สำหรับโต๊ะว่าง */}
                      {!isOccupied && (
                        <TouchableOpacity
                          disabled={openingTableId === table.id}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 4,
                            marginTop: 8,
                            paddingHorizontal: isNarrowPhone ? 8 : 12,
                            paddingVertical: 6,
                            borderRadius: 999,
                            backgroundColor: colors.primary,
                            maxWidth: '100%',
                            opacity: openingTableId === table.id ? 0.6 : 1,
                          }}
                          onPress={(e) => {
                            if (e && e.stopPropagation) e.stopPropagation();
                            handleOpenTable(table);
                          }}
                        >
                          {openingTableId === table.id ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <>
                              <Icon name="lock-open-outline" size={13} color="#FFFFFF" />
                              <Text
                                style={{ color: '#FFFFFF', fontSize: isNarrowPhone ? 11 : 12, fontWeight: '800' }}
                                numberOfLines={1}
                              >
                                {isNarrowPhone ? 'เปิดโต๊ะ (QR)' : 'เปิดโต๊ะ (ปลดล็อก QR)'}
                              </Text>
                            </>
                          )}
                        </TouchableOpacity>
                      )}

                      {/* ปุ่มเคลียร์โต๊ะว่าง แสดงในทุกโต๊ะที่มีลูกค้า */}
                      {isOccupied && (
                        <TouchableOpacity
                          style={styles.btnClearIdleTable}
                          onPress={(e) => {
                            if (e && e.stopPropagation) e.stopPropagation();
                            handleOpenClearTableModal(table, tableOrders, tableTotal);
                          }}
                        >
                          <Icon name="refresh-outline" size={12} color={colors.danger} />
                          <Text style={styles.btnClearIdleTableText}>เคลียร์โต๊ะว่าง</Text>
                        </TouchableOpacity>
                      )}

                      <Text style={styles.tableTapHint}>แตะเพื่อรับออเดอร์</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          )}
        </View>
      )}

      {/* ========================================================= */}
      {/* MODAL 1: ชำระเงินเต็มจำนวน (Full Checkout Modal) */}
      {/* ========================================================= */}
      <Modal visible={!!selectedOrderForPayment} transparent animationType="slide">
        <View style={[styles.modalOverlay, isCompactMobile && { padding: 12 }]}>
          <View style={[styles.modalCard, styles.checkoutModalCard]}>
            <Text style={styles.modalTitle}>รับชำระเงินเต็มจำนวน (เช็กบิล)</Text>
            <Text style={styles.modalSubtitle}>
              {getTableName(selectedOrderForPayment?.table_id)} • ออเดอร์ #
              {(selectedOrderForPayment?.orderIds || [selectedOrderForPayment?.id]).join(', #')}
            </Text>

            <ScrollView
              style={styles.checkoutModalScroll}
              contentContainerStyle={{ paddingBottom: 8 }}
              showsVerticalScrollIndicator={true}
              keyboardShouldPersistTaps="handled"
            >

            {selectedOrderForPayment?.unservedCount > 0 && (
              <View style={styles.unservedWarningBanner}>
                <Icon name="warning-outline" size={15} color={colors.warning} />
                <Text style={styles.unservedWarningText}>
                  แจ้งเตือน: โต๊ะนี้ยังมีออเดอร์ที่ยังเสิร์ฟไม่ครบ ({selectedOrderForPayment.unservedCount} รอบ)
                </Text>
              </View>
            )}

            {/* สรุปยอดรวมและภาษี/บริการ */}
            <View style={styles.modalAmountBox}>
              <View style={styles.amountBreakdownRow}>
                <Text style={styles.modalSubAmountLabel}>ยอดรวมอาหาร:</Text>
                <Text style={styles.modalSubAmountVal}>
                  ฿{formatBaht(currentCheckoutBreakdown.subtotal)}
                </Text>
              </View>
              {currentCheckoutBreakdown.serviceCharge > 0 && (
                <View style={styles.amountBreakdownRow}>
                  <Text style={styles.modalSubAmountLabel}>
                    Service Charge ({restaurantPaymentInfo?.service_charge_rate}%):
                  </Text>
                  <Text style={styles.modalSubAmountVal}>
                    +฿{formatBaht(currentCheckoutBreakdown.serviceCharge)}
                  </Text>
                </View>
              )}
              {currentCheckoutBreakdown.vat > 0 && (
                <View style={styles.amountBreakdownRow}>
                  <Text style={styles.modalSubAmountLabel}>
                    VAT ({restaurantPaymentInfo?.vat_rate}%):
                  </Text>
                  <Text style={styles.modalSubAmountVal}>
                    +฿{formatBaht(currentCheckoutBreakdown.vat)}
                  </Text>
                </View>
              )}
              <View style={styles.grandTotalDivider} />
              <View style={styles.amountBreakdownRow}>
                <Text style={styles.modalAmountLabel}>ยอดสุทธิที่ต้องชำระ:</Text>
                <Text style={styles.modalAmountVal}>
                  ฿{formatBaht(currentCheckoutBreakdown.grandTotal)}
                </Text>
              </View>
            </View>

            {/* ระบบสมาชิกกลาง (Global Member) สะสมประวัติยอดซื้อและจำนวนครั้ง */}
            <View style={styles.memberCheckoutBox}>
              <View style={styles.memberHeaderRow}>
                <Icon name="people-outline" size={15} color={colors.primary} />
                <Text style={styles.memberBoxTitle}>สมาชิก (Global Member - ไม่บังคับ)</Text>
              </View>

              {selectedMember ? (
                <View style={styles.memberLinkedCard}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.memberLinkedName}>
                      {selectedMember.name} ({formatPromptPayDisplay(selectedMember.phone)})
                    </Text>
                    <Text style={styles.memberLinkedMeta}>
                      มาใช้บริการแล้ว {selectedMember.visit_count || 0} ครั้ง • ยอดสะสมรวม ฿
                      {Number(selectedMember.total_spent || 0).toFixed(0)}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.memberUnlinkBtn}
                    onPress={() => {
                      setSelectedMember(null);
                      setMemberPhoneInput('');
                    }}
                  >
                    <Icon name="close-circle-outline" size={18} color={colors.danger} />
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  <View style={styles.memberSearchRow}>
                    <TextInput
                      style={styles.memberPhoneInput}
                      placeholder="เบอร์โทรสมาชิก 10 หลัก..."
                      placeholderTextColor={colors.textFaint}
                      keyboardType="numeric"
                      maxLength={10}
                      value={memberPhoneInput}
                      onChangeText={(txt) => {
                        setMemberPhoneInput(txt);
                        if (memberNotFound) setMemberNotFound(false);
                      }}
                    />
                    <TouchableOpacity
                      style={styles.memberLookupBtn}
                      disabled={searchingMember}
                      onPress={handleLookupMember}
                    >
                      {searchingMember ? (
                        <ActivityIndicator size="small" color={colors.textOnPrimary} />
                      ) : (
                        <Text style={styles.memberLookupBtnText}>ค้นหา</Text>
                      )}
                    </TouchableOpacity>
                  </View>

                  {memberNotFound && (
                    <View style={styles.memberQuickRegBox}>
                      <Text style={styles.memberQuickRegLabel}>
                        ยังไม่พบเบอร์นี้ในระบบ • สมัครสมาชิกใหม่ทันที:
                      </Text>
                      <View style={styles.memberSearchRow}>
                        <TextInput
                          style={styles.memberPhoneInput}
                          placeholder="ระบุชื่อลูกค้า (เช่น คุณสมชาย)"
                          placeholderTextColor={colors.textFaint}
                          value={newMemberNameInput}
                          onChangeText={setNewMemberNameInput}
                        />
                        <TouchableOpacity
                          style={[styles.memberLookupBtn, { backgroundColor: colors.primaryDeep }]}
                          disabled={searchingMember}
                          onPress={handleQuickRegisterMember}
                        >
                          <Text style={styles.memberLookupBtnText}>สมัครผูกบิล</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </>
              )}
            </View>

            {/* วิธีการชำระเงิน */}
            <View style={styles.payMethodToggle}>
              <TouchableOpacity
                style={[styles.payMethodBtn, paymentMethod === 'promptpay' && styles.payMethodBtnActive]}
                onPress={() => setPaymentMethod('promptpay')}
              >
                <Icon
                  name="qr-code-outline"
                  size={15}
                  color={paymentMethod === 'promptpay' ? colors.textOnPrimary : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.payMethodBtnText,
                    paymentMethod === 'promptpay' && { color: colors.textOnPrimary },
                  ]}
                >
                  สแกน QR พร้อมเพย์
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.payMethodBtn, paymentMethod === 'cash' && styles.payMethodBtnActive]}
                onPress={() => setPaymentMethod('cash')}
              >
                <Icon
                  name="cash-outline"
                  size={15}
                  color={paymentMethod === 'cash' ? colors.textOnPrimary : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.payMethodBtnText,
                    paymentMethod === 'cash' && { color: colors.textOnPrimary },
                  ]}
                >
                  เงินสด (Cash)
                </Text>
              </TouchableOpacity>
            </View>

            {paymentMethod === 'promptpay' ? (
              <View style={styles.promptpayBox}>
                {restaurantPaymentInfo?.promptpay_id ? (
                  <>
                    <View style={styles.qrCardContainer}>
                      <QRCode
                        value={
                          generatePromptPayPayload(
                            restaurantPaymentInfo.promptpay_id,
                            currentCheckoutBreakdown.grandTotal
                          ) || `PROMPTPAY|${restaurantId}|${currentCheckoutBreakdown.grandTotal}`
                        }
                        size={isCompactMobile || isShortScreen ? 136 : 160}
                      />
                    </View>
                    <Text style={styles.qrPromptHint}>
                      ให้ลูกค้าสแกนเพื่อจ่ายเงินผ่านแอปธนาคาร
                    </Text>
                    <View style={styles.promptpayDetailsCard}>
                      <View style={styles.promptpayDetailRow}>
                        <Text style={styles.promptpayDetailLabel}>พร้อมเพย์:</Text>
                        <Text style={styles.promptpayDetailVal}>
                          {formatPromptPayDisplay(restaurantPaymentInfo.promptpay_id)}
                        </Text>
                      </View>
                      {restaurantPaymentInfo.promptpay_name ? (
                        <View style={styles.promptpayDetailRow}>
                          <Text style={styles.promptpayDetailLabel}>ชื่อบัญชี:</Text>
                          <Text style={styles.promptpayDetailVal}>
                            {restaurantPaymentInfo.promptpay_name}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  </>
                ) : (
                  <View style={styles.noPromptPayWarningBox}>
                    <Icon name="alert-circle-outline" size={24} color={colors.warning} />
                    <Text style={styles.noPromptPayWarningTitle}>ยังไม่ได้ตั้งค่าพร้อมเพย์</Text>
                    <Text style={styles.noPromptPayWarningDesc}>
                      ร้านค้านี้ยังไม่ได้ระบุหมายเลขพร้อมเพย์ กรุณาแจ้งผู้จัดการร้านให้ตั้งค่าในเมนู "ตั้งค่าพร้อมเพย์ & ภาษี"
                    </Text>
                  </View>
                )}

                {restaurantPaymentInfo?.bank_account_no ? (
                  <View style={styles.bankTransferBox}>
                    <Text style={styles.bankTransferTitle}>หรือโอนผ่านบัญชีธนาคาร:</Text>
                    <Text style={styles.bankTransferText}>
                      {restaurantPaymentInfo.bank_name} {restaurantPaymentInfo.bank_account_no}
                    </Text>
                    {restaurantPaymentInfo.bank_account_name ? (
                      <Text style={styles.bankTransferNameText}>
                        ({restaurantPaymentInfo.bank_account_name})
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : (
              <View style={styles.cashBox}>
                <Text style={styles.inputLabel}>ระบุจำนวนเงินที่รับมา (บาท):</Text>
                <TextInput
                  style={styles.cashInput}
                  placeholder="เช่น 500, 1000"
                  placeholderTextColor={colors.textFaint}
                  keyboardType="numeric"
                  value={cashReceived}
                  onChangeText={setCashReceived}
                />
                {parseFloat(cashReceived) >= currentCheckoutBreakdown.grandTotal ? (
                  <View style={styles.changeBox}>
                    <Text style={styles.changeLabel}>เงินทอน:</Text>
                    <Text style={styles.changeAmount}>
                      ฿{formatBaht(parseFloat(cashReceived) - currentCheckoutBreakdown.grandTotal)}
                    </Text>
                  </View>
                ) : (
                  parseFloat(cashReceived) > 0 && (
                    <Text style={styles.cashShortageWarning}>
                      ยังขาดอีก ฿{formatBaht(currentCheckoutBreakdown.grandTotal - parseFloat(cashReceived))}
                    </Text>
                  )
                )}
              </View>
            )}
            </ScrollView>

            <View style={[styles.modalActionRow, styles.checkoutModalFooter]}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setSelectedOrderForPayment(null)}
              >
                <Text style={styles.modalCancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalConfirmBtn}
                disabled={processingPayment}
                onPress={handleConfirmPayment}
              >
                {processingPayment ? (
                  <ActivityIndicator color={colors.textOnPrimary} />
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Icon name="checkmark-circle-outline" size={16} color={colors.textOnPrimary} />
                    <Text style={styles.modalConfirmBtnText}>ยืนยันปิดบิล</Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ========================================================= */}
      {/* MODAL 2: ย้ายโต๊ะ / รวมโต๊ะ (Move Table Modal) */}
      {/* ========================================================= */}
      <Modal visible={moveTableModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderCenterRow}>
              <Icon name="swap-horizontal-outline" size={20} color={colors.primary} />
              <Text style={[styles.modalTitle, { marginLeft: 6 }]}>ย้ายโต๊ะอาหาร</Text>
            </View>
            <Text style={styles.modalSubtitle}>
              ย้ายออเดอร์จาก: <Text style={{ fontWeight: '700' }}>{sourceTable?.table_number}</Text>
            </Text>

            <Text style={styles.inputLabel}>เลือกโต๊ะปลายทางที่ต้องการย้ายไป:</Text>
            <ScrollView style={{ maxHeight: 200, marginVertical: 10 }}>
              {tables
                .filter((t) => t.id !== sourceTable?.id)
                .map((tbl) => {
                  const isTarget = targetTableId === tbl.id;
                  return (
                    <TouchableOpacity
                      key={tbl.id}
                      style={[styles.moveTargetRow, isTarget && styles.moveTargetRowSelected]}
                      onPress={() => setTargetTableId(tbl.id)}
                    >
                      <Text style={[styles.moveTargetText, isTarget && styles.moveTargetTextSelected]}>
                        {tbl.table_number} ({tbl.status === 'occupied' ? 'รวมโต๊ะ' : 'โต๊ะว่าง'})
                      </Text>
                      {isTarget && <Icon name="checkmark" size={18} color={colors.primary} />}
                    </TouchableOpacity>
                  );
                })}
            </ScrollView>

            <View style={styles.modalActionRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setMoveTableModalVisible(false)}
              >
                <Text style={styles.modalCancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalConfirmBtn}
                disabled={movingTable}
                onPress={handleExecuteMoveTable}
              >
                {movingTable ? (
                  <ActivityIndicator color={colors.textOnPrimary} />
                ) : (
                  <Text style={styles.modalConfirmBtnText}>ยืนยันย้ายโต๊ะ</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ========================================================= */}
      {/* MODAL 4: ยืนยันการเคลียร์โต๊ะว่าง (Confirm Clear Table Modal) */}
      {/* ========================================================= */}
      <Modal visible={!!tableToClear} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.clearWarnIconWrap}>
              <Icon name="warning-outline" size={32} color={colors.danger} />
            </View>
            <Text style={styles.modalTitle}>
              ยืนยันการเคลียร์ {tableToClear?.table?.table_number} ?
            </Text>
            <Text style={styles.modalSubtitle}>
              ต้องการปรับสถานะกลับเป็น "โต๊ะว่าง" และตัดลิงก์ QR ของลูกค้าใช่หรือไม่?
            </Text>

            {tableToClear?.tableOrders?.length > 0 ? (
              <View
                style={{
                  backgroundColor: colors.dangerSoft,
                  borderWidth: 1,
                  borderColor: colors.dangerBorder,
                  borderRadius: radius.sm,
                  padding: 12,
                  marginVertical: 8,
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '700', color: colors.dangerDark, textAlign: 'center' }}>
                  โต๊ะนี้มีออเดอร์ค้างอยู่ {tableToClear.tableOrders.length} รอบ (รวม ฿
                  {formatBaht(tableToClear.tableTotal)})
                </Text>
                <Text style={{ fontSize: 12, color: colors.dangerDark, textAlign: 'center', marginTop: 4 }}>
                  หากยืนยันเคลียร์โต๊ะ ระบบจะยกเลิกออเดอร์ที่ค้างอยู่ของโต๊ะนี้ทั้งหมด และดีดลิงก์ลูกค้าออกทันที
                </Text>
              </View>
            ) : (
              <View
                style={{
                  backgroundColor: colors.warningSoft,
                  borderWidth: 1,
                  borderColor: colors.warningBorder,
                  borderRadius: radius.sm,
                  padding: 12,
                  marginVertical: 8,
                }}
              >
                <Text style={{ fontSize: 12, color: colors.warning, textAlign: 'center' }}>
                  โต๊ะนี้ถูกสแกน QR ค้างไว้แต่ยังไม่มีการสั่งอาหาร ระบบจะคืนสถานะเป็น "ว่าง" และดีดลิงก์ออกทันที
                </Text>
              </View>
            )}

            <View style={styles.modalActionRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                disabled={clearingTable}
                onPress={() => setTableToClear(null)}
              >
                <Text style={styles.modalCancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalConfirmBtn, { backgroundColor: colors.danger }]}
                disabled={clearingTable}
                onPress={handleConfirmClearTable}
              >
                {clearingTable ? (
                  <ActivityIndicator color={colors.textOnPrimary} />
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Icon name="refresh-outline" size={16} color={colors.textOnPrimary} />
                    <Text style={styles.modalConfirmBtnText}>ยืนยันเคลียร์โต๊ะ</Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ========================================================= */}
      {/* MODAL 5: พรีวิวใบเสร็จรับเงิน (Receipt Slip Preview Modal) */}
      {/* ========================================================= */}
      <Modal visible={receiptModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, styles.receiptSlipCard]}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 10 }}>
              {/* Receipt Header */}
              <View style={styles.receiptHeader}>
                <View style={styles.receiptStoreBadge}>
                  <Icon name="receipt-outline" size={24} color={colors.primary} />
                </View>
                <Text style={styles.receiptStoreName}>
                  {lastCompletedReceipt?.storeName || restaurantName}
                </Text>
                <Text style={styles.receiptSubtitle}>ใบเสร็จรับเงิน / Receipt</Text>
              </View>

              <View style={styles.receiptDottedDivider} />

              {/* Meta Info */}
              <View style={styles.receiptMetaRow}>
                <Text style={styles.receiptMetaLabel}>โต๊ะ:</Text>
                <Text style={styles.receiptMetaVal}>{lastCompletedReceipt?.tableNumber || '-'}</Text>
              </View>
              <View style={styles.receiptMetaRow}>
                <Text style={styles.receiptMetaLabel}>ออเดอร์:</Text>
                <Text style={styles.receiptMetaVal}>
                  #{lastCompletedReceipt?.orderIds?.join(', #') || '-'}
                </Text>
              </View>
              <View style={styles.receiptMetaRow}>
                <Text style={styles.receiptMetaLabel}>วันที่-เวลา:</Text>
                <Text style={styles.receiptMetaVal}>{lastCompletedReceipt?.date || '-'}</Text>
              </View>
              {lastCompletedReceipt?.memberPhone ? (
                <>
                  <View style={styles.receiptMetaRow}>
                    <Text style={styles.receiptMetaLabel}>สมาชิก:</Text>
                    <Text style={[styles.receiptMetaVal, { color: colors.primary }]}>
                      {lastCompletedReceipt.memberName} ({formatPromptPayDisplay(lastCompletedReceipt.memberPhone)})
                    </Text>
                  </View>
                  {lastCompletedReceipt?.memberVisits != null ? (
                    <View style={styles.receiptMetaRow}>
                      <Text style={styles.receiptMetaLabel}>ประวัติใช้บริการรวม:</Text>
                      <Text style={styles.receiptMetaVal}>
                        ครั้งที่ {lastCompletedReceipt.memberVisits} • สะสม ฿
                        {formatBaht(lastCompletedReceipt.memberTotalSpent)}
                      </Text>
                    </View>
                  ) : null}
                </>
              ) : null}

              <View style={styles.receiptDottedDivider} />

              {/* Itemized List */}
              <Text style={styles.receiptSectionHeader}>รายการอาหาร</Text>
              {lastCompletedReceipt?.items?.map((item, idx) => (
                <View key={idx} style={styles.receiptItemRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.receiptItemName}>{item.item_name || 'รายการอาหาร'}</Text>
                    {item.notes ? (
                      <Text style={styles.receiptItemNotes}>({item.notes})</Text>
                    ) : null}
                  </View>
                  <Text style={styles.receiptItemQty}>x{item.quantity}</Text>
                  <Text style={styles.receiptItemPrice}>
                    ฿{formatBaht(item.quantity * item.price_per_item)}
                  </Text>
                </View>
              ))}

              <View style={styles.receiptDottedDivider} />

              {/* Financial Summary */}
              <View style={styles.receiptSummaryRow}>
                <Text style={styles.receiptSummaryLabel}>ยอดรวม (Subtotal):</Text>
                <Text style={styles.receiptSummaryVal}>
                  ฿{formatBaht(lastCompletedReceipt?.subtotal)}
                </Text>
              </View>

              {Number(lastCompletedReceipt?.serviceCharge || 0) > 0 && (
                <View style={styles.receiptSummaryRow}>
                  <Text style={styles.receiptSummaryLabel}>
                    ค่าบริการ Service Charge ({lastCompletedReceipt?.serviceChargeRate}%):
                  </Text>
                  <Text style={styles.receiptSummaryVal}>
                    ฿{formatBaht(lastCompletedReceipt.serviceCharge)}
                  </Text>
                </View>
              )}

              {Number(lastCompletedReceipt?.vat || 0) > 0 && (
                <View style={styles.receiptSummaryRow}>
                  <Text style={styles.receiptSummaryLabel}>
                    ภาษีมูลค่าเพิ่ม VAT ({lastCompletedReceipt?.vatRate}%):
                  </Text>
                  <Text style={styles.receiptSummaryVal}>
                    ฿{formatBaht(lastCompletedReceipt.vat)}
                  </Text>
                </View>
              )}

              <View style={[styles.receiptSummaryRow, styles.receiptGrandTotalRow]}>
                <Text style={styles.receiptGrandTotalLabel}>ยอดสุทธิ (Total):</Text>
                <Text style={styles.receiptGrandTotalVal}>
                  ฿{formatBaht(lastCompletedReceipt?.grandTotal)}
                </Text>
              </View>

              <View style={styles.receiptDottedDivider} />

              {/* Payment Details */}
              <View style={styles.receiptMetaRow}>
                <Text style={styles.receiptMetaLabel}>วิธีชำระเงิน:</Text>
                <Text style={styles.receiptMetaVal}>
                  {lastCompletedReceipt?.paymentMethod === 'promptpay'
                    ? 'สแกน QR พร้อมเพย์'
                    : 'เงินสด (Cash)'}
                </Text>
              </View>

              {lastCompletedReceipt?.paymentMethod === 'cash' && (
                <>
                  <View style={styles.receiptMetaRow}>
                    <Text style={styles.receiptMetaLabel}>รับเงินสดมา:</Text>
                    <Text style={styles.receiptMetaVal}>
                      ฿{formatBaht(lastCompletedReceipt?.paymentAmount)}
                    </Text>
                  </View>
                  <View style={styles.receiptMetaRow}>
                    <Text style={styles.receiptMetaLabel}>เงินทอน:</Text>
                    <Text style={[styles.receiptMetaVal, { color: colors.success, fontWeight: '700' }]}>
                      ฿{formatBaht(lastCompletedReceipt?.changeAmount)}
                    </Text>
                  </View>
                </>
              )}

              <View style={styles.receiptDottedDivider} />

              <Text style={styles.receiptFooterText}>ขอบคุณที่ใช้บริการ</Text>
            </ScrollView>

            <View style={[styles.receiptActionRow, isCompactMobile && styles.receiptActionRowCompact]}>
              <View style={isCompactMobile ? styles.receiptActionTopRow : styles.receiptActionInlineGroup}>
                <TouchableOpacity
                  style={styles.receiptPrintBtn}
                  activeOpacity={0.7}
                  disabled={btPrinting}
                  onPress={() => handlePrintThermalReceipt(lastCompletedReceipt)}
                >
                  {btPrinting ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <>
                      <Icon name={Platform.OS === 'web' ? 'print-outline' : 'bluetooth-outline'} size={17} color={colors.primary} />
                      <Text style={styles.receiptPrintBtnText} numberOfLines={1}>
                        {Platform.OS === 'web' ? 'พิมพ์สลิป' : 'พิมพ์ BT'}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>

                {Platform.OS === 'web' && (
                  <TouchableOpacity
                    style={styles.receiptPrintBtn}
                    activeOpacity={0.7}
                    onPress={() => handleSaveReceiptImage(lastCompletedReceipt)}
                  >
                    <Icon name="image-outline" size={17} color={colors.primaryDark} />
                    <Text style={styles.receiptPrintBtnText} numberOfLines={1}>บันทึกรูป</Text>
                  </TouchableOpacity>
                )}

                {Platform.OS !== 'web' && (
                  <TouchableOpacity
                    style={[styles.receiptPrintBtn, { flex: 0, paddingHorizontal: 12 }]}
                    activeOpacity={0.7}
                    onPress={handleOpenBluetoothModal}
                  >
                    <Icon name="settings-outline" size={18} color={colors.textSecondary} />
                  </TouchableOpacity>
                )}
              </View>

              <TouchableOpacity
                style={[styles.receiptDoneBtn, isCompactMobile && { flex: 0, width: '100%' }]}
                activeOpacity={0.7}
                onPress={() => {
                  setReceiptModalVisible(false);
                  setLastCompletedReceipt(null);
                }}
              >
                <Icon name="checkmark-outline" size={18} color={colors.textOnPrimary} />
                <Text style={styles.receiptDoneBtnText}>เสร็จสิ้น</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal ตรวจสอบและแก้ไขตะกร้ารับออเดอร์ (Take Order Cart) */}
      <Modal
        visible={cartModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCartModalVisible(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.5)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 16,
          }}
        >
          <View
            style={{
              width: '100%',
              maxWidth: 480,
              maxHeight: '85%',
              backgroundColor: colors.surface,
              borderRadius: radius.lg,
              overflow: 'hidden',
              ...shadow.raised,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: 16,
                paddingVertical: 14,
                borderBottomWidth: 1,
                borderBottomColor: colors.border,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>
                  รายการในตะกร้า ({cart.reduce((s, i) => s + i.qty, 0)} รายการ)
                </Text>
                <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2 }}>
                  โต๊ะ: {selectedTableForOrder?.table_number || 'ยังไม่ได้เลือกโต๊ะ'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setCartModalVisible(false)}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  backgroundColor: colors.surfaceMuted,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon name="close" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 380 }} contentContainerStyle={{ padding: 16, gap: 12 }}>
              {cart.length === 0 ? (
                <Text style={{ textAlign: 'center', color: colors.textMuted, paddingVertical: 24 }}>
                  ไม่มีรายการในตะกร้า
                </Text>
              ) : (
                cart.map((item) => {
                  const itemKey = item.cartKey || item.id;
                  return (
                    <View
                      key={itemKey}
                      style={{
                        backgroundColor: colors.bg,
                        borderRadius: radius.md,
                        borderWidth: 1,
                        borderColor: colors.border,
                        padding: 12,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 14, fontWeight: '700', color: colors.text }}>
                            {item.displayName || item.name}
                          </Text>
                          <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '700', marginTop: 2 }}>
                            ฿{formatBaht(item.price)} × {item.qty} = ฿
                            {formatBaht((Number(item.price) || 0) * item.qty)}
                          </Text>
                        </View>

                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <TouchableOpacity
                            onPress={() => handleUpdateCartQty(itemKey, -1)}
                            style={{
                              width: 30,
                              height: 30,
                              borderRadius: 8,
                              backgroundColor: colors.surface,
                              borderWidth: 1,
                              borderColor: colors.borderStrong,
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <Icon
                              name={item.qty <= 1 ? 'trash-outline' : 'remove'}
                              size={15}
                              color={item.qty <= 1 ? colors.danger : colors.text}
                            />
                          </TouchableOpacity>
                          <Text style={{ minWidth: 22, textAlign: 'center', fontWeight: '800', fontSize: 14, color: colors.text }}>
                            {item.qty}
                          </Text>
                          <TouchableOpacity
                            onPress={() => handleUpdateCartQty(itemKey, 1)}
                            style={{
                              width: 30,
                              height: 30,
                              borderRadius: 8,
                              backgroundColor: colors.primarySoft,
                              borderWidth: 1,
                              borderColor: colors.primary,
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <Icon name="add" size={16} color={colors.primary} />
                          </TouchableOpacity>
                        </View>
                      </View>

                      <View style={{ marginTop: 8 }}>
                        <Text style={{ fontSize: 11, fontWeight: '600', color: colors.textMuted, marginBottom: 4 }}>
                          หมายเหตุให้ครัว (ไม่บังคับ)
                        </Text>
                        <TextInput
                          value={item.note || ''}
                          onChangeText={(txt) => handleUpdateCartNote(itemKey, txt)}
                          placeholder="เช่น ไม่ใส่ผัก, เผ็ดน้อย, แยกน้ำ"
                          placeholderTextColor={colors.textFaint}
                          style={{
                            backgroundColor: colors.surface,
                            borderWidth: 1,
                            borderColor: colors.border,
                            borderRadius: radius.sm,
                            paddingHorizontal: 10,
                            paddingVertical: 7,
                            fontSize: 13,
                            color: colors.text,
                            ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
                          }}
                        />
                      </View>
                    </View>
                  );
                })
              )}
            </ScrollView>

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                padding: 14,
                borderTopWidth: 1,
                borderBottomColor: colors.border,
                borderTopColor: colors.border,
                backgroundColor: colors.surface,
              }}
            >
              <TouchableOpacity
                onPress={handleClearCart}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 11,
                  borderRadius: radius.md,
                  backgroundColor: colors.dangerSoft,
                  borderWidth: 1,
                  borderColor: colors.dangerBorder,
                }}
              >
                <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>ล้างตะกร้า</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={submittingOrder || cart.length === 0}
                onPress={handleSubmitStaffOrder}
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  paddingVertical: 12,
                  borderRadius: radius.md,
                  backgroundColor: colors.primary,
                  opacity: submittingOrder || cart.length === 0 ? 0.5 : 1,
                }}
              >
                {submittingOrder ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Icon name="send-outline" size={16} color="#FFFFFF" />
                    <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14 }}>
                      ส่งเข้าครัว (฿{formatBaht(cartTotalAmount)})
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal ยกเลิกรายการอาหารรายจาน (Void Item) */}
      <Modal
        visible={!!voidItemTarget}
        transparent
        animationType="fade"
        onRequestClose={() => !voidingItem && setVoidItemTarget(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.5)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 16,
          }}
        >
          <View
            style={{
              width: '100%',
              maxWidth: 420,
              backgroundColor: colors.surface,
              borderRadius: radius.lg,
              padding: 18,
              ...shadow.raised,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Icon name="alert-circle-outline" size={22} color={colors.danger} />
              <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>
                ยืนยันยกเลิกรายการอาหาร
              </Text>
            </View>
            <Text style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 12 }}>
              รายการ: <Text style={{ fontWeight: '800', color: colors.text }}>{voidItemTarget?.item_name}</Text> (x
              {voidItemTarget?.quantity || 1})
            </Text>

            <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textMuted, marginBottom: 6 }}>
              เลือกเหตุผลด่วน:
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
              {['ลูกค้าขอยกเลิก', 'วัตถุดิบหมด', 'คีย์รายการผิด', 'ทำผิดสูตร'].map((preset) => (
                <TouchableOpacity
                  key={preset}
                  onPress={() => setVoidReasonInput(preset)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 999,
                    backgroundColor:
                      voidReasonInput === preset ? colors.dangerSoft : colors.surfaceMuted,
                    borderWidth: 1,
                    borderColor:
                      voidReasonInput === preset ? colors.danger : colors.border,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '600',
                      color: voidReasonInput === preset ? colors.danger : colors.textSecondary,
                    }}
                  >
                    {preset}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textMuted, marginBottom: 4 }}>
              เหตุผลการยกเลิก (บันทึกประวัติ):
            </Text>
            <TextInput
              value={voidReasonInput}
              onChangeText={setVoidReasonInput}
              placeholder="ระบุเหตุผล (เช่น ลูกค้าขอยกเลิก)"
              placeholderTextColor={colors.textFaint}
              editable={!voidingItem}
              style={{
                backgroundColor: colors.bg,
                borderWidth: 1,
                borderColor: colors.borderStrong,
                borderRadius: radius.md,
                paddingHorizontal: 12,
                paddingVertical: 9,
                fontSize: 14,
                color: colors.text,
                marginBottom: 16,
                ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
              }}
            />

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                disabled={voidingItem}
                onPress={() => setVoidItemTarget(null)}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  borderRadius: radius.md,
                  backgroundColor: colors.surfaceMuted,
                  alignItems: 'center',
                }}
              >
                <Text style={{ fontWeight: '700', color: colors.textSecondary }}>ปิด</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={voidingItem}
                onPress={handleConfirmVoidItem}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  borderRadius: radius.md,
                  backgroundColor: colors.danger,
                  alignItems: 'center',
                  opacity: voidingItem ? 0.6 : 1,
                }}
              >
                {voidingItem ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={{ fontWeight: '800', color: '#FFFFFF' }}>ยืนยันยกเลิกจานนี้</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal จัดการวัตถุดิบหมด & เมนูหมดชั่วคราว (86) สำหรับพนักงานครัวและแคชเชียร์ */}
      <Modal
        visible={menu86ModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setMenu86ModalVisible(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.5)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 14,
          }}
        >
          <View
            style={{
              width: '100%',
              maxWidth: 500,
              height: '85%',
              maxHeight: 680,
              backgroundColor: colors.surface,
              borderRadius: radius.lg,
              overflow: 'hidden',
              ...shadow.raised,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: 16,
                paddingVertical: 14,
                borderBottomWidth: 1,
                borderBottomColor: colors.border,
              }}
            >
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>
                  จัดการวัตถุดิบหมด &amp; เมนูหมดชั่วคราว
                </Text>
                <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2 }}>
                  ปิดวัตถุดิบครั้งเดียวมีผลทุกเมนู หรือเลือกปิดเฉพาะรายเมนูได้ทันที
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setMenu86ModalVisible(false)}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  backgroundColor: colors.surfaceMuted,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon name="close" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {/* 2 แท็บชัดเจน: ปิดตามวัตถุดิบที่ใช้ร่วมกัน vs ปิดรายเมนู */}
            <View
              style={{
                flexDirection: 'row',
                padding: 6,
                marginHorizontal: 14,
                marginTop: 12,
                backgroundColor: colors.surfaceMuted,
                borderRadius: radius.md,
                gap: 6,
              }}
            >
              <TouchableOpacity
                onPress={() => setMenu86Tab('ingredients')}
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 5,
                  paddingVertical: 9,
                  borderRadius: radius.sm,
                  backgroundColor: menu86Tab === 'ingredients' ? colors.primary : 'transparent',
                }}
              >
                <Icon
                  name="layers-outline"
                  size={15}
                  color={menu86Tab === 'ingredients' ? '#FFFFFF' : colors.textSecondary}
                />
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '800',
                    color: menu86Tab === 'ingredients' ? '#FFFFFF' : colors.textSecondary,
                  }}
                >
                  วัตถุดิบหมด{disabledIngredients.length > 0 ? ` (${disabledIngredients.length})` : ''}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setMenu86Tab('menus')}
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 5,
                  paddingVertical: 9,
                  borderRadius: radius.sm,
                  backgroundColor: menu86Tab === 'menus' ? colors.primary : 'transparent',
                }}
              >
                <Icon
                  name="restaurant-outline"
                  size={15}
                  color={menu86Tab === 'menus' ? '#FFFFFF' : colors.textSecondary}
                />
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '800',
                    color: menu86Tab === 'menus' ? '#FFFFFF' : colors.textSecondary,
                  }}
                >
                  รายเมนู ({allMenus.filter((m) => m.is_available === false).length} หมด)
                </Text>
              </TouchableOpacity>
            </View>

            {menu86Tab === 'ingredients' ? (
              <View style={{ flex: 1, paddingHorizontal: 14, paddingTop: 10 }}>
                <SharedIngredientToggleList
                  storeOptionGroups={storeOptionGroups}
                  allMenus={allMenus}
                  disabledIngredients={disabledIngredients}
                  togglingName={togglingIngredientName}
                  onToggleIngredient={handleToggleIngredient86}
                />
              </View>
            ) : (
              <View style={{ flex: 1 }}>
                <View style={{ paddingHorizontal: 14, paddingTop: 10 }}>
                  <TextInput
                    value={menu86Search}
                    onChangeText={setMenu86Search}
                    placeholder="ค้นหาชื่อเมนูอาหาร..."
                    placeholderTextColor={colors.textFaint}
                    style={{
                      backgroundColor: colors.bg,
                      borderWidth: 1,
                      borderColor: colors.border,
                      borderRadius: radius.md,
                      paddingHorizontal: 12,
                      paddingVertical: 9,
                      fontSize: 14,
                      color: colors.text,
                      ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
                    }}
                  />
                </View>

                <ScrollView contentContainerStyle={{ padding: 14, gap: 8 }}>
                  {allMenus
                    .filter((m) =>
                      !menu86Search.trim()
                        ? true
                        : String(m.name || '')
                            .toLowerCase()
                            .includes(menu86Search.trim().toLowerCase())
                    )
                    .map((m) => {
                      const isAvail = m.is_available !== false;
                      const busy = togglingMenuId === m.id;
                      const ingStatus = getMenuIngredientStatus(m, disabledIngredients);
                      return (
                        <View
                          key={m.id}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            padding: 12,
                            borderRadius: radius.md,
                            backgroundColor: isAvail ? colors.bg : colors.dangerSoft,
                            borderWidth: 1,
                            borderColor: isAvail ? colors.border : colors.dangerBorder,
                          }}
                        >
                          <View style={{ flex: 1 }}>
                            <Text
                              style={{
                                fontSize: 14,
                                fontWeight: '700',
                                color: isAvail ? colors.text : colors.dangerDark,
                              }}
                            >
                              {m.name}
                            </Text>
                            <Text style={{ fontSize: 12, color: colors.textMuted }}>
                              {m.category || 'ทั่วไป'} • ฿{Number(m.price || 0).toFixed(0)}
                            </Text>
                            {ingStatus.disabledNames.length > 0 && (
                              <Text style={{ fontSize: 11, fontWeight: '700', color: colors.danger, marginTop: 2 }}>
                                วัตถุดิบหมด: {ingStatus.disabledNames.join(', ')}
                              </Text>
                            )}
                          </View>
                          <TouchableOpacity
                            disabled={busy}
                            onPress={() => handleToggleMenu86(m)}
                            style={{
                              paddingHorizontal: 12,
                              paddingVertical: 7,
                              borderRadius: 999,
                              backgroundColor: isAvail ? colors.primary : colors.danger,
                              opacity: busy ? 0.6 : 1,
                            }}
                          >
                            {busy ? (
                              <ActivityIndicator size="small" color="#FFFFFF" />
                            ) : (
                              <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }}>
                                {isAvail ? 'มีจำหน่าย' : 'หมดชั่วคราว'}
                              </Text>
                            )}
                          </TouchableOpacity>
                        </View>
                      );
                    })}
                </ScrollView>
              </View>
            )}
          </View>
        </View>
      </Modal>

      {/* Modal ตั้งค่าเลือกเครื่องพิมพ์ใบเสร็จ Bluetooth (Android / iOS) */}
      <Modal
        visible={btModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setBtModalVisible(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.5)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 16,
          }}
        >
          <View
            style={{
              width: '100%',
              maxWidth: 440,
              maxHeight: '80%',
              backgroundColor: colors.surface,
              borderRadius: radius.lg,
              padding: 18,
              ...shadow.raised,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="bluetooth-outline" size={20} color={colors.primary} />
                <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>
                  เครื่องพิมพ์ใบเสร็จ Bluetooth
                </Text>
              </View>
              <TouchableOpacity onPress={() => setBtModalVisible(false)}>
                <Icon name="close" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {savedBtPrinter ? (
              <View
                style={{
                  backgroundColor: colors.primarySoft,
                  borderWidth: 1,
                  borderColor: colors.primaryBorder,
                  borderRadius: radius.md,
                  padding: 10,
                  marginBottom: 12,
                }}
              >
                <Text style={{ fontSize: 12, color: colors.primaryDark, fontWeight: '700' }}>
                  เครื่องพิมพ์ที่เลือกไว้: {savedBtPrinter.name} ({savedBtPrinter.address})
                </Text>
              </View>
            ) : null}

            {btScanning ? (
              <View style={{ alignItems: 'center', paddingVertical: 24 }}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={{ marginTop: 8, color: colors.textMuted, fontSize: 13 }}>
                  กำลังค้นหาเครื่องพิมพ์ Bluetooth ที่จับคู่ไว้...
                </Text>
              </View>
            ) : btDevices.length > 0 ? (
              <ScrollView style={{ maxHeight: 240 }} contentContainerStyle={{ gap: 8 }}>
                {btDevices.map((dev) => (
                  <TouchableOpacity
                    key={dev.address}
                    onPress={() => handleSelectBluetoothPrinter(dev)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: 12,
                      borderRadius: radius.md,
                      borderWidth: 1,
                      borderColor:
                        savedBtPrinter?.address === dev.address ? colors.primary : colors.border,
                      backgroundColor:
                        savedBtPrinter?.address === dev.address ? colors.primarySoft : colors.bg,
                    }}
                  >
                    <View>
                      <Text style={{ fontSize: 14, fontWeight: '700', color: colors.text }}>
                        {dev.name}
                      </Text>
                      <Text style={{ fontSize: 12, color: colors.textMuted }}>{dev.address}</Text>
                    </View>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primary }}>
                      เลือกใช้งาน
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : (
              <View
                style={{
                  backgroundColor: colors.bg,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: radius.md,
                  padding: 14,
                }}
              >
                <Text style={{ fontSize: 13, color: colors.textSecondary, lineHeight: 20 }}>
                  {btStatusMsg || 'ไม่พบเครื่องพิมพ์ Bluetooth'}
                </Text>
              </View>
            )}

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                onPress={handleOpenBluetoothModal}
                disabled={btScanning}
                style={{
                  flex: 1,
                  paddingVertical: 10,
                  borderRadius: radius.md,
                  backgroundColor: colors.primarySoft,
                  borderWidth: 1,
                  borderColor: colors.primary,
                  alignItems: 'center',
                }}
              >
                <Text style={{ fontWeight: '700', color: colors.primaryDeep }}>ค้นหาใหม่</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setBtModalVisible(false)}
                style={{
                  flex: 1,
                  paddingVertical: 10,
                  borderRadius: radius.md,
                  backgroundColor: colors.surfaceMuted,
                  alignItems: 'center',
                }}
              >
                <Text style={{ fontWeight: '700', color: colors.textSecondary }}>ปิด</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal ยืนยันคืนเงินบิลที่ชำระแล้ว (Refund) */}
      <Modal
        visible={!!refundTargetBill}
        transparent
        animationType="fade"
        onRequestClose={() => !refundingBill && setRefundTargetBill(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.5)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 16,
          }}
        >
          <View
            style={{
              width: '100%',
              maxWidth: 420,
              backgroundColor: colors.surface,
              borderRadius: radius.lg,
              padding: 18,
              ...shadow.raised,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Icon name="return-down-back-outline" size={22} color={colors.danger} />
              <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>
                ยืนยันคืนเงินบิล #{refundTargetBill?.id}
              </Text>
            </View>
            <Text style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 12 }}>
              ยอดเงินที่คืน:{' '}
              <Text style={{ fontWeight: '800', color: colors.danger }}>
                ฿{formatBaht(refundTargetBill?.total_amount)}
              </Text>
            </Text>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
              {['คิดเงินผิดวิธี', 'ลูกค้าขอยกเลิกบิล', 'โอนเงินไม่เข้า', 'รายการอาหารผิดพลาด'].map(
                (preset) => (
                  <TouchableOpacity
                    key={preset}
                    onPress={() => setRefundReasonInput(preset)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 999,
                      backgroundColor:
                        refundReasonInput === preset ? colors.dangerSoft : colors.surfaceMuted,
                      borderWidth: 1,
                      borderColor: refundReasonInput === preset ? colors.danger : colors.border,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '600',
                        color: refundReasonInput === preset ? colors.danger : colors.textSecondary,
                      }}
                    >
                      {preset}
                    </Text>
                  </TouchableOpacity>
                )
              )}
            </View>

            <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textMuted, marginBottom: 4 }}>
              เหตุผลการคืนเงิน (บันทึกประวัติ):
            </Text>
            <TextInput
              value={refundReasonInput}
              onChangeText={setRefundReasonInput}
              placeholder="ระบุเหตุผลการคืนเงิน"
              placeholderTextColor={colors.textFaint}
              editable={!refundingBill}
              style={{
                backgroundColor: colors.bg,
                borderWidth: 1,
                borderColor: colors.borderStrong,
                borderRadius: radius.md,
                paddingHorizontal: 12,
                paddingVertical: 9,
                fontSize: 14,
                color: colors.text,
                marginBottom: 16,
                ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
              }}
            />

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                disabled={refundingBill}
                onPress={() => setRefundTargetBill(null)}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  borderRadius: radius.md,
                  backgroundColor: colors.surfaceMuted,
                  alignItems: 'center',
                }}
              >
                <Text style={{ fontWeight: '700', color: colors.textSecondary }}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={refundingBill}
                onPress={handleConfirmRefund}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  borderRadius: radius.md,
                  backgroundColor: colors.danger,
                  alignItems: 'center',
                  opacity: refundingBill ? 0.6 : 1,
                }}
              >
                {refundingBill ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={{ fontWeight: '800', color: '#FFFFFF' }}>ยืนยันคืนเงิน</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <MenuOptionPickerModal
        visible={!!optionPickerMenu}
        menuItem={optionPickerMenu}
        disabledIngredients={disabledIngredients}
        onClose={() => setOptionPickerMenu(null)}
        onConfirm={handleConfirmOptionPicker}
      />

      <SupportChatModal
        visible={supportChatVisible}
        onClose={() => setSupportChatVisible(false)}
        senderRole="staff"
        restaurantId={restaurantId}
        staffToken={store?.staffToken || null}
        staffAccountId={store?.staffAccountId || null}
        storeName={restaurantName}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerMobile: {
    flexDirection: 'column',
    alignItems: 'stretch',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minWidth: 0,
  },
  headerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerActionsRowMobile: {
    width: '100%',
    justifyContent: 'space-between',
    gap: 6,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: 10,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm,
    flexShrink: 0,
  },
  backBtnText: { color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '700', marginLeft: 2 },
  storeInfoBox: { flex: 1, minWidth: 0, alignItems: 'center' },
  storeInfoBoxMobile: { alignItems: 'flex-end' },
  storeTitle: { fontSize: 15, fontWeight: '700', color: colors.text, maxWidth: 200 },
  roleBadge: { flexDirection: 'row', alignItems: 'center', marginTop: 2, maxWidth: '100%' },
  greenPulseDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.primary, marginRight: 4, flexShrink: 0 },
  roleBadgeText: { fontSize: 10.5, color: colors.primary, fontWeight: '600', flexShrink: 1 },
  soundBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.sm },
  soundBtnMobile: { flex: 1, paddingHorizontal: 6, paddingVertical: 7, minWidth: 0 },
  soundBtnOn: { backgroundColor: colors.primarySoft },
  soundBtnOff: { backgroundColor: colors.dangerSoft },
  soundBtnText: { fontSize: 11, fontWeight: '700', color: colors.primaryDeep, marginLeft: 4, flexShrink: 1 },
  newOrderBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: colors.primaryDeep,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.primary,
  },
  newOrderBannerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 8,
  },
  newOrderBannerIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  newOrderBannerTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  newOrderBannerSub: {
    color: '#D1FAE5',
    fontSize: 11,
    marginTop: 1,
  },
  newOrderBannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  newOrderBannerViewBtn: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.sm,
  },
  newOrderBannerViewText: {
    color: colors.primaryDeep,
    fontSize: 12,
    fontWeight: '800',
  },
  newOrderBannerCloseBtn: {
    padding: 4,
  },

  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tabItem: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 4,
    position: 'relative',
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabIconBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  badgeCountInline: {
    backgroundColor: colors.danger,
    borderRadius: 10,
    paddingHorizontal: 5,
    paddingVertical: 1,
    minWidth: 18,
    alignItems: 'center',
  },
  tabItemActive: { borderBottomColor: colors.primary },
  tabLabel: { fontSize: fontSize.sm, color: colors.textMuted, fontWeight: '600', marginTop: 3 },
  tabLabelActive: { color: colors.primary, fontWeight: '700' },
  badgeCount: {
    position: 'absolute',
    top: 4,
    right: 14,
    backgroundColor: colors.danger,
    borderRadius: 10,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  badgeCountText: { color: colors.textOnPrimary, fontSize: 10, fontWeight: '700' },

  centerContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.xl },
  loadingText: { marginTop: 12, color: colors.textMuted, fontSize: fontSize.sm + 1 },

  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterChipText: { fontSize: fontSize.sm, color: colors.textSecondary, fontWeight: '600', marginLeft: 4 },
  filterChipTextActive: { color: colors.textOnPrimary, fontWeight: '700' },

  kitchenCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: 14,
    marginBottom: 12,
    borderLeftWidth: 5,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.card,
  },
  cardPending: { borderLeftColor: '#F59E0B' },
  cardCooking: { borderLeftColor: '#3B82F6' },
  cardServed: { borderLeftColor: '#10B981' },
  kitchenCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  tableName: { fontSize: 15, fontWeight: '700', color: colors.text },
  addOnBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  addOnBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.danger,
    marginLeft: 3,
  },
  cashierRoundTag: {
    backgroundColor: colors.infoSoft,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  cashierRoundTagText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.info,
  },
  orderTime: { fontSize: 11, color: colors.textFaint, marginTop: 2 },
  statusTag: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  statusPendingTag: { backgroundColor: colors.warningSoft },
  statusCookingTag: { backgroundColor: colors.infoSoft },
  statusServedTag: { backgroundColor: colors.successSoft },
  statusTagText: { fontSize: 11, fontWeight: '700' },
  statusPendingText: { color: colors.warning },
  statusCookingText: { color: colors.info },
  statusServedText: { color: colors.success },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 10 },
  itemsList: { gap: 6 },
  orderItemRow: { flexDirection: 'row', alignItems: 'center' },
  orderItemName: { fontSize: fontSize.md, color: colors.text, flex: 2, fontWeight: '500' },
  orderItemQty: { fontSize: fontSize.md, fontWeight: '700', color: colors.primary, width: 36, textAlign: 'center' },
  orderItemNote: { fontSize: 11, color: colors.danger, fontStyle: 'italic', flex: 1 },
  actionBtnRow: { marginTop: 12 },
  btnStartCook: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.info,
    paddingVertical: 10,
    borderRadius: radius.sm,
  },
  btnFinishCook: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 10,
    borderRadius: radius.sm,
  },
  btnActionText: { color: colors.textOnPrimary, fontSize: fontSize.sm + 1, fontWeight: '700', marginLeft: 6 },

  sectionHeader: { marginBottom: 12 },
  sectionTitle: { fontSize: fontSize.lg, fontWeight: '700', color: colors.text },
  sectionSub: { fontSize: fontSize.sm, color: colors.textMuted, marginTop: 2 },
  cashierSubTabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: 4,
    marginBottom: 14,
    gap: 6,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cashierSubTabBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cashierSubTabBtnCompact: {
    flexDirection: 'column',
    paddingVertical: 8,
    paddingHorizontal: 4,
    gap: 3,
  },
  cashierSubTabBtnActiveServe: {
    backgroundColor: colors.orangeStrong,
  },
  cashierSubTabBtnActiveBilling: {
    backgroundColor: colors.primary,
  },
  cashierSubTabText: {
    fontSize: fontSize.sm + 1,
    fontWeight: '700',
    color: colors.textSecondary,
    marginLeft: 6,
  },
  cashierSubTabTextCompact: {
    fontSize: 11.5,
    marginLeft: 0,
  },
  cashierSubTabTextActive: {
    color: colors.textOnPrimary,
  },
  cashierCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.lg,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.card,
  },
  cashierCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cashierTableTitle: { fontSize: fontSize.lg, fontWeight: '700', color: colors.text },
  cashierOrderSub: { fontSize: 11, color: colors.textFaint, marginTop: 2 },
  cashierTotalAmount: { fontSize: 18, fontWeight: '700', color: colors.primary },
  cashierRoundBox: {
    backgroundColor: colors.bg,
    borderRadius: radius.sm,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cashierRoundBoxReady: {
    backgroundColor: '#FFF7ED',
    borderColor: '#FDBA74',
  },
  cashierRoundHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
    flexWrap: 'wrap',
    gap: 6,
  },
  cashierRoundTitle: {
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.text,
  },
  btnConfirmServeRound: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
    backgroundColor: colors.orangeStrong,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
  },
  btnConfirmServeRoundText: {
    color: colors.textOnPrimary,
    fontSize: fontSize.sm + 1,
    fontWeight: '700',
    marginLeft: 6,
  },
  unservedWarningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    marginBottom: 8,
  },
  unservedWarningText: {
    color: colors.warning,
    fontSize: fontSize.sm,
    fontWeight: '700',
    textAlign: 'center',
    marginLeft: 6,
  },
  allServedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    marginBottom: 8,
  },
  allServedBannerText: {
    color: colors.primaryDeep,
    fontSize: fontSize.sm,
    fontWeight: '700',
    textAlign: 'center',
    marginLeft: 6,
  },
  cashierItemRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  cashierItemName: { fontSize: fontSize.sm + 1, color: colors.textSecondary, flex: 2 },
  cashierItemQty: { fontSize: fontSize.sm + 1, color: colors.textMuted, width: 36, textAlign: 'center' },
  cashierItemPrice: { fontSize: fontSize.sm + 1, fontWeight: '600', color: colors.text },
  cashierActionRow: { flexDirection: 'row', gap: 6, marginTop: 4 },
  btnMoveTableQuick: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    paddingVertical: 10,
    borderRadius: radius.sm,
  },
  btnMoveTableQuickText: { color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '700', marginLeft: 4 },
  btnSplitBillQuick: {
    flex: 1.2,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.warningSoft,
    paddingVertical: 10,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.warningBorder,
  },
  btnSplitBillQuickText: { color: colors.warning, fontSize: fontSize.sm, fontWeight: '700', marginLeft: 4 },
  btnCheckout: {
    flex: 1.5,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 10,
    borderRadius: radius.sm,
  },
  btnCheckoutText: { color: colors.textOnPrimary, fontSize: fontSize.sm, fontWeight: '700', marginLeft: 4 },

  tableSelectorBar: {
    padding: 10,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tableSelectorLabel: { fontSize: 11, color: colors.textMuted, fontWeight: '700', marginBottom: 6 },
  tableChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tableChipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  tableChipOccupied: { borderColor: colors.dangerBorder, backgroundColor: colors.dangerSoft },
  tableOccupiedDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.danger, marginRight: 5 },
  tableChipText: { fontSize: fontSize.sm, color: colors.textSecondary, fontWeight: '600' },
  tableChipTextSelected: { color: colors.textOnPrimary, fontWeight: '700' },
  tableChipTextOccupied: { color: colors.danger },
  menuFilterBar: { padding: 10, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  searchInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    height: 38,
    backgroundColor: colors.bg,
  },
  searchMenuInput: {
    flex: 1,
    minWidth: 0,
    fontSize: fontSize.sm + 1,
    color: colors.text,
    marginLeft: 6,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  catChip: { paddingVertical: 4, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: colors.surfaceMuted },
  catChipActive: { backgroundColor: colors.primary },
  catChipText: { fontSize: 11, color: colors.textSecondary, fontWeight: '600' },
  catChipTextActive: { color: colors.textOnPrimary, fontWeight: '700' },
  menuGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  menuCard: {
    width: '48%',
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    ...shadow.card,
  },
  menuImage: { width: '100%', height: 90 },
  menuImagePlaceholder: { width: '100%', height: 90, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  menuCardBody: { padding: 8 },
  menuName: { fontSize: fontSize.sm + 1, fontWeight: '700', color: colors.text },
  menuPrice: { fontSize: fontSize.sm, color: colors.primary, fontWeight: '700', marginTop: 2 },
  btnAddMenu: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 6,
    backgroundColor: colors.primarySoft,
    paddingVertical: 5,
    borderRadius: 6,
  },
  btnAddMenuText: { color: colors.primary, fontSize: 11, fontWeight: '700', marginLeft: 3 },
  cartBottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.dark,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cartBarTable: { color: colors.primaryBorder, fontSize: fontSize.sm, fontWeight: '700' },
  cartBarSummary: { color: colors.textOnPrimary, fontSize: fontSize.sm + 1 },
  btnSubmitOrder: { backgroundColor: colors.primary, paddingVertical: 10, paddingHorizontal: 18, borderRadius: radius.sm },
  btnSubmitOrderText: { color: colors.textOnPrimary, fontSize: fontSize.sm + 1, fontWeight: '700', marginLeft: 6 },

  tableLegendRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center' },
  legendDot: { width: 10, height: 10, borderRadius: 5, marginRight: 6 },
  legendText: { fontSize: fontSize.sm, color: colors.textSecondary },
  tableGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tableBlock: {
    width: '48%',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: 14,
    alignItems: 'center',
    borderWidth: 1.5,
    ...shadow.card,
  },
  tableBlockAvailable: { borderColor: colors.primaryBorder },
  tableBlockOccupied: { borderColor: colors.dangerBorder, backgroundColor: '#FFFBFB' },
  tableBlockNumber: { fontSize: 18, fontWeight: '700', color: colors.text },
  tableCapacityRow: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  tableBlockCapacity: { fontSize: 11, color: colors.textMuted, marginLeft: 4 },
  tableBlockBadge: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, marginTop: 8 },
  tableBadgeAvailable: { backgroundColor: colors.primarySoft },
  tableBadgeOccupied: { backgroundColor: colors.dangerSoft },
  tableBadgeDot: { width: 6, height: 6, borderRadius: 3, marginRight: 4 },
  tableBadgeText: { fontSize: 10, fontWeight: '700' },
  tableBadgeTextAvailable: { color: colors.primaryDark },
  tableBadgeTextOccupied: { color: colors.dangerDark },
  tableSubStatusOrdered: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.sm,
  },
  tableSubStatusOrderedText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.primaryDeep,
    textAlign: 'center',
    marginLeft: 4,
  },
  tableSubStatusBrowsing: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.sm,
  },
  tableSubStatusBrowsingText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.warning,
    textAlign: 'center',
    marginLeft: 4,
  },
  btnClearIdleTable: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.sm,
  },
  btnClearIdleTableText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.danger,
    marginLeft: 4,
  },
  tableTapHint: { fontSize: 10, color: colors.textFaint, marginTop: 8 },

  emptyState: { padding: 40, alignItems: 'center', justifyContent: 'center' },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: colors.textSecondary, marginTop: 4 },
  emptySubtitle: { fontSize: fontSize.sm, color: colors.textFaint, textAlign: 'center', marginTop: 4 },
  emptyText: { textAlign: 'center', color: colors.textFaint, paddingVertical: 12 },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(17,24,39,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
  },
  modalCard: { width: '100%', maxWidth: 400, maxHeight: '92%', backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg },
  checkoutModalCard: {
    maxHeight: '92%',
    paddingBottom: 14,
  },
  checkoutModalScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  checkoutModalFooter: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  modalHeaderCenterRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  clearWarnIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 8,
  },
  modalTitle: { fontSize: 18, fontWeight: '700', color: colors.text, textAlign: 'center' },
  modalSubtitle: { fontSize: fontSize.sm + 1, color: colors.textMuted, textAlign: 'center', marginTop: 2, marginBottom: 12 },
  modalAmountBox: {
    backgroundColor: colors.primarySoft,
    borderRadius: radius.sm,
    padding: 12,
    alignItems: 'center',
    marginBottom: 14,
  },
  modalAmountLabel: { fontSize: fontSize.sm, color: colors.primaryDark },
  modalAmountVal: { fontSize: 24, fontWeight: '700', color: colors.primary, marginTop: 2 },
  payMethodToggle: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  payMethodBtn: {
    flex: 1,
    minWidth: 130,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  payMethodBtnActive: { backgroundColor: colors.primary },
  payMethodBtnText: { fontSize: fontSize.sm, fontWeight: '700', color: colors.textSecondary, marginLeft: 5 },
  promptpayBox: { alignItems: 'center', padding: 12, backgroundColor: colors.bg, borderRadius: radius.md },
  qrPromptHint: { fontSize: 11, color: colors.textMuted, marginTop: 8 },
  cashBox: { padding: 4 },
  inputLabel: { fontSize: fontSize.sm, color: colors.textSecondary, fontWeight: '700', marginBottom: 4 },
  cashInput: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    padding: 10,
    fontSize: fontSize.lg,
    color: colors.text,
    backgroundColor: colors.surface,
    marginBottom: 8,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  changeBox: { flexDirection: 'row', justifyContent: 'space-between', padding: 8, backgroundColor: colors.warningSoft, borderRadius: 6 },
  changeLabel: { fontSize: fontSize.sm + 1, fontWeight: '700', color: colors.warning },
  changeAmount: { fontSize: fontSize.lg, fontWeight: '700', color: colors.warning },
  modalActionRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
  modalCancelBtn: { flex: 1, backgroundColor: colors.surfaceMuted, paddingVertical: 12, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  modalCancelBtnText: { color: colors.textSecondary, fontSize: fontSize.sm + 1, fontWeight: '700' },
  modalConfirmBtn: { flex: 2, backgroundColor: colors.primary, paddingVertical: 12, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  modalConfirmBtnText: { color: colors.textOnPrimary, fontSize: fontSize.sm + 1, fontWeight: '700', marginLeft: 5 },
  moveTargetRow: {
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  moveTargetRowSelected: { backgroundColor: colors.primarySoft },
  moveTargetText: { fontSize: fontSize.md, color: colors.text },
  moveTargetTextSelected: { fontWeight: '700', color: colors.primary },

  // Split Box
  splitBox: { backgroundColor: colors.bg, borderRadius: radius.md, padding: 12, marginVertical: 8, borderWidth: 1, borderColor: colors.border },
  splitBoxLabel: { fontSize: fontSize.sm, color: colors.textSecondary, fontWeight: '600', marginBottom: 6 },
  personCounterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16, marginBottom: 10 },
  personCountBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  personCountText: { fontSize: 18, fontWeight: '700', color: colors.primary },
  splitPerPersonBox: { backgroundColor: colors.primarySoft, padding: 10, borderRadius: radius.sm, alignItems: 'center', marginBottom: 8 },
  splitPerPersonLabel: { fontSize: 11, color: colors.primaryDeep },
  splitPerPersonAmount: { fontSize: 20, fontWeight: '700', color: colors.primary, marginTop: 2 },
  splitProgressBox: { marginVertical: 6 },
  splitProgressText: { fontSize: 11, color: colors.textMuted, marginBottom: 4 },
  splitProgressBarBg: { height: 6, backgroundColor: colors.border, borderRadius: 3, overflow: 'hidden' },
  splitProgressBarFill: { height: '100%', backgroundColor: colors.primary, borderRadius: 3 },
  splitQrBox: { alignItems: 'center', padding: 10, backgroundColor: colors.surface, borderRadius: radius.sm, marginTop: 8 },
  splitPromptPayMeta: { fontSize: 11, color: colors.textSecondary, marginTop: 4, fontWeight: '500' },

  // Breakdown & Checkout Styles
  amountBreakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 2,
  },
  modalSubAmountLabel: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
  },
  modalSubAmountVal: {
    fontSize: fontSize.xs,
    fontWeight: '600',
    color: colors.text,
  },
  grandTotalDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 6,
  },
  qrCardContainer: {
    padding: 12,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    ...shadow.sm,
  },
  promptpayDetailsCard: {
    marginTop: 10,
    padding: 8,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm,
    width: '100%',
  },
  promptpayDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  promptpayDetailLabel: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
  },
  promptpayDetailVal: {
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.text,
  },
  noPromptPayWarningBox: {
    alignItems: 'center',
    padding: 14,
    backgroundColor: colors.warningSoft,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.warningBorder,
  },
  noPromptPayWarningTitle: {
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.warning,
    marginTop: 4,
  },
  noPromptPayWarningDesc: {
    fontSize: fontSize.xs,
    color: colors.warning,
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 16,
  },
  bankTransferBox: {
    marginTop: 10,
    padding: 8,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    width: '100%',
    alignItems: 'center',
  },
  bankTransferTitle: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
    marginBottom: 2,
  },
  bankTransferText: {
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.text,
  },
  bankTransferNameText: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
    marginTop: 1,
  },
  cashShortageWarning: {
    fontSize: fontSize.xs,
    color: colors.danger,
    marginTop: 4,
    fontWeight: '600',
  },

  // Receipt Slip Styles
  receiptSlipCard: {
    maxWidth: 420,
    width: '92%',
    maxHeight: '90%',
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
  },
  receiptHeader: {
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  receiptStoreBadge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  receiptStoreName: {
    fontSize: fontSize.md,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
  },
  receiptSubtitle: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
    marginTop: 2,
  },
  receiptDottedDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    borderStyle: 'dashed',
    marginVertical: spacing.sm,
  },
  receiptMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  receiptMetaLabel: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
  },
  receiptMetaVal: {
    fontSize: fontSize.xs,
    fontWeight: '600',
    color: colors.text,
  },
  receiptSectionHeader: {
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 6,
    textTransform: 'uppercase',
  },
  receiptItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
  },
  receiptItemName: {
    fontSize: fontSize.xs,
    color: colors.text,
    fontWeight: '600',
  },
  receiptItemNotes: {
    fontSize: 10,
    color: colors.textSecondary,
    fontStyle: 'italic',
  },
  receiptItemQty: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
    marginHorizontal: 12,
  },
  receiptItemPrice: {
    fontSize: fontSize.xs,
    fontWeight: '600',
    color: colors.text,
  },
  receiptSummaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 3,
  },
  receiptSummaryLabel: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
  },
  receiptSummaryVal: {
    fontSize: fontSize.xs,
    fontWeight: '600',
    color: colors.text,
  },
  receiptGrandTotalRow: {
    marginTop: 4,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  receiptGrandTotalLabel: {
    fontSize: fontSize.sm,
    fontWeight: '800',
    color: colors.text,
  },
  receiptGrandTotalVal: {
    fontSize: fontSize.md,
    fontWeight: '800',
    color: colors.primary,
  },
  receiptFooterText: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 4,
  },
  receiptActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  receiptActionRowCompact: {
    flexDirection: 'column',
    gap: 8,
  },
  receiptActionTopRow: {
    flexDirection: 'row',
    gap: 8,
    width: '100%',
  },
  receiptActionInlineGroup: {
    flex: 2,
    flexDirection: 'row',
    gap: 10,
  },
  receiptPrintBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  receiptPrintBtnText: {
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.primary,
    marginLeft: 6,
  },
  receiptDoneBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
  },
  receiptDoneBtnText: {
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.textOnPrimary,
    marginLeft: 6,
  },

  // Global Member Checkout Styles
  memberCheckoutBox: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 10,
    marginBottom: 10,
  },
  memberHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  memberBoxTitle: {
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.text,
    marginLeft: 5,
  },
  memberSearchRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  memberPhoneInput: {
    flex: 1,
    minWidth: 0,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: fontSize.xs,
    color: colors.text,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  memberLookupBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberLookupBtnText: {
    color: colors.textOnPrimary,
    fontSize: fontSize.xs,
    fontWeight: '700',
  },
  memberLinkedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.sm,
    padding: 8,
  },
  memberLinkedName: {
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.primaryDeep,
  },
  memberLinkedMeta: {
    fontSize: 11,
    color: colors.primary,
    marginTop: 2,
  },
  memberUnlinkBtn: {
    padding: 4,
  },
  memberQuickRegBox: {
    marginTop: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  memberQuickRegLabel: {
    fontSize: 11,
    color: colors.warning,
    fontWeight: '600',
    marginBottom: 4,
  },
});
