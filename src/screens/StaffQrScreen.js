// src/screens/StaffQrScreen.js
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  SafeAreaView,
  StatusBar,
  ScrollView,
  Platform,
  TextInput,
  ActivityIndicator,
  Modal,
  Linking,
  useWindowDimensions,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import QRCode from 'react-native-qrcode-svg';
import { supabase } from '../lib/supabase';
import Icon from '../theme/Icon';
import { colors, spacing, radius, fontSize, shadow } from '../theme';
import { showAppAlert, showAppConfirm } from '../components/AppDialogHost';

const LINE_OA_ID = process.env.EXPO_PUBLIC_LINE_OA_ID || '@866xwulm';
const LINE_OA_URL = `https://line.me/R/ti/p/${LINE_OA_ID}`;

export default function StaffQrScreen({ store, onBack }) {
  const { width } = useWindowDimensions();
  const isDesktop = width >= 768;

  const restaurantId = store?.id || store?.restaurantId;
  const [restaurantName, setRestaurantName] = useState(
    store?.name || store?.restaurantName || 'ร้านค้าของคุณ'
  );
  const [storeCode, setStoreCode] = useState('');
  const [staffAccounts, setStaffAccounts] = useState([]);
  const [loadingStaff, setLoadingStaff] = useState(true);
  const [roleFilter, setRoleFilter] = useState('all'); // 'all' | 'cashier' | 'kitchen'

  // Modal เพิ่ม/แก้ไขบัญชีพนักงาน
  const [staffModalVisible, setStaffModalVisible] = useState(false);
  const [editingStaff, setEditingStaff] = useState(null);
  const [staffDisplayName, setStaffDisplayName] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffUsername, setStaffUsername] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [staffRoleInput, setStaffRoleInput] = useState('cashier');
  const [savingStaff, setSavingStaff] = useState(false);
  const [focusedField, setFocusedField] = useState(null);

  const formatPhoneDisplay = (raw) => {
    const d = String(raw || '').replace(/[^0-9]/g, '').slice(0, 10);
    if (d.length <= 3) return d;
    if (d.length <= 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
    return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  };

  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (restaurantId) {
      fetchStoreMeta();
      fetchStaffAccounts();
    }
  }, [restaurantId]);

  const fetchStoreMeta = async () => {
    try {
      const { data, error } = await supabase
        .from('restaurants')
        .select('name, store_code')
        .eq('id', restaurantId)
        .maybeSingle();
      if (!error && data && isMountedRef.current) {
        if (data.name) setRestaurantName(data.name);
        if (data.store_code) setStoreCode(data.store_code);
      }
    } catch (err) {
      console.warn('Fetch store code warning:', err);
    }
  };

  const fetchStaffAccounts = async () => {
    if (!restaurantId) return;
    try {
      setLoadingStaff(true);
      const { data, error } = await supabase
        .from('staff_accounts')
        .select('id, username, display_name, role, phone, line_user_id, is_active, created_at')
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      if (isMountedRef.current) {
        setStaffAccounts(data || []);
      }
    } catch (err) {
      console.warn('Fetch staff accounts warning:', err);
    } finally {
      if (isMountedRef.current) setLoadingStaff(false);
    }
  };

  const handleCopyStoreCode = async () => {
    if (!storeCode) return;
    try {
      if (Platform.OS === 'web' && navigator?.clipboard) {
        await navigator.clipboard.writeText(storeCode);
      } else {
        await Clipboard.setStringAsync(storeCode);
      }
      showAppAlert('คัดลอกสำเร็จ', `คัดลอกรหัสร้าน "${storeCode}" เรียบร้อยแล้ว`, {
        type: 'success',
      });
    } catch (err) {
      showAppAlert('เกิดข้อผิดพลาด', 'ไม่สามารถคัดลอกรหัสร้านได้', { type: 'error' });
    }
  };

  const openStaffModal = (staff = null) => {
    setEditingStaff(staff);
    setStaffDisplayName(staff?.display_name || '');
    setStaffPhone(staff?.phone ? formatPhoneDisplay(staff.phone) : '');
    setStaffUsername(staff?.username || '');
    setStaffPassword('');
    setShowPassword(false);
    setStaffRoleInput(staff?.role || 'cashier');
    setFocusedField(null);
    setStaffModalVisible(true);
  };

  const handleSaveStaffAccount = async () => {
    if (savingStaff) return;
    const cleanName = staffDisplayName.trim();
    const cleanPhone = staffPhone.replace(/[^0-9]/g, '');
    const cleanUser = staffUsername.trim().toLowerCase();

    if (!cleanName) {
      showAppAlert('ข้อมูลไม่ครบถ้วน', 'กรุณากรอกชื่อพนักงาน', { type: 'warning' });
      return;
    }
    if (cleanPhone.length < 9 || cleanPhone.length > 10) {
      showAppAlert('เบอร์โทรศัพท์ไม่ถูกต้อง', 'กรุณากรอกเบอร์โทรศัพท์พนักงาน 10 หลัก (สำหรับยืนยัน LINE OTP)', {
        type: 'warning',
      });
      return;
    }
    if (!editingStaff && cleanUser.length < 3) {
      showAppAlert('ข้อมูลไม่ครบถ้วน', 'กรุณากรอก Username อย่างน้อย 3 ตัวอักษร', {
        type: 'warning',
      });
      return;
    }
    if (
      !editingStaff &&
      staffAccounts.some((st) => String(st.username || '').trim().toLowerCase() === cleanUser)
    ) {
      showAppAlert(
        'Username ซ้ำ',
        `Username "@${cleanUser}" มีผู้ใช้งานแล้วในร้านนี้ กรุณาใช้ Username อื่น`,
        { type: 'warning' }
      );
      return;
    }
    if (!editingStaff && (staffPassword.length < 4 || staffPassword.length > 20)) {
      showAppAlert('ความยาวรหัสผ่านไม่ถูกต้อง', 'กรุณากรอกรหัสผ่านเริ่มต้นความยาว 4–20 ตัวอักษร', {
        type: 'warning',
      });
      return;
    }

    try {
      setSavingStaff(true);
      if (editingStaff) {
        const { error } = await supabase.rpc('owner_update_staff_account', {
          p_staff_id: editingStaff.id,
          p_display_name: cleanName,
          p_role: staffRoleInput,
          p_is_active: editingStaff.is_active,
          p_new_password: null,
          p_phone: cleanPhone,
        });
        if (error) throw error;
      } else {
        const { error } = await supabase.rpc('owner_create_staff_account', {
          p_restaurant_id: restaurantId,
          p_username: cleanUser,
          p_password: staffPassword,
          p_display_name: cleanName,
          p_role: staffRoleInput,
          p_phone: cleanPhone,
        });
        if (error) throw error;
      }

      if (isMountedRef.current) {
        setStaffModalVisible(false);
        fetchStaffAccounts();
      }
      showAppAlert(
        'สำเร็จ',
        editingStaff ? 'อัปเดตข้อมูลพนักงานเรียบร้อยแล้ว' : 'สร้างบัญชีพนักงานเรียบร้อยแล้ว',
        { type: 'success' }
      );
    } catch (err) {
      const rawMsg = String(err?.message || '');
      const isDuplicateUsername =
        err?.code === '23505' ||
        rawMsg.includes('idx_staff_accounts_unique_username') ||
        rawMsg.toLowerCase().includes('duplicate key');
      if (isDuplicateUsername) {
        showAppAlert(
          'Username ซ้ำ',
          `Username "@${cleanUser}" ถูกใช้งานแล้ว กรุณาเปลี่ยนเป็น Username อื่น`,
          { type: 'warning' }
        );
      } else {
        showAppAlert('เกิดข้อผิดพลาด', rawMsg || 'ไม่สามารถบันทึกบัญชีพนักงานได้', {
          type: 'error',
        });
      }
    } finally {
      if (isMountedRef.current) setSavingStaff(false);
    }
  };

  const handleToggleStaffActive = async (staff) => {
    try {
      const { error } = await supabase.rpc('owner_update_staff_account', {
        p_staff_id: staff.id,
        p_display_name: staff.display_name,
        p_role: staff.role,
        p_is_active: !staff.is_active,
        p_new_password: null,
      });
      if (error) throw error;
      fetchStaffAccounts();
    } catch (err) {
      showAppAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเปลี่ยนสถานะพนักงานได้', {
        type: 'error',
      });
    }
  };

  const handleUnlinkStaffLine = (staff) => {
    showAppConfirm(
      'ปลดการผูก LINE พนักงาน',
      `ต้องการปลดการผูก LINE ของ "${staff.display_name}" (@${staff.username}) ใช่หรือไม่?\n\nหลังจากปลดแล้ว พนักงานสามารถส่งเบอร์โทรศัพท์เข้าแชท LINE OA เพื่อผูกบัญชี LINE ใหม่ได้ทันที`,
      async () => {
        try {
          const { error } = await supabase
            .from('staff_accounts')
            .update({ line_user_id: null, line_linked_at: null })
            .eq('id', staff.id);
          if (error) throw error;
          fetchStaffAccounts();
          showAppAlert(
            'ปลดผูก LINE สำเร็จ',
            `ปลดการผูก LINE ของ "${staff.display_name}" เรียบร้อยแล้ว`,
            { type: 'success' }
          );
        } catch (err) {
          showAppAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถปลดผูก LINE ได้', {
            type: 'error',
          });
        }
      },
      { tone: 'warning', confirmLabel: 'ยืนยันปลดผูก LINE', requireDeleteWord: false }
    );
  };

  const handleDeleteStaffAccount = (staff) => {
    showAppConfirm(
      'ยืนยันการลบบัญชีพนักงาน',
      `ต้องการลบบัญชี "${staff.display_name}" (@${staff.username}) ใช่หรือไม่?`,
      async () => {
        try {
          const { error } = await supabase
            .from('staff_accounts')
            .delete()
            .eq('id', staff.id);
          if (error) throw error;
          fetchStaffAccounts();
          showAppAlert('สำเร็จ', `ลบบัญชี "${staff.display_name}" เรียบร้อยแล้ว`, {
            type: 'success',
          });
        } catch (err) {
          showAppAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถลบบัญชีพนักงานได้', {
            type: 'error',
          });
        }
      },
      { tone: 'danger', confirmLabel: 'ลบบัญชี' }
    );
  };

  const cashierCount = useMemo(
    () => staffAccounts.filter((s) => s.role !== 'kitchen').length,
    [staffAccounts]
  );
  const kitchenCount = useMemo(
    () => staffAccounts.filter((s) => s.role === 'kitchen').length,
    [staffAccounts]
  );

  const filteredStaff = useMemo(() => {
    if (roleFilter === 'all') return staffAccounts;
    if (roleFilter === 'kitchen') return staffAccounts.filter((s) => s.role === 'kitchen');
    return staffAccounts.filter((s) => s.role !== 'kitchen');
  }, [staffAccounts, roleFilter]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.surface} />

      {/* Top Header */}
      <View style={[styles.header, isDesktop && styles.headerDesktop]}>
        <TouchableOpacity style={styles.backBtn} onPress={onBack} activeOpacity={0.75}>
          <Icon name="chevron-back" size={18} color={colors.primaryDark} />
          <Text style={styles.backBtnText}>
            {isDesktop ? 'กลับแดชบอร์ด' : 'แดชบอร์ด'}
          </Text>
        </TouchableOpacity>

        <Text style={styles.headerTitle} numberOfLines={1}>
          พนักงาน & รหัสเข้างาน
        </Text>

        {isDesktop ? (
          <TouchableOpacity
            style={styles.topAddBtn}
            onPress={() => openStaffModal(null)}
            activeOpacity={0.85}
          >
            <Icon name="person-add-outline" size={16} color="#FFFFFF" />
            <Text style={styles.topAddBtnText}>เพิ่มพนักงานใหม่</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 76 }} />
        )}
      </View>

      <ScrollView
        contentContainerStyle={[styles.scrollContainer, isDesktop && styles.scrollContainerDesktop]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.contentWrap, isDesktop && styles.contentWrapDesktop]}>
          {/* Top Hero Row: Store Code Card + (Desktop) Stats Summary Card */}
          <View style={[styles.heroRow, isDesktop && styles.heroRowDesktop]}>
            <View style={[styles.storeCodeCard, isDesktop && { flex: 1 }]}>
              <View style={styles.storeCodeTopRow}>
                <View style={{ flex: 1 }}>
                  <View style={styles.storeCodeLabelRow}>
                    <Icon name="key-outline" size={14} color="#34D399" />
                    <Text style={styles.storeCodeLabel}>
                      รหัสร้านสำหรับให้พนักงานเข้าสู่ระบบ
                    </Text>
                  </View>
                  <Text style={[styles.storeCodeVal, isDesktop && { fontSize: 30 }]}>
                    {storeCode || 'กำลังโหลด...'}
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.copyCodeBtn}
                  onPress={handleCopyStoreCode}
                  activeOpacity={0.85}
                >
                  <Icon name="copy-outline" size={16} color="#FFFFFF" />
                  <Text style={styles.copyCodeBtnText}>
                    {isDesktop ? 'คัดลอกรหัส' : 'คัดลอก'}
                  </Text>
                </TouchableOpacity>
              </View>
              <View style={styles.storeCodeGuideBox}>
                <Text style={styles.storeCodeGuideTitle}>วิธีใช้รหัสร้านนี้ (3 ขั้นตอนง่ายๆ):</Text>
                <Text style={styles.storeCodeGuideStep}>1. ส่งรหัสร้านนี้ให้พนักงาน (เช่น ส่งทางแชท LINE)</Text>
                <Text style={styles.storeCodeGuideStep}>2. พนักงานกดเข้าเมนู "พนักงาน" ที่หน้าแรกของแอป</Text>
                <Text style={styles.storeCodeGuideStep}>3. กรอก รหัสร้าน + ชื่อผู้ใช้ (Username) + รหัสผ่าน เพื่อเข้าทำงาน</Text>
              </View>
            </View>

            {isDesktop && (
              <View style={styles.statsCard}>
                <View style={styles.statCol}>
                  <Text style={[styles.statVal, { color: colors.text }]}>
                    {staffAccounts.length}
                  </Text>
                  <Text style={styles.statLbl}>ทั้งหมด</Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statCol}>
                  <Text style={[styles.statVal, { color: colors.info }]}>
                    {cashierCount}
                  </Text>
                  <Text style={styles.statLbl}>แคชเชียร์</Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statCol}>
                  <Text style={[styles.statVal, { color: colors.warning }]}>
                    {kitchenCount}
                  </Text>
                  <Text style={styles.statLbl}>พนักงานครัว</Text>
                </View>
              </View>
            )}
          </View>

          {/* LINE OA QR Card สำหรับให้พนักงานสแกนเพิ่มเพื่อนรับรหัส OTP */}
          <View style={styles.lineOaCard}>
            <View style={styles.lineQrBox}>
              <QRCode value={LINE_OA_URL} size={84} />
            </View>
            <View style={styles.lineOaInfo}>
              <View style={styles.lineOaTitleRow}>
                <Icon name="chatbubble-ellipses" size={16} color="#06C755" />
                <Text style={styles.lineOaTitle}>LINE OA รับรหัส OTP พนักงาน</Text>
                <View style={styles.lineOaIdBadge}>
                  <Text style={styles.lineOaIdText}>{LINE_OA_ID}</Text>
                </View>
              </View>
              <Text style={styles.lineOaDesc}>
                ให้พนักงานสแกน QR นี้เพื่อเพิ่มเพื่อน LINE OA แล้วพิมพ์เบอร์โทรศัพท์ 10 หลักที่ลงทะเบียนไว้ส่งในแชท เพื่อผูกบัญชีรับรหัส OTP
              </Text>
              <View style={styles.lineOaBtnRow}>
                <TouchableOpacity
                  style={styles.lineOpenBtn}
                  onPress={() => Linking.openURL(LINE_OA_URL)}
                  activeOpacity={0.85}
                >
                  <Icon name="open-outline" size={14} color="#FFFFFF" />
                  <Text style={styles.lineOpenBtnText}>เปิด LINE เพิ่มเพื่อน</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.lineCopyBtn}
                  onPress={async () => {
                    await Clipboard.setStringAsync(LINE_OA_URL);
                    showAppAlert('คัดลอกแล้ว', `คัดลอกลิงก์เพิ่มเพื่อน LINE OA (${LINE_OA_ID}) เรียบร้อยแล้ว`, {
                      type: 'success',
                    });
                  }}
                  activeOpacity={0.8}
                >
                  <Icon name="copy-outline" size={14} color={colors.textSecondary} />
                  <Text style={styles.lineCopyBtnText}>คัดลอกลิงก์</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* Section Title + Add Button (Mobile) + Filter Pills */}
          <View style={[styles.sectionBar, isDesktop && styles.sectionBarDesktop]}>
            <View style={styles.sectionTitleLine}>
              <Text style={styles.sectionTitle}>
                บัญชีพนักงานในร้าน ({staffAccounts.length}
                {isDesktop ? ' คน' : ''})
              </Text>
              {!isDesktop && (
                <TouchableOpacity
                  style={styles.mobileAddBtn}
                  onPress={() => openStaffModal(null)}
                  activeOpacity={0.85}
                >
                  <Icon name="person-add-outline" size={15} color="#FFFFFF" />
                  <Text style={styles.mobileAddBtnText}>เพิ่มพนักงาน</Text>
                </TouchableOpacity>
              )}
            </View>

            <View style={styles.filterPillsRow}>
              {[
                { key: 'all', label: `ทั้งหมด (${staffAccounts.length})` },
                { key: 'cashier', label: `แคชเชียร์ (${cashierCount})` },
                {
                  key: 'kitchen',
                  label: `${isDesktop ? 'พนักงานครัว' : 'ครัว'} (${kitchenCount})`,
                },
              ].map((pill) => {
                const active = roleFilter === pill.key;
                return (
                  <TouchableOpacity
                    key={pill.key}
                    style={[styles.filterPill, active && styles.filterPillActive]}
                    onPress={() => setRoleFilter(pill.key)}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[styles.filterPillText, active && styles.filterPillTextActive]}
                    >
                      {pill.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Staff Cards List / 2-Column Grid */}
          {loadingStaff ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={styles.loadingText}>กำลังโหลดรายชื่อพนักงาน...</Text>
            </View>
          ) : filteredStaff.length === 0 ? (
            <View style={styles.emptyCard}>
              <View style={styles.emptyIconCircle}>
                <Icon name="people-outline" size={30} color={colors.textFaint} />
              </View>
              <Text style={styles.emptyTitle}>
                {staffAccounts.length === 0
                  ? 'ยังไม่มีบัญชีพนักงานในร้าน'
                  : 'ไม่พบพนักงานในตำแหน่งที่เลือก'}
              </Text>
              <Text style={styles.emptyDesc}>
                กดปุ่ม "เพิ่มพนักงาน" เพื่อสร้าง Username, Password และกำหนดบทบาท (แคชเชียร์ / พนักงานครัว)
              </Text>
            </View>
          ) : (
            <View style={[styles.cardsGrid, isDesktop && styles.cardsGridDesktop]}>
              {filteredStaff.map((st) => {
                const isKitchen = st.role === 'kitchen';
                const isActive = st.is_active !== false;
                return (
                  <View
                    key={st.id}
                    style={[
                      styles.staffCard,
                      isDesktop && styles.staffCardDesktop,
                      !isActive && styles.staffCardInactive,
                    ]}
                  >
                    <View style={styles.staffTopRow}>
                      <View
                        style={[
                          styles.staffAvatar,
                          {
                            backgroundColor: isKitchen ? '#FEF3C7' : '#DBEAFE',
                          },
                        ]}
                      >
                        <Icon
                          name={isKitchen ? 'flame-outline' : 'cash-outline'}
                          size={21}
                          color={isKitchen ? '#D97706' : '#2563EB'}
                        />
                      </View>

                      <View style={{ flex: 1 }}>
                        <View style={styles.staffNameLine}>
                          <Text style={styles.staffName} numberOfLines={1}>
                            {st.display_name}
                          </Text>
                          <View
                            style={[
                              styles.roleBadge,
                              { backgroundColor: isKitchen ? '#FEF3C7' : '#EFF6FF' },
                            ]}
                          >
                            <Text
                              style={[
                                styles.roleBadgeText,
                                { color: isKitchen ? '#B45309' : '#2563EB' },
                              ]}
                            >
                              {isKitchen ? 'พนักงานครัว' : 'แคชเชียร์'}
                            </Text>
                          </View>
                        </View>

                        <View style={styles.staffMetaLine}>
                          <Text style={styles.staffUsername}>@{st.username}</Text>
                          {st.phone ? (
                            <Text style={styles.staffPhoneText}>
                              • {formatPhoneDisplay(st.phone)}
                            </Text>
                          ) : null}
                        </View>

                        <View style={styles.staffStatusLine}>
                          <View style={styles.statusInline}>
                            <View
                              style={[
                                styles.statusDot,
                                { backgroundColor: isActive ? colors.primary : colors.danger },
                              ]}
                            />
                            <Text
                              style={[
                                styles.statusText,
                                { color: isActive ? colors.primaryDark : colors.danger },
                              ]}
                            >
                              {isActive ? 'ใช้งานปกติ' : 'ปิดใช้งานชั่วคราว'}
                            </Text>
                          </View>

                          <View
                            style={[
                              styles.lineBadge,
                              st.line_user_id ? styles.lineBadgeLinked : styles.lineBadgeUnlinked,
                            ]}
                          >
                            <Icon
                              name={st.line_user_id ? 'chatbubble-ellipses' : 'chatbubble-outline'}
                              size={11}
                              color={st.line_user_id ? '#15803D' : colors.textMuted}
                            />
                            <Text
                              style={[
                                styles.lineBadgeText,
                                st.line_user_id && { color: '#15803D' },
                              ]}
                            >
                              {st.line_user_id ? 'ผูก LINE แล้ว' : 'ยังไม่ผูก LINE'}
                            </Text>
                          </View>

                          {st.line_user_id ? (
                            <TouchableOpacity
                              onPress={() => handleUnlinkStaffLine(st)}
                              activeOpacity={0.75}
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 3,
                                backgroundColor: colors.warningSoft,
                                borderWidth: 1,
                                borderColor: colors.warningBorder,
                                paddingHorizontal: 8,
                                paddingVertical: 3,
                                borderRadius: 999,
                              }}
                            >
                              <Icon name="unlink-outline" size={11} color={colors.warning} />
                              <Text style={{ fontSize: 11, fontWeight: '700', color: colors.warning }}>
                                ปลดผูก LINE
                              </Text>
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      </View>
                    </View>

                    <View style={styles.cardDivider} />

                    <View style={styles.cardActionRow}>
                      <TouchableOpacity
                        style={[
                          styles.toggleActiveBtn,
                          !isActive && styles.toggleActiveBtnEnable,
                        ]}
                        onPress={() => handleToggleStaffActive(st)}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.toggleActiveBtnText,
                            !isActive && { color: colors.primaryDark },
                          ]}
                        >
                          {isActive ? 'ปิดใช้งานชั่วคราว' : 'เปิดใช้งานอีกครั้ง'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.editBtn}
                        onPress={() => openStaffModal(st)}
                        activeOpacity={0.8}
                      >
                        <Icon name="create-outline" size={15} color={colors.info} />
                        <Text style={styles.editBtnText}>แก้ไข</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.deleteBtn}
                        onPress={() => handleDeleteStaffAccount(st)}
                        activeOpacity={0.8}
                      >
                        <Icon name="trash-outline" size={15} color={colors.danger} />
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      {/* ================= ADD / EDIT STAFF MODAL ================= */}
      <Modal
        visible={staffModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !savingStaff && setStaffModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderLeft}>
                <View style={styles.modalIconBox}>
                  <Icon
                    name={editingStaff ? 'create-outline' : 'person-add-outline'}
                    size={20}
                    color={colors.primaryDark}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.modalTitle}>
                    {editingStaff ? 'แก้ไขข้อมูลพนักงาน' : 'เพิ่มบัญชีพนักงานใหม่'}
                  </Text>
                  <View style={styles.modalStoreRow}>
                    <Icon name="storefront-outline" size={12} color={colors.textMuted} />
                    <Text style={styles.modalStoreText} numberOfLines={1}>
                      ร้าน: {restaurantName}
                    </Text>
                  </View>
                </View>
              </View>

              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => !savingStaff && setStaffModalVisible(false)}
              >
                <Icon name="close" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <View style={styles.modalDivider} />

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* ชื่อพนักงาน */}
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>
                  ชื่อพนักงาน <Text style={styles.reqStar}>*</Text>
                </Text>
                <View
                  style={[
                    styles.inputBox,
                    focusedField === 'name' && styles.inputBoxFocused,
                  ]}
                >
                  <Icon
                    name="person-outline"
                    size={18}
                    color={focusedField === 'name' ? colors.primary : colors.textFaint}
                  />
                  <TextInput
                    style={styles.textInput}
                    value={staffDisplayName}
                    onChangeText={setStaffDisplayName}
                    onFocus={() => setFocusedField('name')}
                    onBlur={() => setFocusedField(null)}
                    placeholder="เช่น สมหญิง, เชฟต้น"
                    placeholderTextColor={colors.textFaint}
                    maxLength={50}
                  />
                </View>
              </View>

              {/* เบอร์โทรศัพท์พนักงาน (ใช้ยืนยัน LINE OTP) */}
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>
                  เบอร์โทรศัพท์พนักงาน (สำหรับผูก LINE OTP) <Text style={styles.reqStar}>*</Text>
                </Text>
                <View
                  style={[
                    styles.inputBox,
                    focusedField === 'phone' && styles.inputBoxFocused,
                  ]}
                >
                  <Icon
                    name="call-outline"
                    size={18}
                    color={focusedField === 'phone' ? colors.primary : colors.textFaint}
                  />
                  <TextInput
                    style={styles.textInput}
                    value={staffPhone}
                    onChangeText={(txt) => setStaffPhone(formatPhoneDisplay(txt))}
                    onFocus={() => setFocusedField('phone')}
                    onBlur={() => setFocusedField(null)}
                    keyboardType="phone-pad"
                    placeholder="08X-XXX-XXXX"
                    placeholderTextColor={colors.textFaint}
                    maxLength={12}
                  />
                </View>
              </View>

              {/* Username (ล็อกไม่ให้แก้ตอนแก้ไขเพื่อความปลอดภัย) */}
              <View style={styles.fieldGroup}>
                <View style={styles.fieldLabelRow}>
                  <Text style={styles.fieldLabel}>
                    Username เข้าสู่ระบบ (ภาษาอังกฤษ/ตัวเลข){' '}
                    {!editingStaff && <Text style={styles.reqStar}>*</Text>}
                  </Text>
                  {editingStaff && (
                    <Text style={styles.lockedHint}>ล็อกไว้ไม่ให้เปลี่ยน</Text>
                  )}
                </View>
                <View
                  style={[
                    styles.inputBox,
                    focusedField === 'username' && styles.inputBoxFocused,
                    editingStaff && styles.inputBoxDisabled,
                  ]}
                >
                  <Icon
                    name={editingStaff ? 'lock-closed-outline' : 'at-outline'}
                    size={18}
                    color={
                      editingStaff
                        ? colors.textFaint
                        : focusedField === 'username'
                          ? colors.primary
                          : colors.textFaint
                    }
                  />
                  <TextInput
                    style={[styles.textInput, editingStaff && { color: colors.textMuted }]}
                    value={staffUsername}
                    onChangeText={(txt) =>
                      setStaffUsername(txt.replace(/[^a-zA-Z0-9._-]/g, ''))
                    }
                    onFocus={() => setFocusedField('username')}
                    onBlur={() => setFocusedField(null)}
                    editable={!editingStaff}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="เช่น somying01"
                    placeholderTextColor={colors.textFaint}
                    maxLength={40}
                  />
                </View>
              </View>

              {/* รหัสผ่าน: เจ้าของร้านตั้งได้เฉพาะครั้งแรกตอนสร้างบัญชีเท่านั้น */}
              {!editingStaff ? (
                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>
                    รหัสผ่านเริ่มต้น (ตั้งครั้งแรกเท่านั้น) <Text style={styles.reqStar}>*</Text>
                  </Text>
                  <View
                    style={[
                      styles.inputBox,
                      focusedField === 'password' && styles.inputBoxFocused,
                    ]}
                  >
                    <Icon
                      name="lock-closed-outline"
                      size={18}
                      color={focusedField === 'password' ? colors.primary : colors.textFaint}
                    />
                    <TextInput
                      style={styles.textInput}
                      value={staffPassword}
                      onChangeText={setStaffPassword}
                      onFocus={() => setFocusedField('password')}
                      onBlur={() => setFocusedField(null)}
                      secureTextEntry={!showPassword}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder="ความยาว 4–20 ตัวอักษร"
                      placeholderTextColor={colors.textFaint}
                      maxLength={20}
                    />
                    <TouchableOpacity
                      onPress={() => setShowPassword((prev) => !prev)}
                      style={styles.eyeBtn}
                      activeOpacity={0.7}
                    >
                      <Icon
                        name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                        size={19}
                        color={colors.textMuted}
                      />
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View style={styles.passwordPolicyNote}>
                  <Icon name="shield-checkmark-outline" size={16} color={colors.primaryDark} />
                  <Text style={styles.passwordPolicyText}>
                    รหัสผ่านเป็นสิทธิ์ส่วนตัวของพนักงาน — พนักงานสามารถเปลี่ยนรหัสผ่านเองได้ผ่าน LINE OTP จากหน้าเข้าสู่ระบบ
                  </Text>
                </View>
              )}

              {/* เลือกบทบาทหน้าที่เป็นการ์ด */}
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>
                  กำหนดบทบาทหน้าที่ <Text style={styles.reqStar}>*</Text>
                </Text>
                <View style={styles.roleCardsRow}>
                  <TouchableOpacity
                    style={[
                      styles.roleCard,
                      staffRoleInput === 'cashier' && styles.roleCardCashierActive,
                    ]}
                    onPress={() => setStaffRoleInput('cashier')}
                    activeOpacity={0.85}
                  >
                    <View style={styles.roleCardTop}>
                      <View
                        style={[
                          styles.roleCardIcon,
                          staffRoleInput === 'cashier' && { backgroundColor: '#FFFFFF' },
                        ]}
                      >
                        <Icon
                          name="cash-outline"
                          size={18}
                          color={
                            staffRoleInput === 'cashier' ? colors.primary : colors.textMuted
                          }
                        />
                      </View>
                      {staffRoleInput === 'cashier' && (
                        <Icon name="checkmark-circle" size={20} color={colors.primary} />
                      )}
                    </View>
                    <Text
                      style={[
                        styles.roleCardTitle,
                        staffRoleInput === 'cashier' && { color: colors.text },
                      ]}
                    >
                      แคชเชียร์
                    </Text>
                    <Text style={styles.roleCardDesc}>รับออเดอร์ • เช็กบิล</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.roleCard,
                      staffRoleInput === 'kitchen' && styles.roleCardKitchenActive,
                    ]}
                    onPress={() => setStaffRoleInput('kitchen')}
                    activeOpacity={0.85}
                  >
                    <View style={styles.roleCardTop}>
                      <View
                        style={[
                          styles.roleCardIcon,
                          staffRoleInput === 'kitchen' && { backgroundColor: '#FFFFFF' },
                        ]}
                      >
                        <Icon
                          name="flame-outline"
                          size={18}
                          color={
                            staffRoleInput === 'kitchen' ? colors.warning : colors.textMuted
                          }
                        />
                      </View>
                      {staffRoleInput === 'kitchen' && (
                        <Icon name="checkmark-circle" size={20} color={colors.warning} />
                      )}
                    </View>
                    <Text
                      style={[
                        styles.roleCardTitle,
                        staffRoleInput === 'kitchen' && { color: colors.text },
                      ]}
                    >
                      พนักงานครัว
                    </Text>
                    <Text style={styles.roleCardDesc}>ดูคิวอาหาร • ปรุงเสร็จ</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </ScrollView>

            <View style={styles.modalDivider} />

            {/* Modal Footer */}
            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setStaffModalVisible(false)}
                disabled={savingStaff}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalSaveBtn, savingStaff && { opacity: 0.7 }]}
                onPress={handleSaveStaffAccount}
                disabled={savingStaff}
                activeOpacity={0.85}
              >
                {savingStaff ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalSaveText}>
                    {editingStaff ? 'บันทึกการแก้ไข' : 'สร้างบัญชี'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    gap: 8,
  },
  headerDesktop: {
    paddingHorizontal: 28,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: 10,
    backgroundColor: colors.primarySoft,
    borderRadius: 10,
  },
  backBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryDark,
    marginLeft: 2,
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 15.5,
    fontWeight: '800',
    color: colors.text,
  },
  topAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  topAddBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  scrollContainer: {
    padding: 16,
    paddingBottom: 40,
    alignItems: 'center',
  },
  scrollContainerDesktop: {
    paddingHorizontal: 32,
    paddingTop: 28,
  },
  contentWrap: {
    width: '100%',
  },
  contentWrapDesktop: {
    maxWidth: 960,
  },

  /* Hero Row */
  heroRow: {
    gap: 14,
    marginBottom: 18,
  },
  heroRowDesktop: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 16,
    marginBottom: 24,
  },
  storeCodeCard: {
    width: '100%',
    backgroundColor: '#0F172A',
    borderRadius: 18,
    padding: 18,
    gap: 10,
    ...shadow.card,
  },
  storeCodeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  storeCodeLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  storeCodeLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94A3B8',
  },
  storeCodeVal: {
    fontSize: 26,
    fontWeight: '800',
    color: '#34D399',
    letterSpacing: 1,
    marginTop: 2,
  },
  storeCodeHint: {
    fontSize: 12,
    color: '#CBD5E1',
    lineHeight: 18,
  },
  copyCodeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  copyCodeBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  statsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 22,
    paddingVertical: 18,
    gap: 20,
    ...shadow.sm,
  },
  statCol: {
    alignItems: 'center',
    minWidth: 56,
  },
  statVal: {
    fontSize: 24,
    fontWeight: '800',
  },
  statLbl: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textMuted,
    marginTop: 2,
  },
  statDivider: {
    width: 1,
    height: 36,
    backgroundColor: colors.borderLight,
  },

  /* Section Header + Filters */
  sectionBar: {
    gap: 10,
    marginBottom: 14,
  },
  sectionBarDesktop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  sectionTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  mobileAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  mobileAddBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  filterPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterPillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },

  /* Loading & Empty */
  loadingBox: {
    paddingVertical: 48,
    alignItems: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    color: colors.textMuted,
  },
  emptyCard: {
    width: '100%',
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 32,
    alignItems: 'center',
    ...shadow.sm,
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  emptyTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: colors.text,
  },
  emptyDesc: {
    fontSize: 12.5,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 19,
  },

  /* Staff Cards Grid */
  cardsGrid: {
    width: '100%',
    gap: 12,
  },
  cardsGridDesktop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 16,
  },
  staffCard: {
    width: '100%',
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 15,
    ...shadow.sm,
  },
  staffCardDesktop: {
    width: '48.8%',
  },
  staffCardInactive: {
    borderColor: '#FCA5A5',
  },
  staffTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  staffAvatar: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  staffNameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  staffName: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  roleBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  roleBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  staffMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  staffUsername: {
    fontSize: 12.5,
    fontWeight: '500',
    color: colors.textMuted,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginLeft: 2,
  },
  statusText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  cardDivider: {
    height: 1,
    backgroundColor: colors.borderLight,
    marginVertical: 12,
  },
  cardActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toggleActiveBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 9,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  toggleActiveBtnEnable: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primaryBorder,
  },
  toggleActiveBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  editBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 9,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  editBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.info,
  },
  deleteBtn: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 9,
    backgroundColor: '#FFF1F2',
    borderWidth: 1,
    borderColor: '#FECDD3',
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Modal */
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '90%',
    backgroundColor: colors.surface,
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.raised,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  modalHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 12,
  },
  modalIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalTitle: {
    fontSize: 16.5,
    fontWeight: '800',
    color: colors.text,
  },
  modalStoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  modalStoreText: {
    fontSize: 12,
    color: colors.textMuted,
    fontWeight: '500',
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalDivider: {
    height: 1,
    backgroundColor: colors.borderLight,
    marginVertical: 14,
  },

  fieldGroup: {
    marginBottom: 13,
  },
  fieldLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 6,
  },
  reqStar: {
    color: colors.danger,
  },
  lockedHint: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textFaint,
    marginBottom: 6,
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 46,
  },
  inputBoxFocused: {
    backgroundColor: '#FFFFFF',
    borderColor: colors.primary,
    borderWidth: 1.5,
  },
  inputBoxDisabled: {
    backgroundColor: '#F1F5F9',
    borderColor: colors.borderLight,
  },
  textInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    color: colors.text,
    paddingVertical: 10,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  eyeBtn: {
    padding: 4,
  },

  roleCardsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  roleCard: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 12,
    gap: 6,
  },
  roleCardCashierActive: {
    backgroundColor: '#ECFDF5',
    borderColor: colors.primary,
    borderWidth: 1.8,
  },
  roleCardKitchenActive: {
    backgroundColor: '#FFFBEB',
    borderColor: colors.warning,
    borderWidth: 1.8,
  },
  roleCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  roleCardIcon: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roleCardTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textSecondary,
  },
  roleCardDesc: {
    fontSize: 11.5,
    color: colors.textMuted,
  },

  modalFooter: {
    flexDirection: 'row',
    gap: 10,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  modalSaveBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSaveText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  staffPhoneText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  staffStatusLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 5,
  },
  statusInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  lineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  lineBadgeLinked: {
    backgroundColor: '#DCFCE7',
  },
  lineBadgeUnlinked: {
    backgroundColor: colors.surfaceSubtle,
  },
  lineBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.textMuted,
  },
  passwordPolicyNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: 12,
    padding: 11,
    marginBottom: 13,
  },
  passwordPolicyText: {
    flex: 1,
    fontSize: 11.5,
    color: colors.primaryDark,
    lineHeight: 17,
    fontWeight: '500',
  },
  lineOaCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: radius.lg,
    padding: 14,
    marginBottom: 18,
    ...shadow.sm,
  },
  lineQrBox: {
    padding: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lineOaInfo: {
    flex: 1,
    minWidth: 0,
  },
  lineOaTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 4,
  },
  lineOaTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  lineOaIdBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  lineOaIdText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  lineOaDesc: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 17,
    marginBottom: 10,
  },
  lineOaBtnRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  lineOpenBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#06C755',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9,
  },
  lineOpenBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  lineCopyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 9,
  },
  lineCopyBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  storeCodeGuideBox: {
    marginTop: 12,
    padding: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    gap: 3,
  },
  storeCodeGuideTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#A7F3D0',
    marginBottom: 2,
  },
  storeCodeGuideStep: {
    fontSize: 11.5,
    color: '#E2E8F0',
    lineHeight: 17,
  },
});
