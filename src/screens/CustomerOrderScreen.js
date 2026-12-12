// src/screens/CustomerOrderScreen.js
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
  Image,
  Modal,
} from 'react-native';
import { supabase } from '../lib/supabase';
import Icon from '../theme/Icon';
import { colors, spacing, radius, fontSize, shadow } from '../theme';
import { showAppAlert } from '../components/AppDialogHost';
import MenuOptionPickerModal from '../components/MenuOptionPickerModal';
import { calculateBillBreakdown, formatBaht, formatPromptPayDisplay } from '../utils/promptpay';
import { downloadReceiptPngWeb } from '../utils/receiptImage';

export default function CustomerOrderScreen({ token, onBackToHome }) {
  const [loading, setLoading] = useState(true);
  const [tableInfo, setTableInfo] = useState(null);
  const [restaurantName, setRestaurantName] = useState('ร้านอาหาร');
  const [taxConfig, setTaxConfig] = useState({ vatRate: 0, serviceChargeRate: 0 });
  const [menuItems, setMenuItems] = useState([]);

  // มุมมองแท็บของลูกค้า: 'menu' (สั่งอาหาร) | 'my_order' (รายการที่สั่งไปแล้ว / ติดตามสถานะ)
  const [activeTab, setActiveTab] = useState('menu');

  // ตะกร้าสินค้า
  const [cart, setCart] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState('ทั้งหมด');
  const [searchQuery, setSearchQuery] = useState('');

  // โมดอลหมายเหตุพิเศษของอาหาร (เช่น เผ็ดน้อย, ไม่ใส่ผัก)
  const [noteModalItem, setNoteModalItem] = useState(null);
  const [tempNoteText, setTempNoteText] = useState('');
  const [optionPickerMenu, setOptionPickerMenu] = useState(null);

  // โมดอลยืนยันสรุปตะกร้าก่อนส่งเข้าครัว
  const [reviewCartModalVisible, setReviewCartModalVisible] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // รายการออเดอร์ทุกรอบที่สั่งไปแล้วของโต๊ะนี้ (Active Orders เรียงตามรอบที่สั่ง)
  const [activeOrders, setActiveOrders] = useState([]);

  // สถานะเมื่อบิลของเซสชันนี้ชำระเงินแล้ว (ดีดลิงก์ออกเพื่อป้องกันการสั่งซ้ำและเปิดโต๊ะให้ลูกค้าคนถัดไป)
  const [sessionBillClosed, setSessionBillClosed] = useState(false);
  const [closedOrderDetails, setClosedOrderDetails] = useState(null);
  const [thankYouCountdown, setThankYouCountdown] = useState(5);
  const [countdownPaused, setCountdownPaused] = useState(false);
  const [tableNotOpened, setTableNotOpened] = useState(false);

  // ระบบสมาชิกตั้งแต่ตอนสแกน QR โต๊ะ (ผูก 1 เบอร์ต่อโต๊ะ/รอบบิล)
  const [attachedMemberPhone, setAttachedMemberPhone] = useState('');
  const [memberPromptVisible, setMemberPromptVisible] = useState(false);
  const [memberPromptDismissed, setMemberPromptDismissed] = useState(false);
  const [memberPhoneDraft, setMemberPhoneDraft] = useState('');
  const [attachingMember, setAttachingMember] = useState(false);

  const trackedOrderIdsRef = useRef([]);
  const sessionBillClosedRef = useRef(false);
  const hasClaimedTableRef = useRef(false);
  const sessionScannedAtRef = useRef(Date.now());
  const isMountedRef = useRef(true);
  const isSubmittingOrderRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // ระยะเวลาหมดอายุอัตโนมัติกรณีสแกน QR แล้วไม่สั่งอาหารภายใน 15 นาที
  const IDLE_TABLE_TIMEOUT_MS = 15 * 60 * 1000;

  // ยอดรวมสุทธิจากออเดอร์ทุกรอบของโต๊ะนี้
  const activeGrandTotal = useMemo(() => {
    return activeOrders.reduce((sum, ord) => sum + Number(ord.total_amount || 0), 0);
  }, [activeOrders]);

  const activeBillBreakdown = useMemo(() => {
    return calculateBillBreakdown(
      activeGrandTotal,
      taxConfig.vatRate,
      taxConfig.serviceChargeRate
    );
  }, [activeGrandTotal, taxConfig.vatRate, taxConfig.serviceChargeRate]);

  // แสดงหน้าต่างใส่เบอร์สมาชิกครั้งแรกเมื่อโต๊ะเปิดและยังไม่มีเพื่อนในโต๊ะผูกเบอร์ไว้
  useEffect(() => {
    if (
      !loading &&
      tableInfo &&
      !tableNotOpened &&
      !sessionBillClosed &&
      !attachedMemberPhone &&
      !memberPromptDismissed
    ) {
      setMemberPromptVisible(true);
    }
  }, [loading, tableInfo, tableNotOpened, sessionBillClosed, attachedMemberPhone, memberPromptDismissed]);

  // นับถอยหลัง 5 วินาทีบนหน้าขอบคุณหลังชำระเงินเสร็จ (หยุดได้ถ้าลูกค้าอยากดู/เซฟใบเสร็จต่อ)
  useEffect(() => {
    const isPaidOrCancelled =
      sessionBillClosed &&
      closedOrderDetails?.status !== 'timeout_idle' &&
      closedOrderDetails?.status !== 'cleared_idle';
    if (!isPaidOrCancelled || countdownPaused) return;

    const interval = setInterval(() => {
      setThankYouCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          if (onBackToHome) {
            setTimeout(() => onBackToHome(), 100);
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [sessionBillClosed, closedOrderDetails?.status, countdownPaused, onBackToHome]);

  const buildClosedOrderPayload = (closedRows = []) => {
    const primary =
      closedRows.find((r) => Number(r.total_amount || 0) > 0) || closedRows[0] || {};
    const combinedTotal = closedRows.reduce((sum, r) => sum + Number(r.total_amount || 0), 0);
    const combinedSubtotal = closedRows.reduce((sum, r) => sum + Number(r.subtotal || 0), 0);
    const combinedSC = closedRows.reduce((sum, r) => sum + Number(r.service_charge_amount || 0), 0);
    const combinedVat = closedRows.reduce((sum, r) => sum + Number(r.vat_amount || 0), 0);
    const allItems = closedRows
      .flatMap((r) => (Array.isArray(r.order_items) ? r.order_items : []))
      .filter((it) => it.status !== 'cancelled');
    const finalStatus = closedRows.some((r) => r.status === 'paid') ? 'paid' : 'cancelled';
    return {
      id: closedRows.map((r) => r.id).join(', #'),
      orderIds: closedRows.map((r) => r.id),
      subtotal: combinedSubtotal > 0 ? combinedSubtotal : combinedTotal,
      serviceCharge: combinedSC,
      vat: combinedVat,
      total_amount: combinedTotal,
      grandTotal: combinedTotal,
      payment_method: primary.payment_method || 'promptpay',
      paymentMethod: primary.payment_method || 'promptpay',
      paymentAmount: Number(primary.payment_amount ?? combinedTotal) || 0,
      changeAmount: Number(primary.change_amount || 0),
      paidAt: primary.paid_at
        ? new Date(primary.paid_at).toLocaleString('th-TH')
        : new Date().toLocaleString('th-TH'),
      memberName: primary.customer_name || null,
      memberPhone: primary.customer_phone || attachedMemberPhone || null,
      items: allItems,
      status: finalStatus,
    };
  };

  const handleAttachTableMember = async () => {
    if (attachingMember || !tableInfo) return;
    const cleanPhone = (memberPhoneDraft || '').replace(/[^0-9]/g, '');
    if (cleanPhone.length !== 10 || !cleanPhone.startsWith('0')) {
      showNotice('เบอร์โทรศัพท์ไม่ถูกต้อง', 'กรุณากรอกเบอร์โทรศัพท์มือถือ 10 หลัก (ขึ้นต้นด้วย 0)');
      return;
    }
    try {
      setAttachingMember(true);
      const { data: res, error } = await supabase.rpc('customer_attach_table_member', {
        p_restaurant_id: tableInfo.restaurant_id,
        p_table_uuid: tableInfo.id,
        p_phone: cleanPhone,
      });
      if (error) throw error;
      if (!res || !res.ok) {
        throw new Error(res?.error || 'ไม่สามารถบันทึกเบอร์สมาชิกได้');
      }
      const phoneSaved = res.customer?.phone || cleanPhone;
      if (isMountedRef.current) {
        setAttachedMemberPhone(phoneSaved);
        setMemberPromptVisible(false);
        setMemberPromptDismissed(true);
        setMemberPhoneDraft('');
        showNotice(
          res.already_attached ? 'โต๊ะนี้ผูกสมาชิกแล้ว' : 'ผูกเบอร์สมาชิกสำเร็จ',
          res.already_attached
            ? `เพื่อนในโต๊ะได้ผูกเบอร์สมาชิก ${formatPromptPayDisplay(phoneSaved)} ไว้แล้วครับ`
            : `บันทึกเบอร์ ${formatPromptPayDisplay(phoneSaved)} สำหรับโต๊ะนี้เรียบร้อยแล้ว`
        );
      }
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถบันทึกเบอร์สมาชิกได้');
      }
    } finally {
      if (isMountedRef.current) setAttachingMember(false);
    }
  };

  const fetchAvailableMenus = async (restId) => {
    if (!restId) return;
    const { data: menuData, error: menuErr } = await supabase
      .from('menu_items')
      .select('*')
      .eq('restaurant_id', restId)
      .eq('is_available', true)
      .order('category', { ascending: true });
    if (!menuErr && isMountedRef.current) {
      setMenuItems(menuData || []);
    }
  };

  const handleTerminateCustomerSession = (closedOrder) => {
    sessionBillClosedRef.current = true;
    if (!isMountedRef.current) return;
    setThankYouCountdown(5);
    setCountdownPaused(false);
    setClosedOrderDetails(closedOrder);
    setSessionBillClosed(true);
    setActiveOrders([]);
    setCart([]);
    setReviewCartModalVisible(false);
    setNoteModalItem(null);

    // ลบพารามิเตอร์ ?token=... ออกจาก URL บนเบราว์เซอร์เพื่อดีดลิงก์ออกจากเซสชันเดิม
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.history.replaceState(null, '', window.location.pathname);
      } catch (e) {}
    }
  };

  useEffect(() => {
    if (token) {
      initCustomerSession();
    } else {
      setLoading(false);
    }
  }, [token]);

  // รับการอัปเดต Realtime สถานะอาหารที่สั่ง และตรวจจับเมื่อชำระเงินเสร็จเพื่อดีดลิงก์ออกทันที
  useEffect(() => {
    if (!tableInfo || sessionBillClosed) return;

    const parsedTableNum = parseInt(tableInfo.table_number.replace(/\D/g, '') || 1, 10);

    const ordersSub = supabase
      .channel(`customer-orders-${tableInfo.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `restaurant_id=eq.${tableInfo.restaurant_id}`,
        },
        () => {
          if (!isMountedRef.current) return;
          fetchActiveOrderForTable(parsedTableNum, tableInfo.restaurant_id);
        }
      )
      .subscribe();

    const menusSub = supabase
      .channel(`customer-menus-${tableInfo.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'menu_items',
          filter: `restaurant_id=eq.${tableInfo.restaurant_id}`,
        },
        () => {
          if (!isMountedRef.current) return;
          fetchAvailableMenus(tableInfo.restaurant_id);
        }
      )
      .subscribe();

    const tablesSub = supabase
      .channel(`customer-tables-${tableInfo.id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'tables', filter: `id=eq.${tableInfo.id}` },
        (payload) => {
          if (!isMountedRef.current) return;
          if (payload.new?.active_customer_phone) {
            setAttachedMemberPhone(payload.new.active_customer_phone);
            setMemberPromptVisible(false);
          }
          if (payload.new && payload.new.status === 'occupied') {
            hasClaimedTableRef.current = true;
            setTableNotOpened(false);
            fetchActiveOrderForTable(parsedTableNum, tableInfo.restaurant_id, tableInfo.id);
          } else if (payload.new && payload.new.status === 'available') {
            if (trackedOrderIdsRef.current.length > 0) {
              fetchActiveOrderForTable(parsedTableNum, tableInfo.restaurant_id, tableInfo.id);
            } else if (hasClaimedTableRef.current) {
              // พนักงานกดเคลียร์โต๊ะว่าง หรือหมดเวลา 15 นาทีขณะที่ยังไม่ได้สั่งอาหาร -> ดีดลิงก์ออกทันที
              handleTerminateCustomerSession({ status: 'cleared_idle' });
            }
          }
        }
      )
      .subscribe();

    // ตรวจสอบสถานะทุก 3 วินาที เผื่อกรณีมือถือพักหน้าจอแล้ว WebSocket ถูกตัด
    const pollTimer = setInterval(async () => {
      if (!isMountedRef.current || sessionBillClosedRef.current) return;

      // ตรวจสอบสถานะโต๊ะล่าสุดจากฐานข้อมูล (ทั้งกรณีรอพนักงานเปิดโต๊ะ และกรณีพนักงานเคลียร์โต๊ะแล้ว)
      const { data: latestTable } = await supabase
        .from('tables')
        .select('status, active_customer_phone')
        .eq('id', tableInfo.id)
        .maybeSingle();

      if (!isMountedRef.current) return;

      if (latestTable?.active_customer_phone) {
        setAttachedMemberPhone(latestTable.active_customer_phone);
        setMemberPromptVisible(false);
      }

      if (latestTable && latestTable.status === 'occupied' && !hasClaimedTableRef.current) {
        hasClaimedTableRef.current = true;
        setTableNotOpened(false);
      } else if (
        latestTable &&
        latestTable.status === 'available' &&
        trackedOrderIdsRef.current.length === 0 &&
        hasClaimedTableRef.current
      ) {
        handleTerminateCustomerSession({ status: 'cleared_idle' });
        return;
      }

      if (hasClaimedTableRef.current && isMountedRef.current) {
        fetchActiveOrderForTable(parsedTableNum, tableInfo.restaurant_id, tableInfo.id);
      }
    }, 3000);

    return () => {
      supabase.removeChannel(ordersSub);
      supabase.removeChannel(menusSub);
      supabase.removeChannel(tablesSub);
      clearInterval(pollTimer);
    };
  }, [tableInfo, sessionBillClosed]);

  // โหลดข้อมูลโต๊ะ เมนู และตรวจสอบว่ามีบิลเดิมค้างอยู่หรือไม่
  const initCustomerSession = async () => {
    try {
      if (isMountedRef.current) {
        setLoading(true);
      }

      // 1. ค้นหาข้อมูลโต๊ะจาก qr_token
      let { data: tableData, error: tableErr } = await supabase
        .from('tables')
        .select('*')
        .eq('qr_token', token)
        .limit(1)
        .maybeSingle();

      // ถ้าไม่เจอด้วย qr_token ให้ลองหาด้วย id เผื่อส่งมาเป็น table id
      if (!tableData) {
        const { data: byId } = await supabase
          .from('tables')
          .select('*')
          .eq('id', token)
          .limit(1)
          .maybeSingle();
        tableData = byId;
      }

      if (!isMountedRef.current) return;

      if (!tableData) {
        throw new Error('ไม่พบข้อมูลโต๊ะอาหารสำหรับ QR Code นี้');
      }

      // 1.5 ดึงข้อมูลร้านอาหารและตรวจสอบสถานะก่อนเปิดโต๊ะ
      if (tableData.restaurant_id) {
        const { data: restData } = await supabase
          .from('restaurants')
          .select('name, image_url, status, vat_rate, service_charge_rate')
          .eq('id', tableData.restaurant_id)
          .maybeSingle();

        if (restData?.status === 'pending') {
          throw new Error('ร้านค้านี้กำลังอยู่ระหว่างรอการอนุมัติเปิดร้านจากผู้ดูแลระบบ ยังไม่เปิดรับออเดอร์');
        }
        if (restData?.status === 'suspended') {
          throw new Error('ร้านค้านี้ปิดให้บริการชั่วคราว (ถูกระงับการใช้งานโดยผู้ดูแลระบบ)');
        }
        if (isMountedRef.current) {
          if (restData?.name) setRestaurantName(restData.name);
          setTaxConfig({
            vatRate: Number(restData?.vat_rate) || 0,
            serviceChargeRate: Number(restData?.service_charge_rate) || 0,
          });
        }
      }

      // ล็อก QR โต๊ะเดิม: ต้องให้พนักงานกด "เปิดโต๊ะ" (status = 'occupied') ก่อนลูกค้าจึงจะสั่งอาหารได้
      sessionScannedAtRef.current = Date.now();
      const isOpenedByStaff = tableData.status === 'occupied';
      hasClaimedTableRef.current = isOpenedByStaff;

      if (!isMountedRef.current) return;
      setTableNotOpened(!isOpenedByStaff);
      setTableInfo(tableData);
      if (tableData.active_customer_phone) {
        setAttachedMemberPhone(tableData.active_customer_phone);
      }

      // 2. ดึงรายการอาหารของร้านค้านี้โดยเฉพาะ (แยกเด็ดขาด ไม่ปนกับร้านอื่น)
      const { data: menuData, error: menuErr } = await supabase
        .from('menu_items')
        .select('*')
        .eq('restaurant_id', tableData.restaurant_id)
        .eq('is_available', true)
        .order('category', { ascending: true });

      if (menuErr) throw menuErr;
      if (!isMountedRef.current) return;
      setMenuItems(menuData || []);

      // 3. ตรวจสอบวงจรชีวิตของบิล (Active Bill Check):
      //    ถ้าบิลเดิมจ่ายเงินแล้ว ('paid') -> ลูกค้าใหม่จะได้บิลใหม่เอี่ยม!
      //    ถ้าบิลเดิมยังไม่จ่าย ('pending', 'cooking', 'served') -> ลูกค้ากลุ่มเดิมสั่งเพิ่มได้!
      const parsedTableNum = parseInt(tableData.table_number.replace(/\D/g, '') || 1, 10);
      await fetchActiveOrderForTable(parsedTableNum, tableData.restaurant_id, tableData.id);

    } catch (err) {
      console.error('Init Customer Session Error:', err);
      if (isMountedRef.current) {
        showNotice('ขออภัย', err.message || 'ไม่สามารถโหลดข้อมูลเมนูได้');
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  // ตรวจสอบว่าโต๊ะนี้มีออเดอร์ค้างอยู่หรือไม่ และตรวจสอบว่าบิลของเซสชันนี้ถูกชำระเงินหรือยัง
  const fetchActiveOrderForTable = async (
    tableNum,
    restId = tableInfo?.restaurant_id,
    tableUuid = tableInfo?.id
  ) => {
    if (!isMountedRef.current || sessionBillClosedRef.current) return;
    try {
      // ค้นหาออเดอร์ทุกรอบที่ยังเปิดอยู่ของโต๊ะนี้ (ยึด table_uuid เป็นหลัก ป้องกันชื่อโต๊ะชนกัน)
      let query = supabase
        .from('orders')
        .select(`
          id,
          restaurant_id,
          table_id,
          table_uuid,
          total_amount,
          payment_method,
          status,
          notes,
          created_at,
          order_items (
            id,
            quantity,
            price_per_item,
            notes,
            status,
            void_reason,
            menu_item_id,
            item_name,
            category
          )
        `)
        .in('status', ['pending', 'cooking', 'ready', 'served'])
        .order('created_at', { ascending: true });

      if (tableUuid) {
        query = query.or(`table_uuid.eq.${tableUuid},and(table_uuid.is.null,table_id.eq.${tableNum})`);
      } else {
        query = query.eq('table_id', tableNum);
      }

      if (restId) {
        query = query.eq('restaurant_id', restId);
      }

      const { data: openOrders, error } = await query;
      if (!isMountedRef.current) return;

      if (!error && openOrders && openOrders.length > 0) {
        // บันทึก ID ของทุกรอบบิลในเซสชันนี้ไว้ตรวจสอบเมื่อเช็กบิล
        const mergedIds = Array.from(new Set([...trackedOrderIdsRef.current, ...openOrders.map((o) => o.id)]));
        trackedOrderIdsRef.current = mergedIds;
        if (isMountedRef.current) {
          setActiveOrders(openOrders);
        }
        return;
      }

      // หากไม่เหลือออเดอร์ที่ยังเปิดอยู่เลย แต่เซสชันนี้เคยมีออเดอร์มาก่อน -> แปลว่าชำระเงิน/ปิดบิลแล้ว!
      if (trackedOrderIdsRef.current.length > 0) {
        const { data: closedRows, error: closedErr } = await supabase
          .from('orders')
          .select(`
            id,
            subtotal,
            service_charge_amount,
            vat_amount,
            total_amount,
            payment_method,
            payment_amount,
            change_amount,
            paid_at,
            customer_name,
            customer_phone,
            status,
            order_items (
              id,
              item_name,
              quantity,
              price_per_item,
              notes,
              status
            )
          `)
          .in('id', trackedOrderIdsRef.current);

        if (!isMountedRef.current) return;

        if (!closedErr && closedRows && closedRows.length > 0) {
          const allClosed = closedRows.every((r) => r.status === 'paid' || r.status === 'cancelled');
          if (allClosed) {
            handleTerminateCustomerSession(buildClosedOrderPayload(closedRows));
            return;
          }
        }
      }

      if (isMountedRef.current) {
        setActiveOrders([]);
      }
    } catch (err) {
      console.warn('Fetch active order warning:', err);
    }
  };

  const showNotice = (title, message) => {
    showAppAlert(title, message);
  };

  // -------------------------------------------------------------
  // ระบบตะกร้าสินค้า (Cart Actions) + ลิมิตการสั่งฝั่งลูกค้า
  // -------------------------------------------------------------
  const MAX_QTY_PER_ITEM = 20;
  const MAX_TOTAL_QTY_PER_ORDER = 50;
  const MAX_OPEN_ROUNDS_PER_TABLE = 10;

  const getMenuQtyInCart = (cartList, menuId) =>
    cartList
      .filter((c) => (c.menuId || c.id) === menuId)
      .reduce((sum, c) => sum + Math.max(0, Number(c.qty) || 0), 0);

  const handleAddToCart = (item) => {
    const currentMenuQty = getMenuQtyInCart(cart, item.id);
    if (currentMenuQty >= MAX_QTY_PER_ITEM) {
      showNotice(
        'ถึงจำนวนสูงสุดต่อเมนู',
        `สั่ง "${item.name}" ได้สูงสุด ${MAX_QTY_PER_ITEM} รายการต่อเมนู หากต้องการสั่งเพิ่มกรุณาแจ้งพนักงานครับ`
      );
      return;
    }
    if (totalCartCount >= MAX_TOTAL_QTY_PER_ORDER) {
      showNotice(
        'ถึงจำนวนสูงสุดต่อรอบการสั่ง',
        `สั่งอาหารได้สูงสุด ${MAX_TOTAL_QTY_PER_ORDER} รายการต่อรอบการสั่ง กรุณาส่งออเดอร์รอบนี้ก่อนหรือแจ้งพนักงานครับ`
      );
      return;
    }
    if (Array.isArray(item?.option_groups) && item.option_groups.length > 0) {
      setOptionPickerMenu(item);
      return;
    }
    const safePrice = Math.max(0, Number(item.price) || 0);
    setCart((prev) => {
      const index = prev.findIndex((i) => (i.cartKey || i.id) === item.id);
      if (index > -1) {
        const next = [...prev];
        next[index] = {
          ...next[index],
          qty: Math.min(MAX_QTY_PER_ITEM, Math.max(1, next[index].qty + 1)),
        };
        return next;
      }
      return [
        ...prev,
        {
          ...item,
          price: safePrice,
          menuId: item.id,
          cartKey: String(item.id),
          displayName: item.name,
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
    const safeQty = Math.max(1, Math.min(MAX_QTY_PER_ITEM, Number(quantity) || 1));
    const currentMenuQty = getMenuQtyInCart(cart, menuItem.id);
    if (currentMenuQty + safeQty > MAX_QTY_PER_ITEM) {
      showNotice(
        'เกินจำนวนสูงสุดต่อเมนู',
        `สั่ง "${menuItem.name}" ได้สูงสุด ${MAX_QTY_PER_ITEM} รายการต่อเมนู (ตอนนี้มีในตะกร้าแล้ว ${currentMenuQty} รายการ)`
      );
      return;
    }
    if (totalCartCount + safeQty > MAX_TOTAL_QTY_PER_ORDER) {
      showNotice(
        'เกินจำนวนสูงสุดต่อรอบการสั่ง',
        `สั่งอาหารได้สูงสุด ${MAX_TOTAL_QTY_PER_ORDER} รายการต่อรอบการสั่ง (ตอนนี้มีในตะกร้าแล้ว ${totalCartCount} รายการ)`
      );
      return;
    }
    const safeUnitPrice = Math.max(0, Number(unitPrice) || 0);
    setCart((prev) => {
      const index = prev.findIndex((i) => (i.cartKey || i.id) === optionsKey);
      if (index > -1) {
        const next = [...prev];
        next[index] = {
          ...next[index],
          qty: Math.min(MAX_QTY_PER_ITEM, Math.max(1, next[index].qty + safeQty)),
        };
        return next;
      }
      return [
        ...prev,
        {
          ...menuItem,
          menuId: menuItem.id,
          cartKey: optionsKey,
          price: safeUnitPrice,
          displayName,
          selectedOptions,
          qty: safeQty,
          note: '',
        },
      ];
    });
    setOptionPickerMenu(null);
  };

  const handleUpdateCartQty = (targetKey, delta) => {
    if (delta > 0) {
      const targetItem = cart.find((i) => (i.cartKey || i.id) === targetKey);
      if (targetItem) {
        const menuQty = getMenuQtyInCart(cart, targetItem.menuId || targetItem.id);
        if (menuQty + delta > MAX_QTY_PER_ITEM) {
          showNotice(
            'ถึงจำนวนสูงสุดต่อเมนู',
            `สั่งได้สูงสุด ${MAX_QTY_PER_ITEM} รายการต่อเมนู หากต้องการสั่งเพิ่มกรุณาแจ้งพนักงานครับ`
          );
          return;
        }
        if (totalCartCount + delta > MAX_TOTAL_QTY_PER_ORDER) {
          showNotice(
            'ถึงจำนวนสูงสุดต่อรอบการสั่ง',
            `สั่งอาหารได้สูงสุด ${MAX_TOTAL_QTY_PER_ORDER} รายการต่อรอบการสั่ง กรุณาส่งออเดอร์รอบนี้ก่อนหรือแจ้งพนักงานครับ`
          );
          return;
        }
      }
    }
    setCart((prev) =>
      prev
        .map((item) => {
          if ((item.cartKey || item.id) === targetKey) {
            const newQty = (Number(item.qty) || 0) + delta;
            if (newQty <= 0) return null;
            return { ...item, qty: Math.min(MAX_QTY_PER_ITEM, Math.max(1, newQty)) };
          }
          return item;
        })
        .filter(Boolean)
    );
  };

  const handleSaveItemNote = () => {
    if (!noteModalItem) return;
    const targetKey = noteModalItem.cartKey || noteModalItem.id;
    setCart((prev) =>
      prev.map((i) =>
        (i.cartKey || i.id) === targetKey ? { ...i, note: tempNoteText.trim() } : i
      )
    );
    setNoteModalItem(null);
    setTempNoteText('');
  };

  const cartTotalAmount = useMemo(() => {
    return cart.reduce(
      (sum, item) => sum + Math.max(0, Number(item.price) || 0) * Math.max(0, Number(item.qty) || 0),
      0
    );
  }, [cart]);

  const totalCartCount = useMemo(() => {
    return cart.reduce((sum, item) => sum + Math.max(0, Number(item.qty) || 0), 0);
  }, [cart]);

  // -------------------------------------------------------------
  // ส่งออเดอร์เข้าห้องครัว (Submit Order - แยกใบออเดอร์ใหม่เข้าครัวทุกรอบที่สั่งเพิ่ม)
  // -------------------------------------------------------------
  const handleSubmitCustomerOrder = async () => {
    if (isSubmittingOrderRef.current) return;
    if (cart.length === 0 || !tableInfo || sessionBillClosed || sessionBillClosedRef.current) return;

    try {
      isSubmittingOrderRef.current = true;
      if (isMountedRef.current) {
        setSubmittingOrder(true);
      }
      const rawNumber = tableInfo.table_number.replace(/\D/g, '');
      const parsedTableNum = rawNumber ? parseInt(rawNumber, 10) : 1;

      // 1. ตรวจสอบออเดอร์ที่ยังเปิดอยู่ของโต๊ะนี้ในฐานข้อมูลล่าสุด (ยึด table_uuid)
      const { data: currentOpenOrders } = await supabase
        .from('orders')
        .select('id, status, total_amount, payment_method')
        .eq('restaurant_id', tableInfo.restaurant_id)
        .or(`table_uuid.eq.${tableInfo.id},and(table_uuid.is.null,table_id.eq.${parsedTableNum})`)
        .in('status', ['pending', 'cooking', 'ready', 'served'])
        .order('created_at', { ascending: true });

      // หากก่อนหน้านี้มีบิลที่ติดตามอยู่ แต่ตอนนี้ไม่มีบิลเปิดอยู่เลย แปลว่าพนักงานเพิ่งเช็กบิลไปแล้ว
      if (trackedOrderIdsRef.current.length > 0 && (!currentOpenOrders || currentOpenOrders.length === 0)) {
        const { data: closedRows } = await supabase
          .from('orders')
          .select(`
            id,
            subtotal,
            service_charge_amount,
            vat_amount,
            total_amount,
            payment_method,
            payment_amount,
            change_amount,
            paid_at,
            customer_name,
            customer_phone,
            status,
            order_items (
              id,
              item_name,
              quantity,
              price_per_item,
              notes,
              status
            )
          `)
          .in('id', trackedOrderIdsRef.current);

        handleTerminateCustomerSession(buildClosedOrderPayload(closedRows || []));
        return;
      }

      // 2. ตรวจสอบลิมิตก่อนส่งออเดอร์ผ่าน Server RPC (submit_table_order)
      const existingCount = currentOpenOrders ? currentOpenOrders.length : activeOrders.length;
      if (existingCount >= MAX_OPEN_ROUNDS_PER_TABLE) {
        showNotice(
          'ครบจำนวนรอบสั่งสูงสุดต่อโต๊ะ',
          `โต๊ะนี้มีออเดอร์ค้างครบสูงสุด ${MAX_OPEN_ROUNDS_PER_TABLE} รอบแล้ว กรุณาแจ้งพนักงานก่อนสั่งเพิ่มครับ`
        );
        return;
      }
      if (totalCartCount <= 0 || totalCartCount > MAX_TOTAL_QTY_PER_ORDER) {
        showNotice(
          'จำนวนรายการไม่ถูกต้อง',
          `สั่งอาหารได้ 1–${MAX_TOTAL_QTY_PER_ORDER} รายการต่อรอบการสั่งครับ`
        );
        return;
      }
      const roundNumber = existingCount + 1;
      const roundBadgeNote = roundNumber > 1 ? `สั่งเพิ่ม #${roundNumber}` : null;

      const rpcItems = cart.map((item) => ({
        menu_item_id: item.menuId || item.id,
        quantity: Math.min(MAX_QTY_PER_ITEM, Math.max(1, Number(item.qty) || 1)),
        selected_options: item.selectedOptions || [],
        notes: item.note || null,
      }));

      const { data: rpcRes, error: rpcErr } = await supabase.rpc('submit_table_order', {
        p_restaurant_id: tableInfo.restaurant_id,
        p_table_uuid: tableInfo.id,
        p_items: rpcItems,
        p_notes: roundBadgeNote,
      });

      if (rpcErr) throw rpcErr;
      if (!rpcRes || !rpcRes.ok) {
        throw new Error(rpcRes?.error || 'ไม่สามารถส่งออเดอร์ได้');
      }

      const orderId = rpcRes.order_id;
      trackedOrderIdsRef.current = Array.from(new Set([...trackedOrderIdsRef.current, orderId]));

      if (isMountedRef.current) {
        showNotice(
          'สำเร็จ!',
          roundNumber > 1
            ? `ส่งรายการ (${roundBadgeNote}) เป็นใบออเดอร์ใหม่เข้าห้องครัวเรียบร้อยแล้วครับ`
            : 'ส่งออเดอร์เข้าห้องครัวเรียบร้อยแล้ว กำลังเตรียมอาหารให้ครับ'
        );
        setCart([]);
        setReviewCartModalVisible(false);
      }

      // โหลดออเดอร์ล่าสุด และสลับไปหน้าติดตามสถานะ
      await fetchActiveOrderForTable(parsedTableNum, tableInfo.restaurant_id, tableInfo.id);
      if (isMountedRef.current) {
        setActiveTab('my_order');
      }

    } catch (err) {
      console.error('Submit order error:', err);
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถส่งออเดอร์ได้');
      }
    } finally {
      isSubmittingOrderRef.current = false;
      if (isMountedRef.current) {
        setSubmittingOrder(false);
      }
    }
  };

  // สร้างหมวดหมู่ไดนามิกจากเมนูของร้านนี้เท่านั้น
  const dynamicCategories = useMemo(() => {
    const cats = new Set(['ทั้งหมด']);
    menuItems.forEach((m) => {
      if (m.category && m.category.trim()) cats.add(m.category.trim());
    });
    return Array.from(cats);
  }, [menuItems]);

  // กรองเมนูตามหมวดหมู่และคำค้นหา
  const filteredMenuItems = useMemo(() => {
    return menuItems.filter((item) => {
      const matchCat = selectedCategory === 'ทั้งหมด' || item.category === selectedCategory;
      const matchSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase());
      return matchCat && matchSearch;
    });
  }, [menuItems, selectedCategory, searchQuery]);

  if (loading) {
    return (
      <SafeAreaView style={styles.centerBox}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>กำลังเปิดเมนูอาหารประจำโต๊ะ...</Text>
      </SafeAreaView>
    );
  }

  if (sessionBillClosed) {
    const isIdleClosed =
      closedOrderDetails?.status === 'cleared_idle' || closedOrderDetails?.status === 'timeout_idle';

    return (
      <SafeAreaView style={styles.closedSessionContainer}>
        <StatusBar barStyle="dark-content" backgroundColor={colors.primarySoft} />
        <ScrollView
          style={{ width: '100%' }}
          contentContainerStyle={{ alignItems: 'center', paddingVertical: 16, paddingHorizontal: 14 }}
          showsVerticalScrollIndicator={false}
        >
        <View style={styles.closedSessionCard}>
          <View style={styles.closedIconCircle}>
            <Icon
              name={isIdleClosed ? 'time-outline' : 'checkmark-circle'}
              size={48}
              color={colors.primary}
            />
          </View>
          <View style={styles.closedStatusPill}>
            <Text style={styles.closedStatusPillText}>
              {closedOrderDetails?.status === 'timeout_idle'
                ? 'หมดเวลาเลือกเมนู (เกิน 15 นาที)'
                : closedOrderDetails?.status === 'cleared_idle'
                ? 'พนักงานเคลียร์สถานะโต๊ะแล้ว'
                : closedOrderDetails?.status === 'cancelled'
                ? 'บิลถูกยกเลิกแล้ว'
                : 'ชำระเงินเรียบร้อย • ปิดบิลแล้ว'}
            </Text>
          </View>
          <Text style={styles.closedTitle}>
            {isIdleClosed ? 'เซสชันของโต๊ะนี้สิ้นสุดแล้ว' : 'ขอบคุณที่ใช้บริการครับ'}
          </Text>
          <Text style={styles.closedStoreName}>{restaurantName}</Text>
          <Text style={styles.closedTableSub}>
            {tableInfo?.table_number} {closedOrderDetails?.id ? `• บิล #${closedOrderDetails.id}` : ''}
          </Text>

          {closedOrderDetails && !isIdleClosed && (
            <View style={styles.closedSummaryBox}>
              {/* รายการอาหารในใบเสร็จที่ชำระแล้ว */}
              {Array.isArray(closedOrderDetails.items) && closedOrderDetails.items.length > 0 && (
                <View style={styles.closedReceiptItemsWrap}>
                  <Text style={styles.closedReceiptHeading}>ใบเสร็จรับเงิน / รายการที่ชำระแล้ว</Text>
                  {closedOrderDetails.items.map((it, idx) => (
                    <View key={it.id || idx} style={styles.closedReceiptItemRow}>
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={styles.closedReceiptItemName}>
                          {it.item_name || 'รายการอาหาร'}
                        </Text>
                        {it.notes ? (
                          <Text style={styles.closedReceiptItemNote}>({it.notes})</Text>
                        ) : null}
                      </View>
                      <Text style={styles.closedReceiptItemQty}>x{it.quantity || 1}</Text>
                      <Text style={styles.closedReceiptItemPrice}>
                        ฿{formatBaht((Number(it.quantity) || 1) * (Number(it.price_per_item) || 0))}
                      </Text>
                    </View>
                  ))}
                  <View style={styles.closedReceiptDivider} />
                </View>
              )}

              {Number(closedOrderDetails.serviceCharge || 0) > 0 && (
                <View style={[styles.closedSummaryRow, { marginBottom: 4 }]}>
                  <Text style={styles.closedSummarySubLabel}>ค่าบริการ (Service Charge)</Text>
                  <Text style={styles.closedSummarySubVal}>
                    ฿{formatBaht(closedOrderDetails.serviceCharge)}
                  </Text>
                </View>
              )}
              {Number(closedOrderDetails.vat || 0) > 0 && (
                <View style={[styles.closedSummaryRow, { marginBottom: 4 }]}>
                  <Text style={styles.closedSummarySubLabel}>ภาษีมูลค่าเพิ่ม (VAT)</Text>
                  <Text style={styles.closedSummarySubVal}>
                    ฿{formatBaht(closedOrderDetails.vat)}
                  </Text>
                </View>
              )}

              <View style={styles.closedSummaryRow}>
                <Text style={styles.closedSummaryLabel}>ยอดชำระสุทธิ</Text>
                <Text style={styles.closedSummaryAmount}>
                  ฿{formatBaht(closedOrderDetails.total_amount)}
                </Text>
              </View>
              <View style={[styles.closedSummaryRow, { marginTop: 6 }]}>
                <Text style={styles.closedSummarySubLabel}>ช่องทางชำระเงิน</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Icon
                    name={closedOrderDetails.payment_method === 'promptpay' ? 'qr-code-outline' : 'cash-outline'}
                    size={14}
                    color={colors.textSecondary}
                  />
                  <Text style={styles.closedSummarySubVal}>
                    {closedOrderDetails.payment_method === 'promptpay' ? 'สแกน QR พร้อมเพย์' : 'เงินสด'}
                  </Text>
                </View>
              </View>
              {closedOrderDetails.paidAt ? (
                <View style={[styles.closedSummaryRow, { marginTop: 4 }]}>
                  <Text style={styles.closedSummarySubLabel}>เวลาชำระเงิน</Text>
                  <Text style={styles.closedSummarySubVal}>{closedOrderDetails.paidAt}</Text>
                </View>
              ) : null}

              {Platform.OS === 'web' && (
                <TouchableOpacity
                  style={styles.closedSaveReceiptBtn}
                  onPress={() => {
                    setCountdownPaused(true);
                    const res = downloadReceiptPngWeb(
                      {
                        ...closedOrderDetails,
                        restaurantName,
                        tableName: tableInfo?.table_number || '-',
                      },
                      restaurantName
                    );
                    if (res.ok) {
                      showAppAlert('บันทึกรูปใบเสร็จแล้ว', 'ดาวน์โหลดไฟล์รูปใบเสร็จลงเครื่องเรียบร้อยครับ', {
                        type: 'success',
                      });
                    }
                  }}
                  activeOpacity={0.85}
                >
                  <Icon name="image-outline" size={16} color={colors.primaryDark} />
                  <Text style={styles.closedSaveReceiptBtnText}>บันทึกรูปใบเสร็จ (PNG)</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          <View style={styles.closedLockNotice}>
            <View style={styles.closedLockHeaderRow}>
              <Icon name="lock-closed-outline" size={16} color={colors.warning} />
              <Text style={styles.closedLockText}>
                {isIdleClosed
                  ? 'ระบบได้คืนสถานะโต๊ะเป็น "โต๊ะว่าง" แล้ว เนื่องจากไม่มีการสั่งอาหารภายในเวลาที่กำหนด หรือพนักงานได้เคลียร์โต๊ะแล้ว'
                  : 'ระบบได้ตัดการเชื่อมต่อลิงก์ของรอบบิลนี้แล้ว เพื่อเปิดโต๊ะว่างให้ลูกค้าท่านถัดไปใช้งาน'}
              </Text>
            </View>
            <Text style={styles.closedLockSubText}>
              (ไม่สามารถสั่งอาหารจากหน้าจอนี้ได้ หากต้องการใช้งานโต๊ะนี้ กรุณาสแกน QR Code ที่โต๊ะใหม่อีกครั้ง)
            </Text>
          </View>

          {!isIdleClosed && onBackToHome && !countdownPaused && thankYouCountdown > 0 && (
            <View style={styles.countdownRow}>
              <View style={styles.countdownPill}>
                <Icon name="time-outline" size={14} color={colors.primaryDark} />
                <Text style={styles.countdownPillText}>
                  จะกลับหน้าหลักใน {thankYouCountdown} วินาที
                </Text>
              </View>
              <TouchableOpacity
                style={styles.countdownPauseBtn}
                onPress={() => setCountdownPaused(true)}
                activeOpacity={0.8}
              >
                <Text style={styles.countdownPauseBtnText}>ดูใบเสร็จต่อ</Text>
              </TouchableOpacity>
            </View>
          )}

          {onBackToHome && (
            <TouchableOpacity style={styles.btnBackHome} onPress={onBackToHome}>
              <Text style={styles.btnBackHomeText}>กลับหน้าหลักทันที</Text>
            </TouchableOpacity>
          )}
        </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (!tableInfo) {
    return (
      <SafeAreaView style={styles.centerBox}>
        <View style={styles.errorIconCircle}>
          <Icon name="warning-outline" size={38} color={colors.warning} />
        </View>
        <Text style={styles.errorTitle}>ไม่พบโต๊ะอาหาร</Text>
        <Text style={styles.errorSubtitle}>
          กรุณาสแกน QR Code ที่ติดอยู่บนโต๊ะอาหารใหม่อีกครั้ง
        </Text>
        {onBackToHome && (
          <TouchableOpacity style={styles.btnBackHome} onPress={onBackToHome}>
            <Text style={styles.btnBackHomeText}>กลับหน้าหลัก</Text>
          </TouchableOpacity>
        )}
      </SafeAreaView>
    );
  }

  // หน้าจอรอพนักงานกด "เปิดโต๊ะ" (ป้องกันการสแกน QR เดิมจากนอกร้านเพื่อแกล้งสั่งอาหาร)
  if (tableNotOpened) {
    return (
      <SafeAreaView style={styles.closedSessionContainer}>
        <StatusBar barStyle="dark-content" backgroundColor={colors.primarySoft} />
        <View style={styles.closedSessionCard}>
          <View style={[styles.closedIconCircle, { backgroundColor: colors.warningSoft }]}>
            <Icon name="lock-closed-outline" size={44} color={colors.warning} />
          </View>
          <View style={[styles.closedStatusPill, { backgroundColor: colors.warningSoft }]}>
            <Text style={[styles.closedStatusPillText, { color: colors.warning }]}>
              รอพนักงานเปิดโต๊ะ
            </Text>
          </View>
          <Text style={styles.closedTitle}>โต๊ะนี้ยังไม่เปิดให้บริการ</Text>
          <Text style={styles.closedStoreName}>{restaurantName}</Text>
          <Text style={styles.closedTableSub}>{tableInfo.table_number}</Text>

          <View style={styles.closedLockNotice}>
            <View style={styles.closedLockHeaderRow}>
              <Icon name="information-circle-outline" size={18} color={colors.primary} />
              <Text style={styles.closedLockText}>
                กรุณาแจ้งพนักงานเพื่อกด "เปิดโต๊ะ" ก่อนเริ่มสั่งอาหารครับ
              </Text>
            </View>
            <Text style={styles.closedLockSubText}>
              เมื่อพนักงานเปิดโต๊ะให้แล้ว หน้าจอนี้จะปลดล็อกให้ดูเมนูและสั่งอาหารได้อัตโนมัติทันทีโดยไม่ต้องสแกนใหม่
            </Text>
          </View>

          <TouchableOpacity
            style={[styles.btnBackHome, { backgroundColor: colors.primary, marginTop: 14 }]}
            onPress={() => initCustomerSession()}
          >
            <Text style={styles.btnBackHomeText}>ตรวจสอบสถานะอีกครั้ง</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.surface} />

      {/* Header Bar ประจำโต๊ะ */}
      <View style={styles.header}>
        <View style={styles.tableBadge}>
          <View style={styles.tableIconCircle}>
            <Icon name="restaurant-outline" size={20} color={colors.primary} />
          </View>
          <View>
            <Text style={styles.tableName}>{tableInfo.table_number}</Text>
            {attachedMemberPhone ? (
              <View style={styles.headerMemberPill}>
                <Icon name="person-circle-outline" size={12} color={colors.primaryDark} />
                <Text style={styles.headerMemberPillText}>
                  สมาชิก: {formatPromptPayDisplay(attachedMemberPhone)}
                </Text>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.headerMemberAddLink}
                onPress={() => setMemberPromptVisible(true)}
                activeOpacity={0.75}
              >
                <Icon name="person-add-outline" size={11} color={colors.primary} />
                <Text style={styles.headerMemberAddText}>ใส่เบอร์สมาชิก</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* ปุ่มแท็บสลับ เมนู / อาหารที่สั่งไปแล้ว */}
        <View style={styles.tabToggleGroup}>
          <TouchableOpacity
            style={[styles.tabToggleBtn, activeTab === 'menu' && styles.tabToggleBtnActive]}
            onPress={() => setActiveTab('menu')}
          >
            <Text style={[styles.tabToggleText, activeTab === 'menu' && styles.tabToggleTextActive]}>
              เมนูอาหาร
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabToggleBtn, activeTab === 'my_order' && styles.tabToggleBtnActive]}
            onPress={() => setActiveTab('my_order')}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={[styles.tabToggleText, activeTab === 'my_order' && styles.tabToggleTextActive]}>
                บิลของคุณ
              </Text>
              {activeOrders.length > 0 && (
                <View style={styles.tabOrderBadge}>
                  <Text style={styles.tabOrderBadgeText}>{activeOrders.length}</Text>
                </View>
              )}
            </View>
          </TouchableOpacity>
        </View>
      </View>

      {/* ========================================================= */}
      {/* แท็บที่ 1: เมนูอาหาร (Digital Menu) */}
      {/* ========================================================= */}
      {activeTab === 'menu' && (
        <View style={{ flex: 1 }}>
          {/* แจ้งเตือนกรณีมีบิลค้างอยู่ (สั่งเพิ่มได้) */}
          {activeOrders.length > 0 && (
            <TouchableOpacity
              style={styles.activeBillBanner}
              onPress={() => setActiveTab('my_order')}
            >
              <View style={styles.activeBillRow}>
                <Icon name="receipt-outline" size={16} color={colors.warning} />
                <Text style={styles.activeBillBannerText}>
                  โต๊ะนี้สั่งแล้ว {activeOrders.length} รอบ (รวม ฿{formatBaht(activeGrandTotal)}) — สั่งเพิ่มจะส่งใบใหม่เข้าครัวทันที
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={styles.activeBillBannerLink}>ดูบิล</Text>
                <Icon name="chevron-forward" size={14} color={colors.warning} />
              </View>
            </TouchableOpacity>
          )}

          {/* ช่องค้นหา & หมวดหมู่ */}
          <View style={styles.searchAndCatBox}>
            <View style={styles.searchInputWrap}>
              <Icon name="search-outline" size={18} color={colors.textFaint} />
              <TextInput
                style={styles.searchInput}
                placeholder="ค้นหาเมนู เช่น กะเพรา, ชาไทย, ต้มยำ..."
                placeholderTextColor={colors.textFaint}
                value={searchQuery}
                onChangeText={setSearchQuery}
              />
              {searchQuery !== '' && (
                <TouchableOpacity onPress={() => setSearchQuery('')}>
                  <Icon name="close-circle" size={18} color={colors.textFaint} />
                </TouchableOpacity>
              )}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginTop: 10 }}>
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

          {/* ตารางแสดงเมนูอาหาร */}
          <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 110 }}>
            {filteredMenuItems.length === 0 ? (
              <View style={styles.emptyBox}>
                <View style={styles.emptyIconCircle}>
                  <Icon name="restaurant-outline" size={32} color={colors.textFaint} />
                </View>
                <Text style={styles.emptyTitle}>
                  {menuItems.length === 0 ? 'ร้านนี้ยังไม่มีรายการอาหาร' : 'ไม่พบเมนูอาหารที่ค้นหา'}
                </Text>
                <Text style={styles.emptySub}>
                  {menuItems.length === 0
                    ? 'กรุณารอทางร้านเพิ่มเมนูอาหาร หรือติดต่อพนักงานประจำร้านครับ'
                    : 'ลองค้นหาด้วยคำอื่น หรือเลือกหมวดหมู่อื่นดูนะครับ'}
                </Text>
              </View>
            ) : (
              <View style={styles.menuGrid}>
                {filteredMenuItems.map((item) => {
                  const hasOptions = Array.isArray(item.option_groups) && item.option_groups.length > 0;
                  const matchingCartLines = cart.filter((c) => (c.menuId || c.id) === item.id);
                  const totalQtyForMenu = matchingCartLines.reduce((s, c) => s + c.qty, 0);
                  const lastLineKey =
                    matchingCartLines.length > 0
                      ? matchingCartLines[matchingCartLines.length - 1].cartKey ||
                        matchingCartLines[matchingCartLines.length - 1].id
                      : item.id;

                  return (
                    <View key={item.id} style={styles.menuCard}>
                      {item.image_url ? (
                        <Image source={{ uri: item.image_url }} style={styles.menuImg} />
                      ) : (
                        <View style={styles.menuImgPlaceholder}>
                          <Icon name="fast-food-outline" size={32} color={colors.textFaint} />
                        </View>
                      )}

                      <View style={styles.menuCardContent}>
                        <Text style={styles.menuTitle} numberOfLines={1}>
                          {item.name}
                        </Text>
                        <Text style={styles.menuPrice}>฿{item.price}</Text>

                        {totalQtyForMenu > 0 ? (
                          <View style={styles.qtyControlRow}>
                            <TouchableOpacity
                              style={styles.qtyBtn}
                              onPress={() => handleUpdateCartQty(lastLineKey, -1)}
                            >
                              <Icon name="remove" size={16} color={colors.textOnPrimary} />
                            </TouchableOpacity>
                            <Text style={styles.qtyText}>{totalQtyForMenu}</Text>
                            <TouchableOpacity
                              style={[
                                styles.qtyBtn,
                                (totalQtyForMenu >= MAX_QTY_PER_ITEM ||
                                  totalCartCount >= MAX_TOTAL_QTY_PER_ORDER) && { opacity: 0.4 },
                              ]}
                              onPress={() =>
                                hasOptions
                                  ? handleAddToCart(item)
                                  : handleUpdateCartQty(lastLineKey, 1)
                              }
                            >
                              <Icon name="add" size={16} color={colors.textOnPrimary} />
                            </TouchableOpacity>
                          </View>
                        ) : (
                          <TouchableOpacity
                            style={styles.btnAdd}
                            activeOpacity={0.8}
                            onPress={() => handleAddToCart(item)}
                          >
                            <Icon name="add" size={15} color={colors.primary} />
                            <Text style={styles.btnAddText}>
                              {hasOptions ? 'เลือกตัวเลือก' : 'สั่งเมนูนี้'}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </ScrollView>

          {/* แถบตะกร้าสินค้าลอยด้านล่าง (Bottom Cart Bar) */}
          {cart.length > 0 && (
            <View style={styles.floatingCartBar}>
              <View style={{ flex: 1 }}>
                <Text style={styles.floatingCartCount}>
                  เลือกแล้ว {totalCartCount} จาน
                </Text>
                <Text style={styles.floatingCartTotal}>
                  ฿{formatBaht(cartTotalAmount)}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.btnOpenReview}
                onPress={() => setReviewCartModalVisible(true)}
                activeOpacity={0.85}
              >
                <Icon name="cart-outline" size={18} color={colors.textOnPrimary} />
                <Text style={styles.btnOpenReviewText}>ดูตะกร้า & ส่งออเดอร์</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {/* ========================================================= */}
      {/* แท็บที่ 2: บิลของคุณ / ติดตามสถานะ (My Order Tracking) */}
      {/* ========================================================= */}
      {activeTab === 'my_order' && (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
          <View style={styles.myOrderHeader}>
            <Text style={styles.myOrderTitle}>รายการอาหารของ {tableInfo.table_number}</Text>
            <Text style={styles.myOrderSub}>
              {activeOrders.length > 0
                ? `สั่งแล้วทั้งหมด ${activeOrders.length} รอบ • รวมทุกรอบในบิลเดียว`
                : 'ยังไม่มีออเดอร์ที่ค้างอยู่ สั่งอาหารจากแท็บ "เมนูอาหาร" ได้เลยครับ'}
            </Text>
          </View>

          {activeOrders.length > 0 ? (
            <View style={styles.activeOrderCard}>
              {activeOrders.map((ord, roundIdx) => {
                const roundNum = roundIdx + 1;
                const isAddOn = roundNum > 1;
                return (
                  <View
                    key={ord.id}
                    style={[
                      styles.roundSectionBox,
                      roundIdx > 0 && { marginTop: 14, paddingTop: 14, borderTopWidth: 1, borderTopColor: colors.border },
                    ]}
                  >
                    <View style={styles.roundHeaderRow}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={styles.orderedItemsTitle}>
                          รอบที่ {roundNum} {isAddOn ? `(สั่งเพิ่ม #${roundNum})` : '(ออเดอร์เปิดโต๊ะ)'}
                        </Text>
                        <Text style={{ fontSize: 11, color: colors.textMuted }}>• #{ord.id}</Text>
                      </View>
                      <View
                        style={[
                          styles.roundStatusPill,
                          ord.status === 'pending' && { backgroundColor: colors.warningSoft },
                          ord.status === 'cooking' && { backgroundColor: colors.infoSoft },
                          ord.status === 'ready' && { backgroundColor: colors.orangeSoft },
                          ord.status === 'served' && { backgroundColor: colors.successSoft },
                        ]}
                      >
                        <Icon
                          name={
                            ord.status === 'pending'
                              ? 'time-outline'
                              : ord.status === 'cooking'
                              ? 'flame-outline'
                              : ord.status === 'ready'
                              ? 'notifications-outline'
                              : 'checkmark-circle-outline'
                          }
                          size={13}
                          color={
                            ord.status === 'pending'
                              ? colors.warning
                              : ord.status === 'cooking'
                              ? colors.info
                              : ord.status === 'ready'
                              ? colors.orange
                              : colors.success
                          }
                        />
                        <Text
                          style={[
                            styles.roundStatusPillText,
                            ord.status === 'pending' && { color: colors.warning },
                            ord.status === 'cooking' && { color: colors.info },
                            ord.status === 'ready' && { color: colors.orange },
                            ord.status === 'served' && { color: colors.success },
                          ]}
                        >
                          {ord.status === 'pending' && 'รอครัวรับออเดอร์'}
                          {ord.status === 'cooking' && 'กำลังปรุงอาหาร'}
                          {ord.status === 'ready' && 'ครัวทำเสร็จแล้ว (รอเสิร์ฟ)'}
                          {ord.status === 'served' && 'เสิร์ฟแล้ว'}
                        </Text>
                      </View>
                    </View>

                    {(ord.order_items || []).map((oi, idx) => {
                      const isVoided = oi.status === 'cancelled';
                      return (
                        <View key={oi.id || idx} style={[styles.orderedItemRow, isVoided && { opacity: 0.5 }]}>
                          <View style={{ flex: 2 }}>
                            <Text
                              style={[
                                styles.orderedItemName,
                                isVoided && { textDecorationLine: 'line-through', color: colors.textMuted },
                              ]}
                            >
                              • {oi.item_name || (oi.notes ? oi.notes.split(' (')[0] : `เมนู #${idx + 1}`)}
                              {isVoided ? ' (ยกเลิกแล้ว)' : ''}
                            </Text>
                            {oi.notes && !isVoided && (
                              <Text style={styles.orderedItemNote}>หมายเหตุ: {oi.notes}</Text>
                            )}
                          </View>
                          <Text style={styles.orderedItemQty}>x{oi.quantity}</Text>
                          <Text style={[styles.orderedItemPrice, isVoided && { textDecorationLine: 'line-through' }]}>
                            ฿{isVoided ? '0' : formatBaht(oi.price_per_item * oi.quantity)}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                );
              })}

              <View style={styles.divider} />

              <View style={styles.orderTotalRow}>
                <Text style={styles.orderTotalLabel}>
                  ยอดรวมค่าอาหาร ({activeOrders.length} รอบ):
                </Text>
                <Text style={[styles.orderTotalVal, (activeBillBreakdown.serviceCharge > 0 || activeBillBreakdown.vat > 0) && { fontSize: 15, color: colors.text }]}>
                  ฿{formatBaht(activeBillBreakdown.subtotal)}
                </Text>
              </View>

              {activeBillBreakdown.serviceCharge > 0 && (
                <View style={[styles.orderTotalRow, { marginTop: 6 }]}>
                  <Text style={{ fontSize: 13, color: colors.textSecondary }}>
                    ค่าบริการ Service Charge ({taxConfig.serviceChargeRate}%):
                  </Text>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
                    ฿{formatBaht(activeBillBreakdown.serviceCharge)}
                  </Text>
                </View>
              )}

              {activeBillBreakdown.vat > 0 && (
                <View style={[styles.orderTotalRow, { marginTop: 6 }]}>
                  <Text style={{ fontSize: 13, color: colors.textSecondary }}>
                    ภาษีมูลค่าเพิ่ม VAT ({taxConfig.vatRate}%):
                  </Text>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
                    ฿{formatBaht(activeBillBreakdown.vat)}
                  </Text>
                </View>
              )}

              {(activeBillBreakdown.serviceCharge > 0 || activeBillBreakdown.vat > 0) && (
                <View style={[styles.orderTotalRow, { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.borderLight }]}>
                  <Text style={styles.orderTotalLabel}>ยอดสุทธิโดยประมาณ:</Text>
                  <Text style={styles.orderTotalVal}>
                    ฿{formatBaht(activeBillBreakdown.grandTotal)}
                  </Text>
                </View>
              )}

              <View style={styles.payTipRow}>
                <Icon name="information-circle-outline" size={15} color={colors.textMuted} />
                <Text style={styles.payTipText}>
                  เมื่อทานเสร็จ สามารถเรียกพนักงานเพื่อเช็กบิลรวมทุกรอบ (เงินสด / สแกนพร้อมเพย์) ได้เลยครับ
                </Text>
              </View>

              {/* ปุ่มสั่งเพิ่ม */}
              <TouchableOpacity
                style={styles.btnAddMore}
                onPress={() => setActiveTab('menu')}
              >
                <Icon name="add-circle-outline" size={16} color={colors.primary} />
                <Text style={styles.btnAddMoreText}>สั่งอาหารหรือเครื่องดื่มเพิ่ม (ส่งใบใหม่เข้าครัว)</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.emptyOrderBox}>
              <View style={styles.emptyIconCircle}>
                <Icon name="receipt-outline" size={32} color={colors.textFaint} />
              </View>
              <Text style={styles.emptyOrderTitle}>โต๊ะนี้ยังไม่มีรายการสั่งอาหาร</Text>
              <Text style={styles.emptyOrderSub}>
                เลือกเมนูอาหารที่ต้องการแล้วกด "ส่งออเดอร์" ได้เลยครับ
              </Text>
              <TouchableOpacity
                style={styles.btnStartOrder}
                onPress={() => setActiveTab('menu')}
              >
                <Text style={styles.btnStartOrderText}>ดูเมนูอาหารเลย</Text>
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      )}

      {/* ========================================================= */}
      {/* MODAL: ตรวจสอบและระบุหมายเหตุพิเศษ (Review Cart Modal) */}
      {/* ========================================================= */}
      <Modal visible={reviewCartModalVisible} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.reviewModalCard}>
            <View style={styles.reviewModalHeader}>
              <Text style={styles.reviewModalTitle}>สรุปรายการสั่งอาหาร</Text>
              <Text style={styles.reviewModalSub}>{tableInfo.table_number}</Text>
            </View>

            <ScrollView style={{ maxHeight: 280, marginVertical: 10 }}>
              {cart.map((cItem) => {
                const cKey = cItem.cartKey || cItem.id;
                return (
                <View key={cKey} style={styles.reviewItemRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.reviewItemName}>{cItem.displayName || cItem.name}</Text>
                    <Text style={styles.reviewItemPrice}>฿{cItem.price} / จาน</Text>
                    {cItem.note ? (
                      <Text style={styles.reviewItemNote}>หมายเหตุ: {cItem.note}</Text>
                    ) : null}
                    <TouchableOpacity
                      style={styles.editNoteLinkRow}
                      onPress={() => {
                        setNoteModalItem(cItem);
                        setTempNoteText(cItem.note || '');
                      }}
                    >
                      <Icon name="create-outline" size={13} color={colors.primary} />
                      <Text style={styles.editNoteLink}>
                        {cItem.note ? 'แก้ไขหมายเหตุ' : 'เพิ่มหมายเหตุ (เผ็ดน้อย, ไม่ใส่ผัก)'}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.qtyControlRow}>
                    <TouchableOpacity
                      style={styles.qtyBtn}
                      onPress={() => handleUpdateCartQty(cKey, -1)}
                    >
                      <Icon name="remove" size={16} color={colors.textOnPrimary} />
                    </TouchableOpacity>
                    <Text style={[styles.qtyText, { marginHorizontal: 10 }]}>{cItem.qty}</Text>
                    <TouchableOpacity
                      style={[
                        styles.qtyBtn,
                        (getMenuQtyInCart(cart, cItem.menuId || cItem.id) >= MAX_QTY_PER_ITEM ||
                          totalCartCount >= MAX_TOTAL_QTY_PER_ORDER) && { opacity: 0.4 },
                      ]}
                      onPress={() => handleUpdateCartQty(cKey, 1)}
                    >
                      <Icon name="add" size={16} color={colors.textOnPrimary} />
                    </TouchableOpacity>
                  </View>
                </View>
                );
              })}
            </ScrollView>

            <View style={styles.divider} />

            <View style={styles.orderTotalRow}>
              <Text style={styles.orderTotalLabel}>ยอดรวมในครั้งนี้:</Text>
              <Text style={styles.orderTotalVal}>฿{formatBaht(cartTotalAmount)}</Text>
            </View>

            <View style={styles.modalActionRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setReviewCartModalVisible(false)}
              >
                <Text style={styles.modalCancelBtnText}>สั่งเพิ่มอีก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalSubmitBtn}
                disabled={submittingOrder}
                onPress={handleSubmitCustomerOrder}
              >
                {submittingOrder ? (
                  <ActivityIndicator color={colors.textOnPrimary} />
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Icon name="checkmark-circle-outline" size={16} color={colors.textOnPrimary} />
                    <Text style={styles.modalSubmitBtnText}>ยืนยันส่งเข้าครัว</Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* MODAL ย่อย: ใส่หมายเหตุพิเศษ */}
      <Modal visible={!!noteModalItem} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.noteModalCard}>
            <Text style={styles.noteModalTitle}>ระบุหมายเหตุ: {noteModalItem?.name}</Text>
            <TextInput
              style={styles.noteInput}
              placeholder="เช่น เผ็ดน้อย, หวาน 50%, ไม่ใส่ผัก..."
              placeholderTextColor={colors.textFaint}
              value={tempNoteText}
              onChangeText={setTempNoteText}
              autoFocus
            />
            <View style={styles.modalActionRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setNoteModalItem(null)}
              >
                <Text style={styles.modalCancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalSubmitBtn}
                onPress={handleSaveItemNote}
              >
                <Text style={styles.modalSubmitBtnText}>บันทึก</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <MenuOptionPickerModal
        visible={!!optionPickerMenu}
        menuItem={optionPickerMenu}
        maxQuantity={
          optionPickerMenu
            ? Math.max(
                1,
                Math.min(
                  MAX_QTY_PER_ITEM - getMenuQtyInCart(cart, optionPickerMenu.id),
                  MAX_TOTAL_QTY_PER_ORDER - totalCartCount
                )
              )
            : MAX_QTY_PER_ITEM
        }
        onClose={() => setOptionPickerMenu(null)}
        onConfirm={handleConfirmOptionPicker}
      />

      {/* MODAL: สะสมประวัติสมาชิกตอนสแกน QR โต๊ะ (กรอกเบอร์หรือข้ามไปสั่งเลย) */}
      <Modal
        visible={memberPromptVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setMemberPromptVisible(false);
          setMemberPromptDismissed(true);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.memberModalCard}>
            <View style={styles.memberModalIconWrap}>
              <Icon name="people-outline" size={28} color={colors.primary} />
            </View>
            <Text style={styles.memberModalTitle}>สะสมประวัติสมาชิก (ไม่บังคับ)</Text>
            <Text style={styles.memberModalSub}>
              กรอกเบอร์โทรศัพท์ 10 หลักเพื่อสะสมประวัติการทานกับทางร้าน {restaurantName} (ผูก 1 เบอร์ต่อโต๊ะ เพื่อนในโต๊ะไม่ต้องกรอกซ้ำ)
            </Text>

            <View style={styles.memberFieldWrap}>
              <Text style={styles.memberFieldLabel}>เบอร์โทรศัพท์มือถือ (10 หลัก)</Text>
              <TextInput
                style={styles.memberPhoneInput}
                placeholder="เช่น 0812345678"
                placeholderTextColor={colors.textFaint}
                keyboardType="phone-pad"
                maxLength={10}
                value={memberPhoneDraft}
                onChangeText={(txt) => setMemberPhoneDraft(txt.replace(/[^0-9]/g, '').slice(0, 10))}
                editable={!attachingMember}
              />
            </View>

            <TouchableOpacity
              style={[
                styles.memberSubmitBtn,
                (memberPhoneDraft.length !== 10 || attachingMember) && { opacity: 0.5 },
              ]}
              disabled={memberPhoneDraft.length !== 10 || attachingMember}
              onPress={handleAttachTableMember}
              activeOpacity={0.85}
            >
              {attachingMember ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Icon name="checkmark-circle-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.memberSubmitBtnText}>ยืนยันเบอร์สมาชิกและเริ่มสั่งอาหาร</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.memberSkipBtn}
              disabled={attachingMember}
              onPress={() => {
                setMemberPromptVisible(false);
                setMemberPromptDismissed(true);
              }}
              activeOpacity={0.8}
            >
              <Text style={styles.memberSkipBtnText}>สั่งอาหารเลย (ไม่สะสมสมาชิก)</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.bg },
  header: {
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tableBadge: { flexDirection: 'row', alignItems: 'center' },
  tableIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  tableName: { fontSize: fontSize.lg, fontWeight: '700', color: colors.text },
  tableSub: { fontSize: 11, color: colors.primary, fontWeight: '600' },

  tabToggleGroup: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm,
    padding: 3,
  },
  tabToggleBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
  },
  tabToggleBtnActive: {
    backgroundColor: colors.primary,
  },
  tabToggleText: { fontSize: fontSize.sm, color: colors.textSecondary, fontWeight: '600' },
  tabToggleTextActive: { color: colors.textOnPrimary, fontWeight: '700' },
  tabOrderBadge: {
    backgroundColor: colors.danger,
    borderRadius: 9,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
  },
  tabOrderBadgeText: { color: colors.textOnPrimary, fontSize: 10, fontWeight: '700' },

  activeBillBanner: {
    backgroundColor: colors.warningSoft,
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: colors.warningBorder,
  },
  activeBillRow: { flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 8 },
  activeBillBannerText: { fontSize: fontSize.sm, color: colors.warning, fontWeight: '600', marginLeft: 6, flex: 1 },
  activeBillBannerLink: { fontSize: fontSize.sm, color: colors.warning, fontWeight: '700' },

  searchAndCatBox: {
    backgroundColor: colors.surface,
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  searchInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    height: 40,
    backgroundColor: colors.bg,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: fontSize.sm + 1,
    color: colors.text,
    marginLeft: 8,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  catChip: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.pill,
  },
  catChipActive: { backgroundColor: colors.primary },
  catChipText: { fontSize: fontSize.sm, color: colors.textSecondary, fontWeight: '600' },
  catChipTextActive: { color: colors.textOnPrimary, fontWeight: '700' },

  menuGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  menuCard: {
    width: '48%',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    ...shadow.card,
  },
  menuImg: { width: '100%', height: 110 },
  menuImgPlaceholder: {
    width: '100%',
    height: 110,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuCardContent: { padding: 10 },
  menuTitle: { fontSize: fontSize.sm + 1, fontWeight: '700', color: colors.text },
  menuPrice: { fontSize: fontSize.sm + 1, fontWeight: '700', color: colors.primary, marginVertical: 4 },
  btnAdd: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.primarySoft,
    paddingVertical: 6,
    borderRadius: 6,
    marginTop: 4,
  },
  btnAddText: { color: colors.primary, fontSize: fontSize.sm, fontWeight: '700', marginLeft: 3 },
  qtyControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  qtyBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyText: { fontSize: fontSize.md, fontWeight: '700', color: colors.text },

  floatingCartBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.dark,
    padding: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  floatingCartCount: { fontSize: fontSize.sm, color: colors.primaryBorder },
  floatingCartTotal: { fontSize: 18, fontWeight: '700', color: colors.textOnPrimary },
  btnOpenReview: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: radius.sm,
  },
  btnOpenReviewText: { color: colors.textOnPrimary, fontSize: fontSize.sm + 1, fontWeight: '700', marginLeft: 6 },

  // My Order Tab
  myOrderHeader: { marginBottom: 14 },
  myOrderTitle: { fontSize: fontSize.lg, fontWeight: '700', color: colors.text },
  myOrderSub: { fontSize: fontSize.sm, color: colors.textMuted, marginTop: 2 },
  activeOrderCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.card,
  },
  roundSectionBox: { paddingVertical: 2 },
  roundHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  roundStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  roundStatusPillText: {
    fontSize: 11,
    fontWeight: '700',
    marginLeft: 4,
  },
  orderedItemsTitle: { fontSize: fontSize.sm + 1, fontWeight: '700', color: colors.textSecondary },
  orderedItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  orderedItemName: { fontSize: fontSize.sm + 1, color: colors.text, fontWeight: '500' },
  orderedItemNote: { fontSize: 11, color: colors.danger, fontStyle: 'italic', marginTop: 1 },
  orderedItemQty: { fontSize: fontSize.sm + 1, fontWeight: '700', color: colors.primary, width: 36, textAlign: 'center' },
  orderedItemPrice: { fontSize: fontSize.sm + 1, fontWeight: '600', color: colors.text },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 12 },
  orderTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  orderTotalLabel: { fontSize: fontSize.md, fontWeight: '700', color: colors.text },
  orderTotalVal: { fontSize: 18, fontWeight: '700', color: colors.primary },
  payTipRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 14 },
  payTipText: { fontSize: 11, color: colors.textMuted, textAlign: 'center', marginLeft: 4 },
  btnAddMore: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.primarySoft,
    paddingVertical: 12,
    borderRadius: radius.sm,
    marginTop: 14,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  btnAddMoreText: { color: colors.primary, fontSize: fontSize.sm + 1, fontWeight: '700', marginLeft: 6 },

  emptyOrderBox: { padding: 40, alignItems: 'center' },
  emptyOrderTitle: { fontSize: fontSize.lg, fontWeight: '700', color: colors.textSecondary, marginTop: 10 },
  emptyOrderSub: { fontSize: fontSize.sm, color: colors.textFaint, textAlign: 'center', marginTop: 4 },
  btnStartOrder: {
    backgroundColor: colors.primary,
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: radius.sm,
    marginTop: 16,
  },
  btnStartOrderText: { color: colors.textOnPrimary, fontSize: fontSize.sm + 1, fontWeight: '700' },

  // Modals
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(17,24,39,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
  },
  reviewModalCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: 18,
  },
  reviewModalHeader: { alignItems: 'center', marginBottom: 8 },
  reviewModalTitle: { fontSize: fontSize.lg, fontWeight: '700', color: colors.text },
  reviewModalSub: { fontSize: fontSize.sm, color: colors.primary, fontWeight: '700', marginTop: 2 },
  reviewItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  reviewItemName: { fontSize: fontSize.sm + 1, fontWeight: '700', color: colors.text },
  reviewItemPrice: { fontSize: 11, color: colors.textMuted },
  reviewItemNote: { fontSize: 11, color: colors.danger, fontStyle: 'italic', marginTop: 2 },
  editNoteLinkRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  editNoteLink: { fontSize: 11, color: colors.primary, fontWeight: '600', marginLeft: 3 },
  modalActionRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  modalCancelBtn: {
    flex: 1,
    backgroundColor: colors.surfaceMuted,
    paddingVertical: 12,
    borderRadius: radius.sm,
    alignItems: 'center',
  },
  modalCancelBtnText: { color: colors.textSecondary, fontSize: fontSize.sm + 1, fontWeight: '700' },
  modalSubmitBtn: {
    flex: 2,
    backgroundColor: colors.primary,
    paddingVertical: 12,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSubmitBtnText: { color: colors.textOnPrimary, fontSize: fontSize.sm + 1, fontWeight: '700', marginLeft: 4 },

  noteModalCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: 18,
  },
  noteModalTitle: { fontSize: fontSize.md, fontWeight: '700', color: colors.text, marginBottom: 12 },
  noteInput: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    padding: 10,
    fontSize: fontSize.sm + 1,
    color: colors.text,
    marginBottom: 8,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },

  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.xl, backgroundColor: colors.bg },
  loadingText: { marginTop: 12, fontSize: fontSize.sm + 1, color: colors.textMuted },
  errorIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.warningSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  errorTitle: { fontSize: 18, fontWeight: '700', color: colors.text, marginTop: 4 },
  errorSubtitle: { fontSize: fontSize.sm, color: colors.textMuted, textAlign: 'center', marginTop: 4 },
  btnBackHome: {
    marginTop: 16,
    backgroundColor: colors.primary,
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: radius.sm,
  },
  btnBackHomeText: { color: colors.textOnPrimary, fontSize: fontSize.sm + 1, fontWeight: '700' },
  emptyBox: { padding: 40, alignItems: 'center' },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: colors.textSecondary, marginTop: 4 },
  emptySub: { fontSize: fontSize.sm, color: colors.textFaint, textAlign: 'center', marginTop: 4 },

  // Closed Session / Kicked Out Screen Styles
  closedSessionContainer: {
    flex: 1,
    backgroundColor: colors.primarySoft,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
  },
  closedSessionCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: 28,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    ...shadow.raised,
  },
  closedIconCircle: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: colors.successSoft,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  closedStatusPill: {
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: radius.pill,
    marginBottom: 12,
  },
  closedStatusPillText: {
    color: colors.textOnPrimary,
    fontSize: fontSize.sm,
    fontWeight: '700',
  },
  closedTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.primaryDeep,
    textAlign: 'center',
  },
  closedStoreName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textSecondary,
    marginTop: 4,
  },
  closedTableSub: {
    fontSize: fontSize.sm + 1,
    color: colors.textMuted,
    marginTop: 2,
    marginBottom: 18,
  },
  closedSummaryBox: {
    width: '100%',
    backgroundColor: colors.bg,
    borderRadius: radius.md,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 18,
  },
  closedSummaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  closedSummaryLabel: {
    fontSize: fontSize.md,
    fontWeight: '700',
    color: colors.text,
  },
  closedSummaryAmount: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.primary,
  },
  closedSummarySubLabel: {
    fontSize: fontSize.sm,
    color: colors.textMuted,
  },
  closedSummarySubVal: {
    fontSize: fontSize.sm,
    fontWeight: '600',
    color: colors.textSecondary,
    marginLeft: 4,
  },
  closedLockNotice: {
    width: '100%',
    backgroundColor: colors.warningSoft,
    borderRadius: radius.md,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.warningBorder,
  },
  closedLockHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  closedLockText: {
    flex: 1,
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.warning,
    lineHeight: 18,
    marginLeft: 6,
  },
  closedLockSubText: {
    fontSize: 11,
    color: colors.warning,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 16,
  },
  countdownPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 12,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  countdownPillText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  headerMemberPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 2,
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  headerMemberPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  headerMemberAddLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 2,
  },
  headerMemberAddText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  memberModalCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    alignItems: 'center',
    ...shadow.md,
  },
  memberModalIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  memberModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
  },
  memberModalSub: {
    fontSize: 12.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: 5,
    marginBottom: 16,
  },
  memberFieldWrap: {
    width: '100%',
    marginBottom: 14,
  },
  memberFieldLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 6,
  },
  memberPhoneInput: {
    width: '100%',
    height: 46,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    backgroundColor: colors.surfaceSubtle,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  memberSubmitBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 46,
    borderRadius: 12,
    backgroundColor: colors.primary,
    marginBottom: 10,
  },
  memberSubmitBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  memberSkipBtn: {
    width: '100%',
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberSkipBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  closedReceiptItemsWrap: {
    marginBottom: 8,
  },
  closedReceiptHeading: {
    fontSize: 12.5,
    fontWeight: '800',
    color: colors.text,
    marginBottom: 8,
  },
  closedReceiptItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 4,
    gap: 6,
  },
  closedReceiptItemName: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.text,
  },
  closedReceiptItemNote: {
    fontSize: 11,
    color: colors.textMuted,
  },
  closedReceiptItemQty: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    minWidth: 26,
    textAlign: 'center',
  },
  closedReceiptItemPrice: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text,
    minWidth: 50,
    textAlign: 'right',
  },
  closedReceiptDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginTop: 8,
  },
  closedSaveReceiptBtn: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  closedSaveReceiptBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  countdownRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 12,
  },
  countdownPauseBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
  },
  countdownPauseBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
  },
});
