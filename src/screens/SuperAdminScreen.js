// src/screens/SuperAdminScreen.js
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  StatusBar,
  ActivityIndicator,
  Alert,
  Platform,
  Modal,
  Image,
  Linking,
  useWindowDimensions,
} from 'react-native';
import { supabase } from '../lib/supabase';
import Icon from '../theme/Icon';
import { colors, spacing, radius, fontSize, shadow } from '../theme';

export default function SuperAdminScreen({ session, onExitAdminMode, onLogout }) {
  const { width: windowWidth } = useWindowDimensions();
  const isMobile = windowWidth < 680;
  const currentUserId = session?.user?.id;
  const currentUserEmail = session?.user?.email || '-';

  const isMountedRef = useRef(true);
  const isActionLockedRef = useRef(false);

  const [checkingRole, setCheckingRole] = useState(true);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [loadingData, setLoadingData] = useState(false);

  // แท็บหลัก: 'stores' | 'chat' | 'archive'
  const [activeTab, setActiveTab] = useState('stores');

  // ระบบสำรองและล้างบิลเก่ากว่า 6 เดือน (Data Retention & Archiving)
  const [archivePreview, setArchivePreview] = useState(null);
  const [archiveLogs, setArchiveLogs] = useState([]);
  const [loadingArchive, setLoadingArchive] = useState(false);
  const [runningArchive, setRunningArchive] = useState(false);
  const [downloadingLogId, setDownloadingLogId] = useState(null);

  // ข้อมูลระบบ
  const [stores, setStores] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [tableCountMap, setTableCountMap] = useState({});
  const [menuCountMap, setMenuCountMap] = useState({});
  const [storeRevenueMap, setStoreRevenueMap] = useState({});
  const [aiUsageMap, setAiUsageMap] = useState({});

  // กล่องแชทจากเจ้าของร้านและพนักงาน
  const [chatThreads, setChatThreads] = useState([]);
  const [chatRoleFilter, setChatRoleFilter] = useState('all'); // 'all' | 'owner' | 'staff'
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [selectedThreadId, setSelectedThreadId] = useState(null);
  const [threadMessages, setThreadMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [adminReplyDraft, setAdminReplyDraft] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const selectedThreadIdRef = useRef(null);
  const chatScrollRef = useRef(null);

  // ตัวกรองและค้นหา
  const [searchQuery, setSearchQuery] = useState('');
  const [storeStatusFilter, setStoreStatusFilter] = useState('all'); // 'all' | 'pending' | 'active' | 'suspended'

  // Modal ระบุเหตุผลระงับร้าน
  const [suspendModalStore, setSuspendModalStore] = useState(null);
  const [suspendReasonInput, setSuspendReasonInput] = useState('');
  const [savingSuspend, setSavingSuspend] = useState(false);

  // Modal ปรับโควตาสแกน AI รายร้าน
  const [quotaModalStore, setQuotaModalStore] = useState(null);
  const [quotaLimitInput, setQuotaLimitInput] = useState('10');
  const [savingQuota, setSavingQuota] = useState(false);

  // Modal เพิ่ม/แก้ไขสมาชิกกลาง
  const [customerModalVisible, setCustomerModalVisible] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [custPhone, setCustPhone] = useState('');
  const [custName, setCustName] = useState('');
  const [savingCustomer, setSavingCustomer] = useState(false);

  // Custom Popup Modals (แทน alert / window.confirm ของเบราว์เซอร์)
  const [noticeModal, setNoticeModal] = useState({
    visible: false,
    title: '',
    message: '',
    type: 'info',
  });
  const [confirmModal, setConfirmModal] = useState({
    visible: false,
    title: '',
    message: '',
    confirmLabel: 'ยืนยัน',
    tone: 'primary', // 'primary' | 'warning' | 'danger'
    requireDeleteText: false,
    onConfirm: null,
  });
  const [confirmInputText, setConfirmInputText] = useState('');
  const [confirmProcessing, setConfirmProcessing] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState(null);

  useEffect(() => {
    isMountedRef.current = true;
    verifySuperAdminAndLoad();

    const channel = supabase
      .channel('super-admin-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'restaurants' },
        () => {
          if (isMountedRef.current) fetchAllPlatformData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        () => {
          if (isMountedRef.current) fetchAllPlatformData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'support_chat_threads' },
        () => {
          if (isMountedRef.current) fetchChatThreads();
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'support_chat_messages' },
        (payload) => {
          if (!isMountedRef.current) return;
          fetchChatThreads();
          const newMsg = payload?.new;
          if (newMsg && selectedThreadIdRef.current && newMsg.thread_id === selectedThreadIdRef.current) {
            setThreadMessages((prev) =>
              prev.some((m) => m.id === newMsg.id) ? prev : [...prev, newMsg]
            );
            supabase.rpc('admin_mark_thread_read', { p_thread_id: newMsg.thread_id }).catch(() => {});
          }
        }
      )
      .subscribe();

    return () => {
      isMountedRef.current = false;
      supabase.removeChannel(channel);
    };
  }, [currentUserId]);

  const showNotice = (title, msg) => {
    let type = 'info';
    if (title.includes('สำเร็จ')) {
      type = 'success';
    } else if (
      title.includes('ผิดพลาด') ||
      title.includes('ไม่ถูกต้อง') ||
      title.includes('ไม่สามารถ')
    ) {
      type = 'error';
    } else {
      type = 'warning';
    }
    setNoticeModal({
      visible: true,
      title,
      message: msg,
      type,
    });
  };

  const confirmAction = (title, msg, onConfirm, options = {}) => {
    const isDanger = Boolean(options.requireDeleteText || options.tone === 'danger');
    const isWarning = Boolean(
      !isDanger && (options.tone === 'warning' || title.includes('ระงับ'))
    );
    setConfirmInputText('');
    setConfirmModal({
      visible: true,
      title,
      message: msg,
      confirmLabel:
        options.confirmLabel || (isDanger ? 'ยืนยันการลบถาวร' : 'ยืนยัน'),
      tone: isDanger ? 'danger' : isWarning ? 'warning' : 'primary',
      requireDeleteText: Boolean(options.requireDeleteText),
      onConfirm,
    });
  };

  const handleConfirmModalSubmit = async () => {
    if (confirmProcessing) return;
    if (
      confirmModal.requireDeleteText &&
      confirmInputText.trim().toLowerCase() !== 'delete'
    ) {
      return;
    }
    const fn = confirmModal.onConfirm;
    setConfirmProcessing(true);
    try {
      setConfirmModal((prev) => ({ ...prev, visible: false }));
      setConfirmInputText('');
      if (fn) await fn();
    } finally {
      if (isMountedRef.current) setConfirmProcessing(false);
    }
  };

  const formatPhone = (raw) => {
    const clean = (raw || '').replace(/[^0-9]/g, '');
    if (clean.length === 10) {
      return `${clean.slice(0, 3)}-${clean.slice(3, 6)}-${clean.slice(6)}`;
    }
    return clean || '-';
  };

  const parseStoreVerification = (store) => {
    const rawEmail = store?.owner_email || '';
    if (rawEmail.includes('|||')) {
      const parts = rawEmail.split('|||').map((s) => s.trim());
      return {
        email: parts[0] || '',
        fullName: store?.owner_full_name || parts[1] || '',
        phone: store?.owner_phone || parts[2] || '',
        address: store?.store_address || parts[3] || '',
      };
    }
    return {
      email: rawEmail,
      fullName: store?.owner_full_name || '',
      phone: store?.owner_phone || '',
      address: store?.store_address || '',
    };
  };

  const verifySuperAdminAndLoad = async () => {
    if (!currentUserId) {
      if (isMountedRef.current) {
        setIsAuthorized(false);
        setCheckingRole(false);
      }
      return;
    }

    try {
      setCheckingRole(true);
      const { data, error } = await supabase
        .from('profiles')
        .select('id, email, role')
        .eq('id', currentUserId)
        .maybeSingle();

      if (error) throw error;

      const authorized = data?.role === 'super_admin';
      if (isMountedRef.current) {
        setIsAuthorized(authorized);
        setCheckingRole(false);
      }

      if (authorized) {
        await fetchAllPlatformData();
      }
    } catch (err) {
      if (isMountedRef.current) {
        setIsAuthorized(false);
        setCheckingRole(false);
      }
    }
  };

  const fetchAllPlatformData = async () => {
    try {
      if (isMountedRef.current) setLoadingData(true);

      const nowBkk = new Date(Date.now() + 7 * 60 * 60 * 1000);
      const currentMonthKey = `${nowBkk.getUTCFullYear()}-${String(nowBkk.getUTCMonth() + 1).padStart(2, '0')}`;

      const [restRes, profRes, custRes, tblRes, menuRes, paidOrdRes, aiUsageRes, threadsRes] = await Promise.all([
        supabase.from('restaurants').select('*').order('created_at', { ascending: false }),
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('customers').select('*').order('total_spent', { ascending: false }),
        supabase.from('tables').select('id, restaurant_id'),
        supabase.from('menu_items').select('id, restaurant_id'),
        supabase
          .from('orders')
          .select('restaurant_id, total_amount')
          .eq('status', 'paid'),
        supabase
          .from('ai_menu_scan_usage')
          .select('restaurant_id, scan_count')
          .eq('month_key', currentMonthKey),
        supabase
          .from('support_chat_threads')
          .select('*')
          .order('last_message_at', { ascending: false }),
      ]);

      if (restRes.error) throw restRes.error;
      if (profRes.error) throw profRes.error;
      if (custRes.error) throw custRes.error;

      // นับโควตา AI ที่ใช้ไปในเดือนนี้ต่อร้าน
      const aMap = {};
      (aiUsageRes?.data || []).forEach((row) => {
        if (row.restaurant_id) aMap[row.restaurant_id] = Number(row.scan_count) || 0;
      });

      // นับจำนวนโต๊ะต่อร้าน
      const tMap = {};
      (tblRes.data || []).forEach((t) => {
        const rid = t.restaurant_id;
        if (rid) tMap[rid] = (tMap[rid] || 0) + 1;
      });

      // นับจำนวนเมนูอาหารต่อร้าน
      const mMap = {};
      (menuRes.data || []).forEach((m) => {
        const rid = m.restaurant_id;
        if (rid) mMap[rid] = (mMap[rid] || 0) + 1;
      });

      // สรุปยอดขายและจำนวนบิลที่ชำระแล้วต่อร้าน
      const revMap = {};
      (paidOrdRes.data || []).forEach((ord) => {
        const rid = ord.restaurant_id;
        const amt = Number(ord.total_amount) || 0;
        if (!rid || amt <= 0) return;
        if (!revMap[rid]) {
          revMap[rid] = { revenue: 0, orderCount: 0 };
        }
        revMap[rid].revenue += amt;
        revMap[rid].orderCount += 1;
      });

      if (isMountedRef.current) {
        setStores(restRes.data || []);
        setProfiles(profRes.data || []);
        setCustomers(custRes.data || []);
        setTableCountMap(tMap);
        setMenuCountMap(mMap);
        setStoreRevenueMap(revMap);
        setAiUsageMap(aMap);
        if (!threadsRes?.error && Array.isArray(threadsRes?.data)) {
          setChatThreads(threadsRes.data);
        }
      }
    } catch (err) {
      if (isMountedRef.current) {
        showNotice('เกิดข้อผิดพลาด', 'ไม่สามารถโหลดข้อมูลระบบกลางได้: ' + err.message);
      }
    } finally {
      if (isMountedRef.current) {
        setLoadingData(false);
      }
    }
  };

  // สถิติภาพรวมทั้งแพลตฟอร์ม
  const platformStats = useMemo(() => {
    const totalStores = stores.length;
    const pendingStores = stores.filter((s) => s.status === 'pending').length;
    const activeStores = stores.filter((s) => (s.status || 'active') === 'active').length;
    const suspendedStores = stores.filter((s) => s.status === 'suspended').length;
    const totalOwners = profiles.length;
    const totalMembers = customers.length;

    let totalRevenue = 0;
    let totalPaidOrders = 0;
    Object.values(storeRevenueMap).forEach((v) => {
      totalRevenue += v.revenue;
      totalPaidOrders += 1 * v.orderCount;
    });

    return {
      totalStores,
      pendingStores,
      activeStores,
      suspendedStores,
      totalOwners,
      totalMembers,
      totalRevenue,
      totalPaidOrders,
    };
  }, [stores, profiles, customers, storeRevenueMap]);

  // -------------------------------------------------------------
  // Actions: จัดการร้านค้า (Approve / Suspend / Activate / Delete)
  // -------------------------------------------------------------
  const handleApproveStore = (storeItem) => {
    if (isActionLockedRef.current) return;
    const vInfo = parseStoreVerification(storeItem);
    confirmAction(
      'ยืนยันการอนุมัติเปิดร้านค้า',
      `ตรวจสอบข้อมูลของร้าน "${storeItem.name}" (ผู้ดูแล: ${vInfo.fullName || vInfo.email || '-'}) เรียบร้อยแล้ว และต้องการอนุมัติให้เปิดใช้งานร้านค้าใช่หรือไม่?`,
      async () => {
        try {
          isActionLockedRef.current = true;
          const { error } = await supabase
            .from('restaurants')
            .update({ status: 'active' })
            .eq('id', storeItem.id);

          if (error) throw error;
          await fetchAllPlatformData();
          showNotice('อนุมัติสำเร็จ', `อนุมัติให้ร้าน "${storeItem.name}" เปิดใช้งานระบบเรียบร้อยแล้ว`);
        } catch (err) {
          showNotice('เกิดข้อผิดพลาด', err.message);
        } finally {
          isActionLockedRef.current = false;
        }
      }
    );
  };
  const handleToggleStoreStatus = async (storeItem) => {
    if (isActionLockedRef.current) return;
    const currentStatus = storeItem.status || 'active';

    // หากกำลังจะระงับร้าน -> เปิด Modal ให้ระบุเหตุผลที่ชัดเจน
    if (currentStatus === 'active') {
      setSuspendModalStore(storeItem);
      setSuspendReasonInput(storeItem.suspend_reason || '');
      return;
    }

    // หากกำลังจะเปิดใช้งานร้านอีกครั้ง -> ยืนยันแล้วล้าง suspend_reason
    confirmAction(
      'ยืนยันเปิดใช้งานปกติ',
      `คุณต้องการปลดระงับและเปิดใช้งานร้าน "${storeItem.name}" ตามปกติใช่หรือไม่?`,
      async () => {
        try {
          isActionLockedRef.current = true;
          const { error } = await supabase
            .from('restaurants')
            .update({ status: 'active', suspend_reason: null })
            .eq('id', storeItem.id);

          if (error) throw error;
          await fetchAllPlatformData();
          showNotice('สำเร็จ', `เปิดใช้งานร้าน "${storeItem.name}" ตามปกติเรียบร้อยแล้ว`);
        } catch (err) {
          showNotice('เกิดข้อผิดพลาด', err.message);
        } finally {
          isActionLockedRef.current = false;
        }
      }
    );
  };

  const handleConfirmSuspendStore = async () => {
    if (!suspendModalStore || savingSuspend) return;
    const cleanReason = suspendReasonInput.trim();
    if (!cleanReason) {
      showNotice('กรุณาระบุเหตุผล', 'กรุณาระบุเหตุผลในการระงับร้าน เพื่อให้เจ้าของร้านทราบและดำเนินการแก้ไขได้');
      return;
    }
    try {
      setSavingSuspend(true);
      const { error } = await supabase
        .from('restaurants')
        .update({ status: 'suspended', suspend_reason: cleanReason })
        .eq('id', suspendModalStore.id);

      if (error) throw error;
      const storeName = suspendModalStore.name;
      if (isMountedRef.current) {
        setSuspendModalStore(null);
        setSuspendReasonInput('');
      }
      await fetchAllPlatformData();
      showNotice('ระงับร้านสำเร็จ', `ระงับการใช้งานร้าน "${storeName}" เรียบร้อยแล้ว`);
    } catch (err) {
      showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถระงับร้านได้');
    } finally {
      if (isMountedRef.current) setSavingSuspend(false);
    }
  };

  const handleOpenQuotaModal = (storeItem) => {
    setQuotaModalStore(storeItem);
    setQuotaLimitInput(String(storeItem.ai_scan_monthly_limit ?? 10));
  };

  const handleSaveAiQuota = async (resetUsage = false) => {
    if (!quotaModalStore || savingQuota) return;
    const parsedLimit = parseInt(String(quotaLimitInput).replace(/[^0-9]/g, ''), 10);
    if (Number.isNaN(parsedLimit) || parsedLimit < 0 || parsedLimit > 1000) {
      showNotice('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุโควตา AI รายเดือนเป็นตัวเลขระหว่าง 0–1000 ครั้ง');
      return;
    }
    try {
      setSavingQuota(true);
      const { data, error } = await supabase.rpc('admin_manage_ai_scan_quota', {
        p_restaurant_id: quotaModalStore.id,
        p_monthly_limit: parsedLimit,
        p_reset_usage: resetUsage,
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error || 'ไม่สามารถอัปเดตโควตา AI ได้');
      const storeName = quotaModalStore.name;
      if (isMountedRef.current) setQuotaModalStore(null);
      await fetchAllPlatformData();
      showNotice(
        'อัปเดตโควตา AI สำเร็จ',
        resetUsage
          ? `ตั้งโควตาร้าน "${storeName}" เป็น ${parsedLimit} ครั้ง/เดือน และรีเซ็ตยอดใช้เดือนนี้เป็น 0 แล้ว`
          : `ตั้งโควตาสแกน AI ร้าน "${storeName}" เป็น ${parsedLimit} ครั้ง/เดือน เรียบร้อยแล้ว`
      );
    } catch (err) {
      showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถปรับโควตา AI ได้');
    } finally {
      if (isMountedRef.current) setSavingQuota(false);
    }
  };

  const handleResetStoreCode = (storeItem) => {
    if (isActionLockedRef.current) return;
    confirmAction(
      'ยืนยันรีเซ็ตรหัสร้าน (Store Code)',
      `ต้องการสุ่มรหัสร้านใหม่ให้ร้าน "${storeItem.name}" (รหัสเดิม: ${storeItem.store_code || '-'}) ใช่หรือไม่?\n\nพนักงานจะต้องใช้รหัสร้านใหม่ในการเข้าสู่ระบบครั้งถัดไป`,
      async () => {
        try {
          isActionLockedRef.current = true;
          const { data, error } = await supabase.rpc('admin_reset_store_code', {
            p_restaurant_id: storeItem.id,
          });
          if (error) throw error;
          if (!data?.ok) throw new Error(data?.error || 'ไม่สามารถรีเซ็ตรหัสร้านได้');
          await fetchAllPlatformData();
          showNotice(
            'รีเซ็ตรหัสร้านสำเร็จ',
            `รหัสร้านใหม่ของ "${storeItem.name}" คือ ${data.store_code}`
          );
        } catch (err) {
          showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถรีเซ็ตรหัสร้านได้');
        } finally {
          isActionLockedRef.current = false;
        }
      },
      { tone: 'warning', confirmLabel: 'ยืนยันรีเซ็ตรหัสร้าน' }
    );
  };

  const handleDeleteStore = (storeItem) => {
    if (isActionLockedRef.current) return;
    confirmAction(
      'ยืนยันการลบร้านค้าถาวร',
      `คุณต้องการลบร้าน "${storeItem.name}" และข้อมูลที่เกี่ยวข้องทั้งหมดใช่หรือไม่? การกระทำนี้ไม่สามารถกู้คืนได้`,
      async () => {
        try {
          isActionLockedRef.current = true;
          const { error } = await supabase.from('restaurants').delete().eq('id', storeItem.id);
          if (error) throw error;
          await fetchAllPlatformData();
          showNotice('สำเร็จ', `ลบร้าน "${storeItem.name}" เรียบร้อยแล้ว`);
        } catch (err) {
          showNotice('เกิดข้อผิดพลาด', err.message);
        } finally {
          isActionLockedRef.current = false;
        }
      },
      { requireDeleteText: true, tone: 'danger', confirmLabel: 'ลบร้านค้าถาวร' }
    );
  };

  // -------------------------------------------------------------
  // Actions: จัดการบัญชี Owner & สิทธิ์แอดมิน
  // -------------------------------------------------------------
  const handleSetAllOwnerStoresStatus = (ownerProfile, targetStatus) => {
    if (isActionLockedRef.current) return;
    const actionLabel = targetStatus === 'suspended' ? 'ระงับทุกร้านค้า' : 'เปิดใช้งานทุกร้านค้า';

    confirmAction(
      `ยืนยัน${actionLabel}`,
      `ต้องการ${actionLabel}ของบัญชี "${ownerProfile.email}" ใช่หรือไม่?`,
      async () => {
        try {
          isActionLockedRef.current = true;
          const { error } = await supabase
            .from('restaurants')
            .update({ status: targetStatus })
            .eq('owner_id', ownerProfile.id);

          if (error) throw error;
          await fetchAllPlatformData();
          showNotice('สำเร็จ', `${actionLabel}ของ ${ownerProfile.email} เรียบร้อยแล้ว`);
        } catch (err) {
          showNotice('เกิดข้อผิดพลาด', err.message);
        } finally {
          isActionLockedRef.current = false;
        }
      }
    );
  };

  const handleToggleUserRole = (ownerProfile) => {
    if (isActionLockedRef.current) return;
    if (ownerProfile.id === currentUserId) {
      showNotice('ไม่สามารถดำเนินการได้', 'คุณไม่สามารถถอดสิทธิ์ Super Admin ของบัญชีที่คุณกำลังใช้งานอยู่ได้');
      return;
    }

    const nextRole = ownerProfile.role === 'super_admin' ? 'owner' : 'super_admin';
    const roleLabel = nextRole === 'super_admin' ? 'Super Admin (ผู้ดูแลระบบสูงสุด)' : 'Owner (เจ้าของร้านทั่วไป)';

    confirmAction(
      'ยืนยันการเปลี่ยนสิทธิ์',
      `ต้องการเปลี่ยนสิทธิ์ของ "${ownerProfile.email}" เป็น "${roleLabel}" ใช่หรือไม่?`,
      async () => {
        try {
          isActionLockedRef.current = true;
          const { error } = await supabase
            .from('profiles')
            .update({ role: nextRole, updated_at: new Date().toISOString() })
            .eq('id', ownerProfile.id);

          if (error) throw error;
          await fetchAllPlatformData();
          showNotice('สำเร็จ', `อัปเดตสิทธิ์ของ ${ownerProfile.email} เรียบร้อยแล้ว`);
        } catch (err) {
          showNotice('เกิดข้อผิดพลาด', err.message);
        } finally {
          isActionLockedRef.current = false;
        }
      }
    );
  };

  // -------------------------------------------------------------
  // Actions: จัดการสมาชิกกลาง (Global Members)
  // -------------------------------------------------------------
  const handleOpenCustomerModal = (cust = null) => {
    setEditingCustomer(cust);
    setCustPhone(cust?.phone || '');
    setCustName(cust?.name || '');
    setCustomerModalVisible(true);
  };

  const handleSaveCustomer = async () => {
    if (isActionLockedRef.current) return;
    const cleanPhone = custPhone.replace(/[^0-9]/g, '');
    if (cleanPhone.length !== 10 || !cleanPhone.startsWith('0')) {
      showNotice('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุเบอร์โทรศัพท์ 10 หลัก (ขึ้นต้นด้วย 0)');
      return;
    }
    const cleanName = custName.trim() || 'ลูกค้าสมาชิก';

    try {
      isActionLockedRef.current = true;
      if (isMountedRef.current) setSavingCustomer(true);

      if (editingCustomer) {
        const { error } = await supabase
          .from('customers')
          .update({ phone: cleanPhone, name: cleanName })
          .eq('id', editingCustomer.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('customers')
          .insert([{ phone: cleanPhone, name: cleanName }]);
        if (error) throw error;
      }

      if (isMountedRef.current) {
        setCustomerModalVisible(false);
      }
      await fetchAllPlatformData();
      showNotice('สำเร็จ', 'บันทึกข้อมูลสมาชิกเรียบร้อยแล้ว');
    } catch (err) {
      showNotice('เกิดข้อผิดพลาด', err.message);
    } finally {
      isActionLockedRef.current = false;
      if (isMountedRef.current) setSavingCustomer(false);
    }
  };

  const handleDeleteCustomer = (cust) => {
    if (isActionLockedRef.current) return;
    confirmAction(
      'ยืนยันการลบสมาชิก',
      `ต้องการลบสมาชิก "${cust.name}" (${formatPhone(cust.phone)}) ออกจากระบบกลางใช่หรือไม่?`,
      async () => {
        try {
          isActionLockedRef.current = true;
          const { error } = await supabase.from('customers').delete().eq('id', cust.id);
          if (error) throw error;
          await fetchAllPlatformData();
          showNotice('สำเร็จ', 'ลบข้อมูลสมาชิกเรียบร้อยแล้ว');
        } catch (err) {
          showNotice('เกิดข้อผิดพลาด', err.message);
        } finally {
          isActionLockedRef.current = false;
        }
      },
      { requireDeleteText: true, tone: 'danger', confirmLabel: 'ลบสมาชิกถาวร' }
    );
  };

  // -------------------------------------------------------------
  // Actions: กล่องแชทฝั่งแอดมิน (เจ้าของร้าน & พนักงาน)
  // -------------------------------------------------------------
  const fetchChatThreads = async () => {
    try {
      const { data, error } = await supabase
        .from('support_chat_threads')
        .select('*')
        .order('last_message_at', { ascending: false });
      if (!error && isMountedRef.current) {
        setChatThreads(data || []);
      }
    } catch (err) {
      console.warn('fetchChatThreads warning:', err);
    }
  };

  const handleSelectThread = async (thread) => {
    if (!thread?.id) return;
    setSelectedThreadId(thread.id);
    selectedThreadIdRef.current = thread.id;
    setAdminReplyDraft('');
    try {
      setLoadingMessages(true);
      const { data, error } = await supabase
        .from('support_chat_messages')
        .select('*')
        .eq('thread_id', thread.id)
        .order('created_at', { ascending: true });
      if (error) throw error;
      if (isMountedRef.current) {
        setThreadMessages(data || []);
      }
      if ((thread.unread_by_admin || 0) > 0) {
        await supabase.rpc('admin_mark_thread_read', { p_thread_id: thread.id });
        if (isMountedRef.current) {
          setChatThreads((prev) =>
            prev.map((t) => (t.id === thread.id ? { ...t, unread_by_admin: 0 } : t))
          );
        }
      }
    } catch (err) {
      showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถโหลดข้อความแชทได้');
    } finally {
      if (isMountedRef.current) setLoadingMessages(false);
    }
  };

  const handleSendAdminReply = async () => {
    const clean = adminReplyDraft.trim();
    if (!clean || !selectedThreadId || sendingReply) return;
    try {
      setSendingReply(true);
      const { data, error } = await supabase.rpc('admin_send_support_reply', {
        p_thread_id: selectedThreadId,
        p_body: clean,
      });
      if (error) throw error;
      if (!data?.ok) {
        showNotice('ส่งข้อความไม่สำเร็จ', data?.error || 'กรุณาลองใหม่อีกครั้ง');
        return;
      }
      if (isMountedRef.current) {
        setAdminReplyDraft('');
        if (data.message) {
          setThreadMessages((prev) =>
            prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]
          );
        }
        fetchChatThreads();
      }
    } catch (err) {
      showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถส่งข้อความตอบกลับได้');
    } finally {
      if (isMountedRef.current) setSendingReply(false);
    }
  };

  const totalUnreadChats = useMemo(
    () => chatThreads.reduce((sum, t) => sum + (Number(t.unread_by_admin) || 0), 0),
    [chatThreads]
  );

  // -------------------------------------------------------------
  // Actions: Data Retention & Bill Archiving (6 เดือน -> CSV Cold Storage + Daily Summary)
  // -------------------------------------------------------------
  const fetchArchiveOverview = async () => {
    try {
      if (isMountedRef.current) setLoadingArchive(true);
      const { data, error } = await supabase.functions.invoke('archive-old-bills', {
        body: { action: 'preview', retentionMonths: 6 },
      });
      if (error) throw error;
      if (data?.ok && isMountedRef.current) {
        setArchivePreview(data.preview || null);
        setArchiveLogs(Array.isArray(data.logs) ? data.logs : []);
      }
    } catch (err) {
      console.warn('fetchArchiveOverview warning:', err);
      if (isMountedRef.current) {
        showNotice('โหลดข้อมูลสำรองไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
      }
    } finally {
      if (isMountedRef.current) setLoadingArchive(false);
    }
  };

  const handleRunArchive6Months = () => {
    if (runningArchive) return;
    const count = Number(archivePreview?.eligible_order_count || 0);
    if (count <= 0) {
      showNotice(
        'ยังไม่มีบิลเก่ากว่า 6 เดือน',
        'ขณะนี้ไม่มีบิลที่ปิดยอดแล้วและมีอายุเกิน 6 เดือนให้สำรองและล้างออกครับ'
      );
      return;
    }

    confirmAction(
      'ยืนยันสำรอง CSV และล้างบิลเก่ากว่า 6 เดือน',
      `ระบบจะส่งออกบิลเก่ากว่า 6 เดือนจำนวน ${count.toLocaleString()} บิล (${Number(archivePreview?.eligible_item_count || 0).toLocaleString()} รายการย่อย) เป็นไฟล์ CSV เก็บสำรองใน Cold Storage ก่อน จากนั้นจึงยุบข้อมูลเก็บไว้เฉพาะ "ยอดสรุปรายวัน" เพื่อประหยัดพื้นที่ฐานข้อมูล ยืนยันดำเนินการต่อใช่หรือไม่?`,
      async () => {
        try {
          if (isMountedRef.current) setRunningArchive(true);
          const { data, error } = await supabase.functions.invoke('archive-old-bills', {
            body: { action: 'run_archive', retentionMonths: 6 },
          });
          if (error) throw error;
          if (!data?.ok) {
            throw new Error(data?.error || 'ไม่สามารถสำรองและล้างบิลเก่าได้');
          }
          await Promise.all([fetchArchiveOverview(), fetchAllPlatformData()]);
          showNotice(
            'สำรองข้อมูลสำเร็จ',
            data.message || 'ส่งออกไฟล์ CSV ลง Cold Storage และเก็บยอดสรุปรายวันเรียบร้อยแล้ว'
          );
        } catch (err) {
          showNotice('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถสำรองข้อมูลได้');
        } finally {
          if (isMountedRef.current) setRunningArchive(false);
        }
      },
      { confirmLabel: 'สำรอง CSV & ล้างบิลเก่า', tone: 'warning' }
    );
  };

  const handleDownloadArchiveCsv = async (log) => {
    if (!log?.id || downloadingLogId) return;
    try {
      setDownloadingLogId(log.id);
      const { data, error } = await supabase.functions.invoke('archive-old-bills', {
        body: { action: 'download', logId: log.id },
      });
      if (error) throw error;
      if (!data?.ok || !data?.signedUrl) {
        throw new Error(data?.error || 'ไม่สามารถสร้างลิงก์ดาวน์โหลด CSV ได้');
      }
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const a = document.createElement('a');
        a.href = data.signedUrl;
        a.download = data.fileName || 'buddypos_archive.csv';
        a.target = '_blank';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } else {
        await Linking.openURL(data.signedUrl);
      }
    } catch (err) {
      showNotice('ดาวน์โหลดไม่สำเร็จ', err?.message || 'ไม่สามารถดาวน์โหลดไฟล์ CSV ได้');
    } finally {
      if (isMountedRef.current) setDownloadingLogId(null);
    }
  };

  const filteredChatThreads = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    return chatThreads.filter((t) => {
      if (chatRoleFilter !== 'all' && t.sender_role !== chatRoleFilter) return false;
      if (!q) return true;
      return (
        (t.sender_name || '').toLowerCase().includes(q) ||
        (t.store_name || '').toLowerCase().includes(q) ||
        (t.last_message || '').toLowerCase().includes(q)
      );
    });
  }, [chatThreads, chatRoleFilter, chatSearchQuery]);

  const selectedThread = useMemo(
    () => chatThreads.find((t) => t.id === selectedThreadId) || null,
    [chatThreads, selectedThreadId]
  );

  const formatChatTimeShort = (iso) => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString('th-TH', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  // รายการที่ผ่านตัวกรองในแต่ละแท็บ
  const filteredStores = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return stores.filter((s) => {
      const st = s.status || 'active';
      if (storeStatusFilter !== 'all' && st !== storeStatusFilter) return false;
      if (!q) return true;
      return (
        (s.name || '').toLowerCase().includes(q) ||
        (s.owner_email || '').toLowerCase().includes(q) ||
        (s.owner_full_name || '').toLowerCase().includes(q) ||
        (s.owner_phone || '').toLowerCase().includes(q) ||
        (s.store_address || '').toLowerCase().includes(q) ||
        (s.id || '').toLowerCase().includes(q)
      );
    });
  }, [stores, searchQuery, storeStatusFilter]);

  const filteredOwners = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return profiles
      .map((p) => {
        const ownerStores = stores.filter((s) => s.owner_id === p.id);
        const suspendedCount = ownerStores.filter((s) => s.status === 'suspended').length;
        return {
          ...p,
          ownerStores,
          storeCount: ownerStores.length,
          suspendedCount,
        };
      })
      .filter((p) => {
        if (!q) return true;
        return (
          (p.email || '').toLowerCase().includes(q) ||
          (p.id || '').toLowerCase().includes(q)
        );
      });
  }, [profiles, stores, searchQuery]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const cleanQ = q.replace(/[^0-9]/g, '');
    return customers.filter((c) => {
      if (!q) return true;
      const matchName = (c.name || '').toLowerCase().includes(q);
      const matchPhone = cleanQ.length > 0 && (c.phone || '').includes(cleanQ);
      return matchName || matchPhone;
    });
  }, [customers, searchQuery]);

  // -------------------------------------------------------------
  // Render: กำลังตรวจสอบสิทธิ์
  // -------------------------------------------------------------
  if (checkingRole) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.centerScreen}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.loadingText}>กำลังตรวจสอบสิทธิ์ Super Admin...</Text>
        </View>
        {/* Image Preview Modal */}
      <Modal
        visible={Boolean(previewImageUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewImageUrl(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.imagePreviewModalCard}>
            {previewImageUrl ? (
              <Image
                source={{ uri: previewImageUrl }}
                style={styles.imagePreviewModalImg}
                resizeMode="contain"
              />
            ) : null}
            <TouchableOpacity
              style={styles.popupSingleBtn}
              onPress={() => setPreviewImageUrl(null)}
              activeOpacity={0.85}
            >
              <Text style={styles.modalSaveBtnText}>ปิดภาพ</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
    );
  }

  // -------------------------------------------------------------
  // Render: ไม่มีสิทธิ์เข้าถึง (Access Denied)
  // -------------------------------------------------------------
  if (!isAuthorized) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.centerScreen}>
          <View style={styles.deniedCard}>
            <View style={styles.deniedIconCircle}>
              <Icon name="shield-outline" size={36} color={colors.danger} />
            </View>
            <Text style={styles.deniedTitle}>ไม่มีสิทธิ์เข้าถึงระบบแอดมินกลาง</Text>
            <Text style={styles.deniedDesc}>
              บัญชีปัจจุบันของคุณ ({currentUserEmail}) ไม่ได้มีสถานะเป็น Super Admin
            </Text>

            <TouchableOpacity style={styles.primaryActionBtn} onPress={onLogout}>
              <Icon name="log-out-outline" size={18} color={colors.textOnPrimary} />
              <Text style={styles.primaryActionBtnText}>ออกจากระบบเพื่อเปลี่ยนบัญชีแอดมิน</Text>
            </TouchableOpacity>

            {onExitAdminMode && (
              <TouchableOpacity style={styles.secondaryActionBtn} onPress={onExitAdminMode}>
                <Text style={styles.secondaryActionBtnText}>กลับสู่หน้าใช้งานระบบปกติ</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
        {/* Image Preview Modal */}
      <Modal
        visible={Boolean(previewImageUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewImageUrl(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.imagePreviewModalCard}>
            {previewImageUrl ? (
              <Image
                source={{ uri: previewImageUrl }}
                style={styles.imagePreviewModalImg}
                resizeMode="contain"
              />
            ) : null}
            <TouchableOpacity
              style={styles.popupSingleBtn}
              onPress={() => setPreviewImageUrl(null)}
              activeOpacity={0.85}
            >
              <Text style={styles.modalSaveBtnText}>ปิดภาพ</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
    );
  }

  // -------------------------------------------------------------
  // Render: หน้าต่างควบคุมหลักของ Super Admin
  // -------------------------------------------------------------
  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="light-content" backgroundColor="#0F172A" />

      {/* Full-width Dark Slate Top Navigation Bar */}
      <View style={[styles.header, isMobile && styles.headerMobile]}>
        <View style={styles.headerInner}>
          <View style={[styles.headerLeft, isMobile && { flex: 1, minWidth: 0 }]}>
            <View style={[styles.adminShieldBadge, isMobile && { width: 34, height: 34 }]}>
              <Icon name="shield-checkmark" size={isMobile ? 18 : 20} color="#FFFFFF" />
            </View>
            <View style={{ marginLeft: isMobile ? 10 : 12, flex: 1, minWidth: 0 }}>
              <Text style={[styles.headerTitle, isMobile && { fontSize: 14 }]} numberOfLines={1}>
                {isMobile ? 'BuddyPOS Admin' : 'BuddyPOS Super Admin Console'}
              </Text>
              <Text style={[styles.headerSub, isMobile && { fontSize: 11 }]} numberOfLines={1}>
                {currentUserEmail}
              </Text>
            </View>
          </View>

          <View style={styles.headerRight}>
            <TouchableOpacity
              style={styles.headerIconBtn}
              onPress={fetchAllPlatformData}
              disabled={loadingData}
              activeOpacity={0.8}
            >
              <Icon name="refresh-outline" size={18} color="#E2E8F0" />
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.logoutBtn, isMobile && { paddingHorizontal: 10, paddingVertical: 8 }]}
              onPress={onLogout}
              activeOpacity={0.85}
            >
              <Icon name="log-out-outline" size={15} color="#FFFFFF" />
              {!isMobile && <Text style={styles.logoutBtnText}>ออกจากระบบ</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <ScrollView contentContainerStyle={[styles.container, isMobile && styles.containerMobile]}>
        {/* แถบสลับแท็บหลัก: จัดการร้านค้า | กล่องแชท | สำรองบิล 6 เดือน */}
        <View style={[styles.mainTabBar, isMobile && { flexWrap: 'wrap' }]}>
          <TouchableOpacity
            style={[styles.mainTabBtn, activeTab === 'stores' && styles.mainTabBtnActive]}
            onPress={() => setActiveTab('stores')}
            activeOpacity={0.85}
          >
            <Icon
              name="storefront-outline"
              size={16}
              color={activeTab === 'stores' ? '#FFFFFF' : colors.textSecondary}
            />
            <Text style={[styles.mainTabText, activeTab === 'stores' && styles.mainTabTextActive]}>
              จัดการร้านค้า ({stores.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.mainTabBtn, activeTab === 'chat' && styles.mainTabBtnActive]}
            onPress={() => {
              setActiveTab('chat');
              fetchChatThreads();
            }}
            activeOpacity={0.85}
          >
            <Icon
              name="chatbubble-ellipses-outline"
              size={16}
              color={activeTab === 'chat' ? '#FFFFFF' : colors.textSecondary}
            />
            <Text style={[styles.mainTabText, activeTab === 'chat' && styles.mainTabTextActive]}>
              กล่องแชท ({chatThreads.length})
            </Text>
            {totalUnreadChats > 0 && (
              <View style={styles.unreadCountBadge}>
                <Text style={styles.unreadCountBadgeText}>
                  {totalUnreadChats > 99 ? '99+' : totalUnreadChats}
                </Text>
              </View>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.mainTabBtn, activeTab === 'archive' && styles.mainTabBtnActive]}
            onPress={() => {
              setActiveTab('archive');
              fetchArchiveOverview();
            }}
            activeOpacity={0.85}
          >
            <Icon
              name="archive-outline"
              size={16}
              color={activeTab === 'archive' ? '#FFFFFF' : colors.textSecondary}
            />
            <Text style={[styles.mainTabText, activeTab === 'archive' && styles.mainTabTextActive]}>
              สำรองบิล 6 เดือน
            </Text>
          </TouchableOpacity>
        </View>

        {activeTab === 'archive' ? (
          <View style={{ gap: 14 }}>
            {/* นโยบายจัดเก็บข้อมูล */}
            <View
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: radius.lg,
                borderWidth: 1,
                borderColor: colors.border,
                padding: 18,
                gap: 12,
                ...shadow.card,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                  <View
                    style={{
                      width: 42,
                      height: 42,
                      borderRadius: 12,
                      backgroundColor: colors.primarySoft,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Icon name="archive-outline" size={22} color={colors.primaryDark} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 16.5, fontWeight: '800', color: colors.text }}>
                      Data Retention &amp; Archiving (นโยบายเก็บรายละเอียดบิล 6 เดือน)
                    </Text>
                    <Text style={{ fontSize: 12.5, color: colors.textMuted, marginTop: 2 }}>
                      ส่งออกบิลที่เก่ากว่า 6 เดือนเป็นไฟล์ CSV เก็บใน Cold Storage (Private Bucket) และคงไว้เฉพาะยอดสรุปรายวันในตาราง daily_sales_summaries
                    </Text>
                  </View>
                </View>

                <TouchableOpacity
                  onPress={fetchArchiveOverview}
                  disabled={loadingArchive || runningArchive}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    borderRadius: radius.md,
                    backgroundColor: colors.surfaceMuted,
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <Icon name="refresh-outline" size={15} color={colors.textSecondary} />
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.textSecondary }}>
                    ตรวจสอบใหม่
                  </Text>
                </TouchableOpacity>
              </View>

              {loadingArchive ? (
                <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                  <ActivityIndicator size="large" color={colors.primary} />
                  <Text style={{ marginTop: 8, fontSize: 13, color: colors.textMuted }}>
                    กำลังตรวจสอบบิลที่เก่ากว่า 6 เดือน...
                  </Text>
                </View>
              ) : (
                <>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                    <View
                      style={{
                        flex: 1,
                        minWidth: 155,
                        backgroundColor: '#FFFBEB',
                        borderWidth: 1,
                        borderColor: '#FDE68A',
                        borderRadius: radius.md,
                        padding: 14,
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#B45309' }}>
                        บิลเก่ากว่า 6 เดือน (รอสำรอง)
                      </Text>
                      <Text style={{ fontSize: 22, fontWeight: '800', color: '#92400E', marginTop: 4 }}>
                        {Number(archivePreview?.eligible_order_count || 0).toLocaleString()} บิล
                      </Text>
                      <Text style={{ fontSize: 11.5, color: '#B45309', marginTop: 2 }}>
                        รายการอาหารย่อย {Number(archivePreview?.eligible_item_count || 0).toLocaleString()} แถว
                      </Text>
                    </View>

                    <View
                      style={{
                        flex: 1,
                        minWidth: 155,
                        backgroundColor: '#F0FDF4',
                        borderWidth: 1,
                        borderColor: '#BBF7D0',
                        borderRadius: radius.md,
                        padding: 14,
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#047857' }}>
                        ยอดสรุปรายวันที่เก็บรักษาไว้
                      </Text>
                      <Text style={{ fontSize: 22, fontWeight: '800', color: '#065F46', marginTop: 4 }}>
                        {Number(archivePreview?.existing_summary_days || 0).toLocaleString()} วัน
                      </Text>
                      <Text style={{ fontSize: 11.5, color: '#047857', marginTop: 2 }}>
                        ยอดสะสม ฿{Math.round(Number(archivePreview?.existing_summary_revenue || 0)).toLocaleString()}
                      </Text>
                    </View>

                    <View
                      style={{
                        flex: 1,
                        minWidth: 155,
                        backgroundColor: '#EFF6FF',
                        borderWidth: 1,
                        borderColor: '#BFDBFE',
                        borderRadius: radius.md,
                        padding: 14,
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#1D4ED8' }}>
                        วันตัดรอบ 6 เดือน (Cutoff)
                      </Text>
                      <Text style={{ fontSize: 18, fontWeight: '800', color: '#1E3A8A', marginTop: 6 }}>
                        ก่อน {archivePreview?.cutoff_date || '-'}
                      </Text>
                      <Text style={{ fontSize: 11.5, color: '#1D4ED8', marginTop: 4 }}>
                        ไฟล์สำรองทั้งหมด {archiveLogs.length} ไฟล์
                      </Text>
                    </View>
                  </View>

                  <TouchableOpacity
                    onPress={handleRunArchive6Months}
                    disabled={runningArchive || Number(archivePreview?.eligible_order_count || 0) === 0}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      paddingVertical: 13,
                      paddingHorizontal: 18,
                      borderRadius: radius.md,
                      backgroundColor:
                        Number(archivePreview?.eligible_order_count || 0) > 0
                          ? colors.primary
                          : colors.surfaceMuted,
                      opacity: runningArchive ? 0.65 : 1,
                    }}
                    activeOpacity={0.85}
                  >
                    {runningArchive ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Icon
                        name="cloud-upload-outline"
                        size={18}
                        color={
                          Number(archivePreview?.eligible_order_count || 0) > 0
                            ? '#FFFFFF'
                            : colors.textMuted
                        }
                      />
                    )}
                    <Text
                      style={{
                        fontSize: 14,
                        fontWeight: '800',
                        color:
                          Number(archivePreview?.eligible_order_count || 0) > 0
                            ? '#FFFFFF'
                            : colors.textMuted,
                      }}
                    >
                      {runningArchive
                        ? 'กำลังส่งออก CSV และยุบยอดสรุปรายวัน...'
                        : Number(archivePreview?.eligible_order_count || 0) > 0
                        ? `สำรองเป็น CSV และล้างบิลเก่ากว่า 6 เดือน (${Number(archivePreview?.eligible_order_count || 0).toLocaleString()} บิล)`
                        : 'ยังไม่มีบิลเก่ากว่า 6 เดือนที่ต้องสำรอง (ฐานข้อมูลสะอาดอยู่แล้ว)'}
                    </Text>
                  </TouchableOpacity>
                </>
              )}
            </View>

            {/* ประวัติไฟล์สำรอง CSV ใน Cold Storage */}
            <View
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: radius.lg,
                borderWidth: 1,
                borderColor: colors.border,
                padding: 18,
                gap: 10,
                ...shadow.card,
              }}
            >
              <Text style={{ fontSize: 15.5, fontWeight: '800', color: colors.text }}>
                ประวัติไฟล์สำรอง CSV ใน Cold Storage (bill-archives)
              </Text>
              <Text style={{ fontSize: 12, color: colors.textMuted }}>
                ไฟล์สำรองเก็บใน Private Bucket สามารถกดดาวน์โหลดเปิดด้วย Excel เพื่อตรวจสอบย้อนหลังได้ตลอดเวลา
              </Text>

              {archiveLogs.length === 0 ? (
                <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                  <Icon name="folder-open-outline" size={32} color={colors.textFaint} />
                  <Text style={{ marginTop: 8, fontSize: 13.5, fontWeight: '700', color: colors.textSecondary }}>
                    ยังไม่มีไฟล์สำรองใน Cold Storage
                  </Text>
                  <Text style={{ marginTop: 2, fontSize: 12, color: colors.textMuted, textAlign: 'center' }}>
                    เมื่อมีบิลอายุเกิน 6 เดือนและกดสำรอง ไฟล์ CSV จะปรากฏที่นี่พร้อมปุ่มดาวน์โหลด
                  </Text>
                </View>
              ) : (
                archiveLogs.map((log) => {
                  const sizeKb = Math.max(1, Math.round((Number(log.csv_size_bytes) || 0) / 1024));
                  const isDl = downloadingLogId === log.id;
                  return (
                    <View
                      key={log.id}
                      style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: 12,
                        borderRadius: radius.md,
                        backgroundColor: colors.bg,
                        borderWidth: 1,
                        borderColor: colors.border,
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 200 }}>
                        <Text style={{ fontSize: 13.5, fontWeight: '800', color: colors.text }}>
                          {log.store_name || 'ทุกร้านค้า'} • ตัดรอบก่อน {log.cutoff_date}
                        </Text>
                        <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                          สำรอง {Number(log.archived_order_count || 0).toLocaleString()} บิล (
                          {Number(log.archived_item_count || 0).toLocaleString()} รายการ) • สรุปรายวัน{' '}
                          {Number(log.summarized_days || 0)} วัน • ยอดรวม ฿
                          {Math.round(Number(log.total_archived_revenue || 0)).toLocaleString()}
                        </Text>
                        <Text style={{ fontSize: 11, color: colors.textMuted, marginTop: 2 }}>
                          สร้างเมื่อ {formatChatTimeShort(log.created_at)} • ขนาดไฟล์ {sizeKb} KB
                        </Text>
                      </View>
                      <TouchableOpacity
                        disabled={Boolean(downloadingLogId)}
                        onPress={() => handleDownloadArchiveCsv(log)}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          paddingHorizontal: 14,
                          paddingVertical: 9,
                          borderRadius: radius.md,
                          backgroundColor: colors.primarySoft,
                          borderWidth: 1,
                          borderColor: colors.primaryBorder,
                        }}
                      >
                        {isDl ? (
                          <ActivityIndicator size="small" color={colors.primaryDark} />
                        ) : (
                          <>
                            <Icon name="download-outline" size={15} color={colors.primaryDark} />
                            <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.primaryDark }}>
                              ดาวน์โหลด CSV
                            </Text>
                          </>
                        )}
                      </TouchableOpacity>
                    </View>
                  );
                })
              )}
            </View>
          </View>
        ) : activeTab === 'chat' ? (
          <View style={styles.chatWorkspace}>
            {/* แถบค้นหา + ตัวกรองบทบาท */}
            <View style={[styles.toolbarRow, isMobile && { flexDirection: 'column', alignItems: 'stretch', gap: 8, marginBottom: 12 }]}>
              <View style={[styles.searchBar, isMobile && { flex: undefined, width: '100%' }]}>
                <Icon name="search-outline" size={18} color={colors.textSecondary} />
                <TextInput
                  style={styles.searchInput}
                  placeholder="ค้นหาชื่อผู้ส่ง, ชื่อร้าน, หรือข้อความ..."
                  placeholderTextColor={colors.textFaint}
                  value={chatSearchQuery}
                  onChangeText={setChatSearchQuery}
                />
                {chatSearchQuery.length > 0 && (
                  <TouchableOpacity onPress={() => setChatSearchQuery('')}>
                    <Icon name="close-circle" size={18} color={colors.textSecondary} />
                  </TouchableOpacity>
                )}
              </View>

              <View style={styles.filterChipRow}>
                {[
                  { key: 'all', label: `ทั้งหมด (${chatThreads.length})` },
                  {
                    key: 'owner',
                    label: `เจ้าของร้าน (${chatThreads.filter((t) => t.sender_role === 'owner').length})`,
                  },
                  {
                    key: 'staff',
                    label: `พนักงาน (${chatThreads.filter((t) => t.sender_role === 'staff').length})`,
                  },
                ].map((f) => (
                  <TouchableOpacity
                    key={f.key}
                    style={[
                      styles.filterChip,
                      chatRoleFilter === f.key && styles.filterChipActive,
                    ]}
                    onPress={() => setChatRoleFilter(f.key)}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        chatRoleFilter === f.key && styles.filterChipTextActive,
                      ]}
                    >
                      {f.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <View style={[styles.chatSplitContainer, isMobile && styles.chatSplitMobile]}>
              {/* รายชื่อห้องแชท (ซ่อนบนมือถือถ้ากำลังเปิดอ่านแชทอยู่) */}
              {(!isMobile || !selectedThread) && (
                <View style={[styles.chatListPane, isMobile && { width: '100%', borderRightWidth: 0 }]}>
                  {filteredChatThreads.length === 0 ? (
                    <View style={styles.chatEmptyPane}>
                      <Icon name="chatbubbles-outline" size={38} color={colors.textFaint} />
                      <Text style={styles.chatEmptyTitle}>ยังไม่มีข้อความแชทเข้ามา</Text>
                      <Text style={styles.chatEmptyDesc}>
                        เมื่อเจ้าของร้านหรือพนักงานส่งข้อความเข้ามา จะแสดงที่นี่ทันที
                      </Text>
                    </View>
                  ) : (
                    filteredChatThreads.map((th) => {
                      const isSel = th.id === selectedThreadId;
                      const isOwner = th.sender_role === 'owner';
                      const unread = Number(th.unread_by_admin) || 0;
                      return (
                        <TouchableOpacity
                          key={th.id}
                          style={[styles.threadRow, isSel && styles.threadRowSelected]}
                          onPress={() => handleSelectThread(th)}
                          activeOpacity={0.8}
                        >
                          <View style={styles.threadTopRow}>
                            <View
                              style={[
                                styles.roleTag,
                                isOwner ? styles.roleTagOwner : styles.roleTagStaff,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.roleTagText,
                                  isOwner ? styles.roleTagTextOwner : styles.roleTagTextStaff,
                                ]}
                              >
                                {isOwner ? 'เจ้าของร้าน' : 'พนักงาน'}
                              </Text>
                            </View>
                            <Text style={styles.threadTime} numberOfLines={1}>
                              {formatChatTimeShort(th.last_message_at)}
                            </Text>
                          </View>

                          <View style={styles.threadNameRow}>
                            <Text style={styles.threadSenderName} numberOfLines={1}>
                              {th.sender_name || 'ผู้ใช้งาน'}
                            </Text>
                            {unread > 0 && (
                              <View style={styles.unreadCountBadge}>
                                <Text style={styles.unreadCountBadgeText}>{unread}</Text>
                              </View>
                            )}
                          </View>

                          <Text style={styles.threadStoreName} numberOfLines={1}>
                            ร้าน: {th.store_name || '-'}
                          </Text>
                          <Text style={styles.threadLastMsg} numberOfLines={1}>
                            {th.last_message || 'เปิดห้องแชทแล้ว (ยังไม่มีข้อความ)'}
                          </Text>
                        </TouchableOpacity>
                      );
                    })
                  )}
                </View>
              )}

              {/* พื้นที่อ่านและตอบแชท */}
              {(!isMobile || selectedThread) && (
                <View style={styles.chatDetailPane}>
                  {!selectedThread ? (
                    <View style={styles.chatEmptyPane}>
                      <Icon name="chatbubble-ellipses-outline" size={44} color={colors.textFaint} />
                      <Text style={styles.chatEmptyTitle}>เลือกห้องแชททางซ้ายเพื่ออ่านและตอบกลับ</Text>
                      <Text style={styles.chatEmptyDesc}>
                        สามารถตอบกลับทั้งเจ้าของร้านและพนักงานได้แบบเรียลไทม์
                      </Text>
                    </View>
                  ) : (
                    <>
                      <View style={styles.chatDetailHeader}>
                        {isMobile && (
                          <TouchableOpacity
                            style={styles.chatMobileBackBtn}
                            onPress={() => {
                              setSelectedThreadId(null);
                              selectedThreadIdRef.current = null;
                            }}
                            activeOpacity={0.8}
                          >
                            <Icon name="chevron-back" size={16} color={colors.primaryDark} />
                            <Text style={styles.chatMobileBackText}>กลับ</Text>
                          </TouchableOpacity>
                        )}
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text style={styles.chatDetailName} numberOfLines={1}>
                              {selectedThread.sender_name}
                            </Text>
                            <View
                              style={[
                                styles.roleTag,
                                selectedThread.sender_role === 'owner'
                                  ? styles.roleTagOwner
                                  : styles.roleTagStaff,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.roleTagText,
                                  selectedThread.sender_role === 'owner'
                                    ? styles.roleTagTextOwner
                                    : styles.roleTagTextStaff,
                                ]}
                              >
                                {selectedThread.sender_role === 'owner' ? 'เจ้าของร้าน' : 'พนักงาน'}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.chatDetailStore} numberOfLines={1}>
                            ร้าน: {selectedThread.store_name || '-'}
                          </Text>
                        </View>
                      </View>

                      {loadingMessages ? (
                        <View style={styles.chatEmptyPane}>
                          <ActivityIndicator size="small" color={colors.primary} />
                          <Text style={styles.loadingText}>กำลังโหลดข้อความ...</Text>
                        </View>
                      ) : (
                        <ScrollView
                          ref={chatScrollRef}
                          style={styles.chatMessagesArea}
                          contentContainerStyle={styles.chatMessagesContent}
                          onContentSizeChange={() =>
                            chatScrollRef.current?.scrollToEnd({ animated: false })
                          }
                        >
                          {threadMessages.length === 0 ? (
                            <Text style={styles.chatEmptyDesc}>ยังไม่มีข้อความในห้องแชทนี้</Text>
                          ) : (
                            threadMessages.map((msg) => {
                              const isAdmin = msg.sender_type === 'admin';
                              return (
                                <View
                                  key={msg.id}
                                  style={[
                                    styles.adminBubbleRow,
                                    isAdmin ? { justifyContent: 'flex-end' } : { justifyContent: 'flex-start' },
                                  ]}
                                >
                                  <View
                                    style={[
                                      styles.adminBubble,
                                      isAdmin ? styles.adminBubbleMe : styles.adminBubbleOther,
                                    ]}
                                  >
                                    {!isAdmin && (
                                      <Text style={styles.adminBubbleSender}>{msg.sender_name}</Text>
                                    )}
                                    <Text
                                      style={[
                                        styles.adminBubbleText,
                                        isAdmin ? { color: '#FFFFFF' } : { color: colors.text },
                                      ]}
                                    >
                                      {msg.body}
                                    </Text>
                                    <Text
                                      style={[
                                        styles.adminBubbleTime,
                                        isAdmin
                                          ? { color: 'rgba(255,255,255,0.8)' }
                                          : { color: colors.textFaint },
                                      ]}
                                    >
                                      {formatChatTimeShort(msg.created_at)}
                                    </Text>
                                  </View>
                                </View>
                              );
                            })
                          )}
                        </ScrollView>
                      )}

                      <View style={styles.chatReplyBar}>
                        <TextInput
                          style={styles.chatReplyInput}
                          placeholder="พิมพ์ข้อความตอบกลับ..."
                          placeholderTextColor={colors.textFaint}
                          value={adminReplyDraft}
                          onChangeText={setAdminReplyDraft}
                          maxLength={1000}
                          multiline
                          editable={!sendingReply}
                        />
                        <TouchableOpacity
                          style={[
                            styles.chatReplySendBtn,
                            (!adminReplyDraft.trim() || sendingReply) && { opacity: 0.45 },
                          ]}
                          onPress={handleSendAdminReply}
                          disabled={!adminReplyDraft.trim() || sendingReply}
                          activeOpacity={0.85}
                        >
                          {sendingReply ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <>
                              <Icon name="send" size={15} color="#FFFFFF" />
                              <Text style={styles.chatReplySendText}>ส่ง</Text>
                            </>
                          )}
                        </TouchableOpacity>
                      </View>
                    </>
                  )}
                </View>
              )}
            </View>
          </View>
        ) : (
        <>
        {/* การ์ดสรุปสถิติ 3 ช่อง (แตะเพื่อกรองได้ทันที) */}
        <View style={[styles.overviewGrid, isMobile && { gap: 8, marginBottom: 12 }]}>
          <TouchableOpacity
            style={[
              styles.overviewCard,
              isMobile && styles.overviewCardMobile,
              storeStatusFilter === 'all' && styles.overviewCardSelected,
            ]}
            onPress={() => setStoreStatusFilter('all')}
            activeOpacity={0.8}
          >
            <View style={styles.overviewCardTop}>
              <Text style={[styles.overviewLabel, isMobile && { fontSize: 12 }]}>ร้านค้าทั้งหมด</Text>
              <View style={[styles.kpiIconBox, { backgroundColor: '#F1F5F9' }]}>
                <Icon name="storefront-outline" size={15} color="#475569" />
              </View>
            </View>
            <Text style={[styles.overviewVal, isMobile && { fontSize: 18 }]}>
              {platformStats.totalStores} ร้าน
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.overviewCard,
              isMobile && styles.overviewCardMobile,
              storeStatusFilter === 'pending' && styles.overviewCardSelectedWarning,
            ]}
            onPress={() => setStoreStatusFilter('pending')}
            activeOpacity={0.8}
          >
            <View style={styles.overviewCardTop}>
              <Text style={[styles.overviewLabel, isMobile && { fontSize: 12 }]}>รออนุมัติเปิดร้าน</Text>
              <View style={[styles.kpiIconBox, { backgroundColor: '#FEF3C7' }]}>
                <Icon name="time-outline" size={15} color="#D97706" />
              </View>
            </View>
            <Text
              style={[
                styles.overviewVal,
                isMobile && { fontSize: 18 },
                { color: platformStats.pendingStores > 0 ? '#D97706' : colors.text },
              ]}
            >
              {platformStats.pendingStores} ร้าน
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.overviewCard,
              isMobile && styles.overviewCardFullMobile,
              storeStatusFilter === 'active' && styles.overviewCardSelected,
            ]}
            onPress={() => setStoreStatusFilter('active')}
            activeOpacity={0.8}
          >
            <View style={styles.overviewCardTop}>
              <Text style={[styles.overviewLabel, isMobile && { fontSize: 12 }]}>เปิดใช้งานปกติ</Text>
              <View style={[styles.kpiIconBox, { backgroundColor: '#D1FAE5' }]}>
                <Icon name="checkmark-circle" size={15} color="#059669" />
              </View>
            </View>
            <Text style={[styles.overviewVal, isMobile && { fontSize: 18 }, { color: colors.success }]}>
              {platformStats.activeStores} ร้าน
            </Text>
          </TouchableOpacity>
        </View>

        {/* Toolbar: บน Desktop อยู่แถวเดียว, บนมือถือแยกช่องค้นหาเต็มความกว้าง + แถบตัวกรองเลื่อนซ้าย-ขวาได้ */}
        <View style={[styles.toolbarRow, isMobile && { flexDirection: 'column', alignItems: 'stretch', gap: 10, marginBottom: 12 }]}>
          <View style={[styles.searchBar, isMobile && { flex: undefined, width: '100%' }]}>
            <Icon name="search-outline" size={18} color={colors.textSecondary} />
            <TextInput
              style={styles.searchInput}
              placeholder="ค้นหาชื่อร้าน, ชื่อเจ้าของ, เบอร์โทร..."
              placeholderTextColor={colors.textFaint}
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Icon name="close-circle" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            )}
          </View>

          <ScrollView
            horizontal={isMobile}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterChipRow}
          >
            {[
              { key: 'all', label: `ทั้งหมด (${stores.length})` },
              { key: 'pending', label: `รออนุมัติ (${platformStats.pendingStores})` },
              { key: 'active', label: `เปิดใช้งานปกติ (${platformStats.activeStores})` },
              { key: 'suspended', label: `ถูกระงับ (${platformStats.suspendedStores})` },
            ].map((f) => (
              <TouchableOpacity
                key={f.key}
                style={[
                  styles.filterChip,
                  isMobile && { paddingVertical: 7, paddingHorizontal: 12 },
                  storeStatusFilter === f.key && styles.filterChipActive,
                ]}
                onPress={() => setStoreStatusFilter(f.key)}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    isMobile && { fontSize: 12 },
                    storeStatusFilter === f.key && styles.filterChipTextActive,
                  ]}
                >
                  {f.label}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {loadingData ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={styles.loadingText}>กำลังอัปเดตข้อมูล...</Text>
          </View>
        ) : filteredStores.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>ไม่พบข้อมูลร้านค้าที่ค้นหา</Text>
          </View>
        ) : (
          filteredStores.map((st) => {
            const isPending = st.status === 'pending';
            const isSuspended = st.status === 'suspended';
            const tblCount = tableCountMap[st.id] || 0;
            const mnuCount = menuCountMap[st.id] || 0;
            const vInfo = parseStoreVerification(st);
            const allPhotos = [
              st.image_url,
              ...(Array.isArray(st.gallery_urls) ? st.gallery_urls : []),
            ]
              .filter(Boolean)
              .slice(0, 5);

            return (
              <View
                key={st.id}
                style={[
                  styles.storeRowCard,
                  isMobile && styles.storeRowCardMobile,
                  isPending && styles.storeRowCardPending,
                ]}
              >
                <View style={styles.storeMainContent}>
                  {/* ฝั่งซ้าย: รูปภาพร้านค้า (กดดูภาพขนาดใหญ่ได้) */}
                  {allPhotos[0] ? (
                    <TouchableOpacity
                      onPress={() => setPreviewImageUrl(allPhotos[0])}
                      activeOpacity={0.85}
                    >
                      <Image
                        source={{ uri: allPhotos[0] }}
                        style={[styles.storeThumb, isMobile && styles.storeThumbMobile]}
                      />
                    </TouchableOpacity>
                  ) : (
                    <View
                      style={[
                        styles.storeThumbPlaceholder,
                        isMobile && styles.storeThumbMobile,
                      ]}
                    >
                      <Icon name="storefront-outline" size={isMobile ? 22 : 26} color={colors.primary} />
                    </View>
                  )}

                  {/* ตรงกลาง: ชื่อร้าน + ป้ายสถานะ + ข้อมูลยืนยันตัวตน + สถิติโต๊ะ/เมนู */}
                  <View style={[styles.storeInfoCol, isMobile && { minWidth: 0 }]}>
                    <View style={styles.storeTitleRow}>
                      <Text style={[styles.itemTitle, isMobile && { fontSize: 15 }]}>{st.name}</Text>
                      <View
                        style={[
                          styles.statusBadge,
                          isPending
                            ? styles.statusBadgePending
                            : isSuspended
                            ? styles.statusBadgeSuspended
                            : styles.statusBadgeActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusBadgeText,
                            isPending
                              ? styles.statusBadgeTextPending
                              : isSuspended
                              ? styles.statusBadgeTextSuspended
                              : styles.statusBadgeTextActive,
                          ]}
                        >
                          {isPending
                            ? 'รออนุมัติ'
                            : isSuspended
                            ? 'ถูกระงับ'
                            : 'เปิดใช้งานปกติ'}
                        </Text>
                      </View>
                    </View>

                    <Text style={[styles.storeOwnerLine, isMobile && { fontSize: 12.5 }]} numberOfLines={3}>
                      {vInfo.fullName || 'ไม่ได้ระบุชื่อ'} •{' '}
                      {vInfo.phone ? formatPhone(vInfo.phone) : 'ไม่ได้ระบุเบอร์'} •{' '}
                      {vInfo.address || 'ไม่ได้ระบุที่อยู่'}
                    </Text>

                    <View style={styles.storeMetaLine}>
                      <Text style={styles.storeMetaStat}>{tblCount} โต๊ะ</Text>
                      <Text style={styles.storeMetaDivider}>|</Text>
                      <Text style={styles.storeMetaStat}>{mnuCount}/50 เมนู</Text>
                      <Text style={styles.storeMetaDivider}>|</Text>
                      <Text style={styles.storeMetaStat}>
                        AI สแกน: {aiUsageMap[st.id] || 0}/{st.ai_scan_monthly_limit ?? 10}
                      </Text>
                      <Text style={styles.storeMetaDivider}>|</Text>
                      <Text style={styles.storeMetaStat}>
                        รหัส: {st.store_code || '-'}
                      </Text>
                      {vInfo.email ? (
                        <>
                          <Text style={styles.storeMetaDivider}>|</Text>
                          <Text style={styles.storeMetaEmail} numberOfLines={1}>
                            {vInfo.email}
                          </Text>
                        </>
                      ) : null}
                    </View>

                    {isSuspended && st.suspend_reason ? (
                      <View style={styles.suspendReasonBox}>
                        <Icon name="alert-circle-outline" size={14} color={colors.danger} />
                        <Text style={styles.suspendReasonText}>
                          เหตุผลที่ระงับ: {st.suspend_reason}
                        </Text>
                      </View>
                    ) : null}

                    {/* ปุ่มเครื่องมือแอดมินเสริม (ปรับโควตา AI / รีเซ็ตรหัสร้าน) */}
                    <View style={styles.adminQuickToolsRow}>
                      <TouchableOpacity
                        style={styles.adminToolPill}
                        onPress={() => handleOpenQuotaModal(st)}
                        activeOpacity={0.8}
                      >
                        <Icon name="sparkles-outline" size={13} color={colors.primaryDark} />
                        <Text style={styles.adminToolPillText}>ปรับโควตา AI</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.adminToolPill}
                        onPress={() => handleResetStoreCode(st)}
                        activeOpacity={0.8}
                      >
                        <Icon name="key-outline" size={13} color={colors.textSecondary} />
                        <Text style={[styles.adminToolPillText, { color: colors.textSecondary }]}>
                          รีเซ็ตรหัสร้าน
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {allPhotos.length > 1 && (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.adminGalleryRow}
                      >
                        {allPhotos.map((imgUrl, idx) => (
                          <TouchableOpacity
                            key={`${st.id}-img-${idx}`}
                            onPress={() => setPreviewImageUrl(imgUrl)}
                            activeOpacity={0.85}
                          >
                            <Image source={{ uri: imgUrl }} style={styles.adminGalleryThumb} />
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    )}
                  </View>
                </View>

                {/* ปุ่มแอ็กชัน (อนุมัติ / ระงับ / ลบ): บนมือถือเต็มความกว้างด้านล่างการ์ด */}
                <View style={[styles.storeActionCol, isMobile && styles.storeActionColMobile]}>
                  {isPending ? (
                    <TouchableOpacity
                      style={[styles.approveBtn, isMobile && { flex: 1 }]}
                      onPress={() => handleApproveStore(st)}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.approveBtnText}>อนุมัติเปิดร้าน</Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      style={[
                        styles.toggleStatusBtn,
                        isSuspended ? styles.toggleActivateBtn : styles.toggleSuspendBtn,
                        isMobile && { flex: 1 },
                      ]}
                      onPress={() => handleToggleStoreStatus(st)}
                      activeOpacity={0.85}
                    >
                      <Text
                        style={[
                          styles.toggleStatusBtnText,
                          { color: isSuspended ? colors.primaryDeep : '#B45309' },
                        ]}
                      >
                        {isSuspended ? 'เปิดใช้งานร้าน' : 'ระงับร้าน'}
                      </Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    style={styles.deleteIconBtn}
                    onPress={() => handleDeleteStore(st)}
                    activeOpacity={0.8}
                  >
                    <Icon name="trash-outline" size={18} color={colors.danger} />
                  </TouchableOpacity>
                </View>
              </View>
            );
          })
        )}
        </>
        )}
      </ScrollView>

      {/* Modal ระบุเหตุผลเมื่อระงับร้าน */}
      <Modal
        visible={Boolean(suspendModalStore)}
        transparent
        animationType="fade"
        onRequestClose={() => !savingSuspend && setSuspendModalStore(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <View style={[styles.popupIconCircle, { backgroundColor: colors.warningSoft, width: 42, height: 42, marginBottom: 0 }]}>
                <Icon name="ban-outline" size={22} color="#D97706" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalTitle, { marginBottom: 2 }]}>ระบุเหตุผลในการระงับร้าน</Text>
                <Text style={styles.modalSubNote} numberOfLines={1}>
                  ร้าน: {suspendModalStore?.name}
                </Text>
              </View>
            </View>

            <Text style={styles.inputLabel}>เลือกเหตุผลด่วน (หรือพิมพ์เองด้านล่าง):</Text>
            <View style={styles.presetReasonRow}>
              {[
                'ข้อมูลยืนยันร้านไม่ครบถ้วน',
                'ฝ่าฝืนเงื่อนไขการใช้งานระบบ',
                'รอตรวจสอบการชำระค่าบริการ',
              ].map((preset) => (
                <TouchableOpacity
                  key={preset}
                  style={[
                    styles.presetReasonChip,
                    suspendReasonInput === preset && styles.presetReasonChipActive,
                  ]}
                  onPress={() => setSuspendReasonInput(preset)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.presetReasonChipText,
                      suspendReasonInput === preset && styles.presetReasonChipTextActive,
                    ]}
                  >
                    {preset}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.inputLabel}>เหตุผลที่จะแสดงให้เจ้าของร้านเห็น *</Text>
            <TextInput
              style={[styles.textInput, { minHeight: 76, textAlignVertical: 'top', paddingTop: 10 }]}
              placeholder="เช่น กรุณาอัปเดตเบอร์โทรศัพท์และที่อยู่ร้านให้ถูกต้อง..."
              placeholderTextColor={colors.textFaint}
              multiline
              maxLength={300}
              value={suspendReasonInput}
              onChangeText={setSuspendReasonInput}
            />

            <View style={styles.modalActionRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                disabled={savingSuspend}
                onPress={() => {
                  setSuspendModalStore(null);
                  setSuspendReasonInput('');
                }}
              >
                <Text style={styles.modalCancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalSaveBtn, { backgroundColor: '#D97706' }]}
                disabled={savingSuspend}
                onPress={handleConfirmSuspendStore}
              >
                {savingSuspend ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalSaveBtnText}>ยืนยันระงับร้าน</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal ปรับโควตาสแกนเมนู AI รายร้าน */}
      <Modal
        visible={Boolean(quotaModalStore)}
        transparent
        animationType="fade"
        onRequestClose={() => !savingQuota && setQuotaModalStore(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <View style={[styles.popupIconCircle, { backgroundColor: colors.primarySoft, width: 42, height: 42, marginBottom: 0 }]}>
                <Icon name="sparkles-outline" size={22} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalTitle, { marginBottom: 2 }]}>จัดการโควตาสแกนเมนู AI</Text>
                <Text style={styles.modalSubNote} numberOfLines={1}>
                  ร้าน: {quotaModalStore?.name} • เดือนนี้ใช้ไป {aiUsageMap[quotaModalStore?.id] || 0} ครั้ง
                </Text>
              </View>
            </View>

            <Text style={styles.inputLabel}>โควตาสูงสุดต่อเดือน (ครั้ง/เดือน):</Text>
            <TextInput
              style={styles.textInput}
              placeholder="เช่น 10, 30, 50"
              placeholderTextColor={colors.textFaint}
              keyboardType="numeric"
              maxLength={4}
              value={quotaLimitInput}
              onChangeText={(txt) => setQuotaLimitInput(txt.replace(/[^0-9]/g, ''))}
            />

            <View style={styles.presetReasonRow}>
              {['10', '30', '50', '100'].map((num) => (
                <TouchableOpacity
                  key={num}
                  style={[
                    styles.presetReasonChip,
                    quotaLimitInput === num && styles.presetReasonChipActive,
                  ]}
                  onPress={() => setQuotaLimitInput(num)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.presetReasonChipText,
                      quotaLimitInput === num && styles.presetReasonChipTextActive,
                    ]}
                  >
                    {num} ครั้ง/เดือน
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity
              style={styles.resetUsageBtn}
              disabled={savingQuota}
              onPress={() => handleSaveAiQuota(true)}
              activeOpacity={0.85}
            >
              <Icon name="refresh-outline" size={16} color={colors.primaryDark} />
              <Text style={styles.resetUsageBtnText}>บันทึกโควตา + รีเซ็ตยอดใช้เดือนนี้เป็น 0</Text>
            </TouchableOpacity>

            <View style={styles.modalActionRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                disabled={savingQuota}
                onPress={() => setQuotaModalStore(null)}
              >
                <Text style={styles.modalCancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalSaveBtn}
                disabled={savingQuota}
                onPress={() => handleSaveAiQuota(false)}
              >
                {savingQuota ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalSaveBtnText}>บันทึกโควตา</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal เพิ่ม/แก้ไขสมาชิกกลาง */}
      <Modal visible={customerModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {editingCustomer ? 'แก้ไขข้อมูลสมาชิกกลาง' : 'เพิ่มสมาชิกใหม่ (Global Member)'}
            </Text>

            <Text style={styles.inputLabel}>เบอร์โทรศัพท์ (10 หลัก):</Text>
            <TextInput
              style={styles.textInput}
              placeholder="เช่น 0812345678"
              placeholderTextColor={colors.textFaint}
              keyboardType="numeric"
              maxLength={10}
              value={custPhone}
              onChangeText={setCustPhone}
            />

            <Text style={styles.inputLabel}>ชื่อลูกค้า:</Text>
            <TextInput
              style={styles.textInput}
              placeholder="เช่น คุณสมชาย"
              placeholderTextColor={colors.textFaint}
              value={custName}
              onChangeText={setCustName}
            />

            <View style={styles.modalActionRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setCustomerModalVisible(false)}
              >
                <Text style={styles.modalCancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalSaveBtn}
                disabled={savingCustomer}
                onPress={handleSaveCustomer}
              >
                {savingCustomer ? (
                  <ActivityIndicator color={colors.textOnPrimary} />
                ) : (
                  <Text style={styles.modalSaveBtnText}>บันทึก</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Custom Confirm Popup Modal (รองรับพิมพ์คำว่า delete เพื่อยืนยันการลบ) */}
      <Modal
        visible={confirmModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!confirmProcessing) {
            setConfirmModal((prev) => ({ ...prev, visible: false }));
            setConfirmInputText('');
          }
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.popupCard}>
            <View
              style={[
                styles.popupIconCircle,
                confirmModal.tone === 'danger'
                  ? { backgroundColor: colors.dangerSoft }
                  : confirmModal.tone === 'warning'
                  ? { backgroundColor: colors.warningSoft }
                  : { backgroundColor: colors.primarySoft },
              ]}
            >
              <Icon
                name={
                  confirmModal.tone === 'danger'
                    ? 'trash-outline'
                    : confirmModal.tone === 'warning'
                    ? 'alert-circle-outline'
                    : 'checkmark-circle-outline'
                }
                size={28}
                color={
                  confirmModal.tone === 'danger'
                    ? colors.danger
                    : confirmModal.tone === 'warning'
                    ? '#D97706'
                    : colors.primary
                }
              />
            </View>

            <Text style={styles.popupTitle}>{confirmModal.title}</Text>
            <Text style={styles.popupMessage}>{confirmModal.message}</Text>

            {confirmModal.requireDeleteText && (
              <View style={styles.deleteConfirmBox}>
                <Text style={styles.deleteConfirmLabel}>
                  พิมพ์คำว่า <Text style={styles.deleteKeyword}>delete</Text> เพื่อยืนยันการลบ:
                </Text>
                <TextInput
                  style={styles.deleteConfirmInput}
                  placeholder="พิมพ์ delete ที่นี่"
                  placeholderTextColor={colors.textFaint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={confirmInputText}
                  onChangeText={setConfirmInputText}
                />
              </View>
            )}

            <View style={styles.popupActionRow}>
              <TouchableOpacity
                style={styles.popupCancelBtn}
                disabled={confirmProcessing}
                onPress={() => {
                  setConfirmModal((prev) => ({ ...prev, visible: false }));
                  setConfirmInputText('');
                }}
                activeOpacity={0.85}
              >
                <Text style={styles.popupCancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.popupConfirmBtn,
                  confirmModal.tone === 'danger' && { backgroundColor: colors.danger },
                  confirmModal.tone === 'warning' && { backgroundColor: '#D97706' },
                  confirmModal.requireDeleteText &&
                    confirmInputText.trim().toLowerCase() !== 'delete' &&
                    styles.popupBtnDisabled,
                ]}
                disabled={
                  confirmProcessing ||
                  (confirmModal.requireDeleteText &&
                    confirmInputText.trim().toLowerCase() !== 'delete')
                }
                onPress={handleConfirmModalSubmit}
                activeOpacity={0.85}
              >
                {confirmProcessing ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.popupConfirmBtnText} numberOfLines={1}>
                    {confirmModal.confirmLabel}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Custom Notice Popup Modal */}
      <Modal
        visible={noticeModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setNoticeModal((prev) => ({ ...prev, visible: false }))}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.popupCard}>
            <View
              style={[
                styles.popupIconCircle,
                noticeModal.type === 'success'
                  ? { backgroundColor: colors.successSoft }
                  : noticeModal.type === 'error'
                  ? { backgroundColor: colors.dangerSoft }
                  : { backgroundColor: colors.warningSoft },
              ]}
            >
              <Icon
                name={
                  noticeModal.type === 'success'
                    ? 'checkmark-circle'
                    : noticeModal.type === 'error'
                    ? 'close-circle'
                    : 'alert-circle'
                }
                size={30}
                color={
                  noticeModal.type === 'success'
                    ? colors.success
                    : noticeModal.type === 'error'
                    ? colors.danger
                    : '#D97706'
                }
              />
            </View>
            <Text style={styles.popupTitle}>{noticeModal.title}</Text>
            <Text style={styles.popupMessage}>{noticeModal.message}</Text>
            <TouchableOpacity
              style={styles.popupSingleBtn}
              onPress={() => setNoticeModal((prev) => ({ ...prev, visible: false }))}
              activeOpacity={0.85}
            >
              <Text style={styles.modalSaveBtnText}>ตกลง</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      {/* Image Preview Modal */}
      <Modal
        visible={Boolean(previewImageUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewImageUrl(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.imagePreviewModalCard}>
            {previewImageUrl ? (
              <Image
                source={{ uri: previewImageUrl }}
                style={styles.imagePreviewModalImg}
                resizeMode="contain"
              />
            ) : null}
            <TouchableOpacity
              style={styles.popupSingleBtn}
              onPress={() => setPreviewImageUrl(null)}
              activeOpacity={0.85}
            >
              <Text style={styles.modalSaveBtnText}>ปิดภาพ</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  centerScreen: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  loadingText: {
    marginTop: spacing.sm,
    fontSize: fontSize.sm,
    color: colors.textSecondary,
  },
  deniedCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.xl,
    alignItems: 'center',
    ...shadow.md,
  },
  deniedIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  deniedTitle: {
    fontSize: fontSize.lg,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
  },
  deniedDesc: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
    lineHeight: 20,
  },
  primaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    backgroundColor: colors.primary,
    paddingVertical: 12,
    borderRadius: radius.md,
    gap: 6,
  },
  primaryActionBtnText: {
    color: colors.textOnPrimary,
    fontSize: fontSize.sm,
    fontWeight: '700',
  },
  secondaryActionBtn: {
    marginTop: spacing.sm,
    paddingVertical: 10,
  },
  secondaryActionBtnText: {
    color: colors.textSecondary,
    fontSize: fontSize.xs,
    fontWeight: '600',
  },
  header: {
    width: '100%',
    backgroundColor: '#0F172A',
    borderBottomWidth: 1,
    borderBottomColor: '#1E293B',
    paddingVertical: 12,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
  },
  headerMobile: {
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
  },
  headerInner: {
    width: '100%',
    maxWidth: 1120,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  adminShieldBadge: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  headerSub: {
    fontSize: 12,
    color: '#94A3B8',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerIconBtn: {
    padding: 9,
    borderRadius: radius.sm,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: radius.sm,
    backgroundColor: '#DC2626',
    gap: 5,
  },
  logoutBtnText: {
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  container: {
    width: '100%',
    maxWidth: 1120,
    alignSelf: 'center',
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  containerMobile: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
  },
  overviewGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 16,
  },
  overviewCard: {
    flex: 1,
    minWidth: 200,
    backgroundColor: colors.surface,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.sm,
  },
  overviewCardMobile: {
    flex: 1,
    minWidth: '46%',
    padding: 12,
  },
  overviewCardFullMobile: {
    flexBasis: '100%',
    minWidth: '100%',
    padding: 12,
  },
  overviewCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  kpiIconBox: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overviewLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  overviewVal: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
  },
  toolbarRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 16,
  },
  searchBar: {
    flex: 1,
    minWidth: 240,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 42,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    color: colors.text,
    marginLeft: 8,
    ...Platform.select({
      web: { outlineStyle: 'none' },
      default: {},
    }),
  },
  filterChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterChipActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  filterChipText: {
    fontSize: 12.5,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  storeRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 14,
    ...shadow.sm,
  },
  storeRowCardMobile: {
    flexDirection: 'column',
    alignItems: 'stretch',
    padding: 14,
    gap: 12,
  },
  storeMainContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    minWidth: 0,
  },
  storeRowCardPending: {
    borderColor: '#F59E0B',
    borderWidth: 1.5,
    backgroundColor: '#FFFDF7',
  },
  storeThumb: {
    width: 68,
    height: 68,
    borderRadius: 12,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  storeThumbMobile: {
    width: 56,
    height: 56,
    borderRadius: 10,
  },
  storeThumbPlaceholder: {
    width: 68,
    height: 68,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  storeInfoCol: {
    flex: 1,
    minWidth: 220,
    gap: 4,
  },
  storeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  storeOwnerLine: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  storeMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  storeMetaStat: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text,
  },
  storeMetaDivider: {
    fontSize: 12,
    color: colors.borderStrong,
  },
  storeMetaEmail: {
    fontSize: 12,
    color: colors.textMuted,
  },
  storeActionCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  storeActionColMobile: {
    width: '100%',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  approveBtn: {
    backgroundColor: '#059669',
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  approveBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  toggleStatusBtn: {
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleSuspendBtn: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
  },
  toggleActivateBtn: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primaryBorder,
  },
  toggleStatusBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  statusBadgePending: {
    backgroundColor: '#FEF3C7',
  },
  statusBadgeTextPending: {
    color: '#B45309',
  },
  centerBox: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  emptyBox: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.xl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  emptyText: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
  },
  itemCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    ...shadow.sm,
  },
  itemHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  titleBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  itemTitle: {
    fontSize: fontSize.md,
    fontWeight: '700',
    color: colors.text,
  },
  itemMetaText: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
    marginTop: 4,
  },
  itemSubId: {
    fontSize: 11,
    color: colors.textFaint,
    marginTop: 2,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  statusBadgeActive: {
    backgroundColor: colors.primarySoft,
  },
  statusBadgeSuspended: {
    backgroundColor: colors.dangerSoft,
  },
  statusBadgeAdmin: {
    backgroundColor: colors.primarySoft,
  },
  statusBadgeOwner: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  statusBadgeTextActive: {
    color: colors.primaryDark,
  },
  statusBadgeTextSuspended: {
    color: colors.danger,
  },
  metricsStrip: {
    flexDirection: 'row',
    backgroundColor: colors.background,
    borderRadius: radius.sm,
    padding: spacing.sm,
    marginTop: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  metricCol: {
    flex: 1,
  },
  metricLabel: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  metricVal: {
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.text,
    marginTop: 2,
  },
  ownerStoresList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  ownerStoreChip: {
    fontSize: 11,
    color: colors.textSecondary,
    backgroundColor: colors.background,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.sm,
  },
  cardActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  actionBtn: {
    flex: 1,
    minWidth: 140,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    gap: 6,
    borderWidth: 1,
  },
  actionBtnSuspend: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warningBorder,
  },
  actionBtnActivate: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primaryBorder,
  },
  actionBtnText: {
    fontSize: fontSize.xs,
    fontWeight: '700',
  },
  deleteIconBtn: {
    padding: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.dangerSoft,
  },
  roleSwitchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 4,
  },
  roleSwitchBtnText: {
    fontSize: fontSize.xs,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.md,
  },
  modalCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    ...shadow.md,
  },
  modalTitle: {
    fontSize: fontSize.md,
    fontWeight: '700',
    color: colors.text,
    marginBottom: spacing.xs,
  },
  inputLabel: {
    fontSize: fontSize.xs,
    fontWeight: '600',
    color: colors.text,
    marginTop: spacing.sm,
    marginBottom: 4,
  },
  textInput: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: fontSize.sm,
    color: colors.text,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  modalActionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: radius.md,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  modalCancelBtnText: {
    fontSize: fontSize.sm,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  modalSaveBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
  },
  modalSaveBtnText: {
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.textOnPrimary,
  },
  popupCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.md,
  },
  popupIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  popupTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
    marginBottom: 6,
  },
  popupMessage: {
    fontSize: 13.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 8,
  },
  deleteConfirmBox: {
    width: '100%',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
    marginTop: 10,
  },
  deleteConfirmLabel: {
    fontSize: 12.5,
    color: '#991B1B',
    marginBottom: 8,
    fontWeight: '600',
  },
  deleteKeyword: {
    fontWeight: '800',
    color: colors.danger,
  },
  deleteConfirmInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#FCA5A5',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.text,
    ...Platform.select({
      web: { outlineStyle: 'none' },
      default: {},
    }),
  },
  popupActionRow: {
    width: '100%',
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
  },
  popupCancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  popupCancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  popupConfirmBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  popupConfirmBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  popupBtnDisabled: {
    opacity: 0.45,
  },
  popupSingleBtn: {
    width: '100%',
    height: 44,
    borderRadius: 12,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 14,
  },
  adminGalleryRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 6,
  },
  adminGalleryThumb: {
    width: 38,
    height: 38,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  imagePreviewModalCard: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    alignItems: 'center',
    ...shadow.md,
  },
  imagePreviewModalImg: {
    width: '100%',
    height: 320,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
  },
  overviewCardSelected: {
    borderColor: colors.primary,
    borderWidth: 1.5,
  },
  overviewCardSelectedWarning: {
    borderColor: '#D97706',
    borderWidth: 1.5,
  },
  suspendReasonBox: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 5,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  suspendReasonText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: colors.danger,
    lineHeight: 17,
  },
  adminQuickToolsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  adminToolPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  adminToolPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  modalSubNote: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  presetReasonRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  presetReasonChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  presetReasonChipActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  presetReasonChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  presetReasonChipTextActive: {
    color: colors.primaryDark,
  },
  resetUsageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    backgroundColor: colors.primarySoft,
    marginBottom: 10,
  },
  resetUsageBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  mainTabBar: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  mainTabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
  },
  mainTabBtnActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  mainTabText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  mainTabTextActive: {
    color: '#FFFFFF',
  },
  unreadCountBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  unreadCountBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  chatWorkspace: {
    width: '100%',
  },
  chatSplitContainer: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    minHeight: 520,
    ...shadow.sm,
  },
  chatSplitMobile: {
    flexDirection: 'column',
    minHeight: 480,
  },
  chatListPane: {
    width: 320,
    borderRightWidth: 1,
    borderRightColor: colors.border,
    backgroundColor: '#FFFFFF',
  },
  chatDetailPane: {
    flex: 1,
    minHeight: 480,
    backgroundColor: '#F8FAFC',
    justifyContent: 'space-between',
  },
  chatEmptyPane: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 8,
  },
  chatEmptyTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
  },
  chatEmptyDesc: {
    fontSize: 12.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
  },
  threadRow: {
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    backgroundColor: '#FFFFFF',
  },
  threadRowSelected: {
    backgroundColor: colors.primarySoft,
  },
  threadTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
    gap: 6,
  },
  roleTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  roleTagOwner: {
    backgroundColor: '#D1FAE5',
  },
  roleTagStaff: {
    backgroundColor: '#FEF3C7',
  },
  roleTagText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  roleTagTextOwner: {
    color: '#065F46',
  },
  roleTagTextStaff: {
    color: '#92400E',
  },
  threadTime: {
    fontSize: 10.5,
    color: colors.textFaint,
  },
  threadNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  threadSenderName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  threadStoreName: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primaryDark,
    marginTop: 1,
  },
  threadLastMsg: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 3,
  },
  chatDetailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  chatMobileBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.primarySoft,
  },
  chatMobileBackText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  chatDetailName: {
    fontSize: 14.5,
    fontWeight: '800',
    color: colors.text,
  },
  chatDetailStore: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 1,
  },
  chatMessagesArea: {
    flex: 1,
    maxHeight: 420,
  },
  chatMessagesContent: {
    padding: 14,
    gap: 10,
    flexGrow: 1,
  },
  adminBubbleRow: {
    flexDirection: 'row',
    width: '100%',
  },
  adminBubble: {
    maxWidth: '78%',
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 15,
  },
  adminBubbleMe: {
    backgroundColor: '#0F172A',
    borderBottomRightRadius: 4,
  },
  adminBubbleOther: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: 4,
  },
  adminBubbleSender: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primaryDark,
    marginBottom: 2,
  },
  adminBubbleText: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  adminBubbleTime: {
    fontSize: 10,
    marginTop: 4,
    alignSelf: 'flex-end',
  },
  chatReplyBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    padding: 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  chatReplyInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 100,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.text,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  chatReplySendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 42,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: colors.primary,
  },
  chatReplySendText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
