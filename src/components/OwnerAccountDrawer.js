// src/components/OwnerAccountDrawer.js
import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  Modal,
  Animated,
  Dimensions,
  TextInput,
  ActivityIndicator,
  ScrollView,
  Linking,
  Platform,
  KeyboardAvoidingView,
  useWindowDimensions,
} from 'react-native';
import { supabase } from '../lib/supabase';
import Icon from '../theme/Icon';
import { colors, spacing, radius, fontSize, shadow } from '../theme';
import { showAppAlert } from './AppDialogHost';
import SupportChatModal from './SupportChatModal';

const LINE_OA_ID = process.env.EXPO_PUBLIC_LINE_OA_ID || '@866xwulm';
const LINE_OA_URL = `https://line.me/R/ti/p/${LINE_OA_ID}`;

/**
 * ปุ่มมุมขวาบน "บัญชีฉัน" ใช้เหมือนกันทั้งหน้าเลือกร้านและหน้าแดชบอร์ดร้าน
 */
export function OwnerAccountButton({ onPress, compact = false }) {
  return (
    <TouchableOpacity
      style={[styles.triggerBtn, compact && styles.triggerBtnCompact]}
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel="บัญชีฉัน"
    >
      <Icon name="person-circle-outline" size={compact ? 18 : 20} color={colors.primary} />
      <Text style={[styles.triggerBtnText, compact && styles.triggerBtnTextCompact]} numberOfLines={1}>
        บัญชีฉัน
      </Text>
    </TouchableOpacity>
  );
}

/**
 * แถบสไลด์ด้านขวา (Side Drawer) สำหรับเมนูบัญชีเจ้าของร้าน:
 * - แชทกับผู้พัฒนา (LINE OA)
 * - เปลี่ยนรหัสผ่าน
 * - ออกจากระบบ
 * - ลบบัญชีถาวร (ต้องพิมพ์ delete)
 */
export default function OwnerAccountDrawer({ visible, onClose, session, onLogout }) {
  const { width: windowWidth } = useWindowDimensions();
  const drawerWidth = Math.min(Math.round(windowWidth * 0.86), 380);

  const [rendered, setRendered] = useState(visible);
  const [view, setView] = useState('menu'); // 'menu' | 'change_password' | 'delete_account'
  const [chatModalVisible, setChatModalVisible] = useState(false);

  // State เปลี่ยนรหัสผ่าน
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  // State ลบบัญชีถาวร
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  const slideAnim = useRef(new Animated.Value(drawerWidth)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (visible) {
      setRendered(true);
      setView('menu');
      setNewPassword('');
      setConfirmPassword('');
      setShowNewPass(false);
      setShowConfirmPass(false);
      setPasswordError('');
      setDeleteConfirmText('');
      setDeleteError('');
      slideAnim.setValue(drawerWidth);
      fadeAnim.setValue(0);
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: 0,
          duration: 220,
          useNativeDriver: true,
        }),
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 200,
          useNativeDriver: true,
        }),
      ]).start();
    } else if (rendered) {
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: drawerWidth,
          duration: 190,
          useNativeDriver: true,
        }),
        Animated.timing(fadeAnim, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished && isMountedRef.current) {
          setRendered(false);
        }
      });
    }
  }, [visible, drawerWidth]);

  const handleClose = () => {
    if (savingPassword || deletingAccount) return;
    if (onClose) onClose();
  };

  const handleOpenSupportChat = () => {
    if (onClose) onClose();
    setTimeout(() => {
      if (isMountedRef.current) setChatModalVisible(true);
    }, 180);
  };

  const handleLogoutPress = async () => {
    if (onClose) onClose();
    if (onLogout) {
      await onLogout();
    } else {
      await supabase.auth.signOut();
    }
  };

  const handleSavePassword = async () => {
    if (savingPassword) return;
    setPasswordError('');

    if (!newPassword || newPassword.length < 6 || newPassword.length > 20) {
      setPasswordError('รหัสผ่านใหม่ต้องมีความยาว 6–20 ตัวอักษร');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน');
      return;
    }

    try {
      setSavingPassword(true);
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;

      if (isMountedRef.current) {
        setSavingPassword(false);
        if (onClose) onClose();
      }
      showAppAlert(
        'เปลี่ยนรหัสผ่านสำเร็จ',
        'บันทึกรหัสผ่านใหม่เรียบร้อยแล้ว สามารถใช้รหัสผ่านใหม่ในครั้งถัดไปได้ทันที',
        { type: 'success' }
      );
    } catch (err) {
      if (isMountedRef.current) {
        setPasswordError(err?.message || 'ไม่สามารถเปลี่ยนรหัสผ่านได้ กรุณาลองใหม่อีกครั้ง');
        setSavingPassword(false);
      }
    }
  };

  const isDeleteReady = deleteConfirmText.trim().toLowerCase() === 'delete';

  const handleDeleteAccount = async () => {
    if (deletingAccount || !isDeleteReady) return;
    setDeleteError('');

    try {
      setDeletingAccount(true);
      const { data, error } = await supabase.functions.invoke('delete-owner-account', {
        body: { confirmText: 'delete' },
      });

      if (error) {
        throw new Error(error.message || 'ไม่สามารถเชื่อมต่อระบบลบบัญชีได้');
      }
      if (!data || !data.ok) {
        throw new Error(data?.error || 'ไม่สามารถลบบัญชีได้ กรุณาลองใหม่อีกครั้ง');
      }

      if (isMountedRef.current) {
        setDeletingAccount(false);
        if (onClose) onClose();
      }

      if (onLogout) {
        await onLogout();
      } else {
        await supabase.auth.signOut();
      }

      showAppAlert(
        'ลบบัญชีสำเร็จ',
        'ลบบัญชีเจ้าของร้านและข้อมูลร้านค้าทั้งหมดออกจากระบบเรียบร้อยแล้ว',
        { type: 'success' }
      );
    } catch (err) {
      if (isMountedRef.current) {
        setDeleteError(err?.message || 'เกิดข้อผิดพลาดในการลบบัญชี กรุณาลองใหม่อีกครั้ง');
        setDeletingAccount(false);
      }
    }
  };

  if (!rendered && !chatModalVisible) return null;

  const userEmail = session?.user?.email || 'เจ้าของร้าน';

  return (
    <>
    {rendered ? (
    <Modal
      visible={rendered}
      transparent
      animationType="none"
      onRequestClose={handleClose}
      statusBarTranslucent
    >
      <View style={styles.overlayContainer}>
        {/* พื้นหลังมืด กดเพื่อปิด */}
        <Animated.View style={[styles.backdrop, { opacity: fadeAnim }]}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={handleClose}
          />
        </Animated.View>

        {/* แผง Side Drawer ด้านขวา */}
        <Animated.View
          style={[
            styles.drawerPanel,
            {
              width: drawerWidth,
              transform: [{ translateX: slideAnim }],
            },
          ]}
        >
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            {/* Header ของ Drawer */}
            <View style={styles.drawerHeader}>
              {view !== 'menu' ? (
                <TouchableOpacity
                  style={styles.drawerBackBtn}
                  onPress={() => {
                    setPasswordError('');
                    setDeleteError('');
                    setView('menu');
                  }}
                  disabled={savingPassword || deletingAccount}
                  activeOpacity={0.75}
                >
                  <Icon name="chevron-back" size={18} color={colors.primary} />
                  <Text style={styles.drawerBackText}>กลับ</Text>
                </TouchableOpacity>
              ) : (
                <Text style={styles.drawerTitle}>บัญชีของฉัน</Text>
              )}

              {view !== 'menu' && (
                <Text style={styles.drawerSubHeaderTitle} numberOfLines={1}>
                  {view === 'change_password' ? 'เปลี่ยนรหัสผ่าน' : 'ลบบัญชีถาวร'}
                </Text>
              )}

              <TouchableOpacity
                style={styles.closeIconBtn}
                onPress={handleClose}
                disabled={savingPassword || deletingAccount}
                activeOpacity={0.75}
                accessibilityLabel="ปิดหน้าต่าง"
              >
                <Icon name="close" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {/* เนื้อหาตาม View ปัจจุบัน */}
            {view === 'menu' && (
              <View style={styles.drawerBody}>
                <ScrollView
                  contentContainerStyle={styles.menuScrollContent}
                  showsVerticalScrollIndicator={false}
                >
                  {/* การ์ดข้อมูลบัญชี */}
                  <View style={styles.profileCard}>
                    <View style={styles.profileAvatarCircle}>
                      <Icon name="person" size={26} color="#FFFFFF" />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.profileEmail} numberOfLines={1}>
                        {userEmail}
                      </Text>
                      <View style={styles.ownerBadge}>
                        <Text style={styles.ownerBadgeText}>เจ้าของร้าน</Text>
                      </View>
                    </View>
                  </View>

                  {/* กลุ่มที่ 1: แชทกับผู้พัฒนา (เด่นชัด) */}
                  <Text style={styles.sectionLabel}>ช่วยเหลือและติดต่อ</Text>
                  <TouchableOpacity
                    style={styles.lineSupportCard}
                    onPress={handleOpenSupportChat}
                    activeOpacity={0.8}
                  >
                    <View style={styles.lineIconCircle}>
                      <Icon name="chatbubble-ellipses" size={20} color="#FFFFFF" />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.lineSupportTitle}>แชทกับแอดมิน (ในแอป)</Text>
                      <Text style={styles.lineSupportDesc}>
                        พิมพ์สอบถามวิธีใช้งาน หรือแจ้งปัญหาถึงผู้ดูแลระบบโดยตรง
                      </Text>
                    </View>
                    <Icon name="chevron-forward" size={18} color={colors.primary} />
                  </TouchableOpacity>

                  {/* กลุ่มที่ 2: จัดการบัญชี */}
                  <Text style={[styles.sectionLabel, { marginTop: spacing.xl }]}>
                    จัดการบัญชี
                  </Text>
                  <View style={styles.menuGroupCard}>
                    <TouchableOpacity
                      style={styles.menuRow}
                      onPress={() => {
                        setNewPassword('');
                        setConfirmPassword('');
                        setPasswordError('');
                        setView('change_password');
                      }}
                      activeOpacity={0.75}
                    >
                      <View style={[styles.rowIconWrap, { backgroundColor: colors.primarySoft }]}>
                        <Icon name="key-outline" size={18} color={colors.primary} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.menuRowTitle}>เปลี่ยนรหัสผ่าน</Text>
                        <Text style={styles.menuRowDesc}>ตั้งรหัสผ่านเข้าสู่ระบบใหม่</Text>
                      </View>
                      <Icon name="chevron-forward" size={18} color={colors.textFaint} />
                    </TouchableOpacity>

                    <View style={styles.rowDivider} />

                    <TouchableOpacity
                      style={styles.menuRow}
                      onPress={handleLogoutPress}
                      activeOpacity={0.75}
                    >
                      <View style={[styles.rowIconWrap, { backgroundColor: colors.dangerSoft }]}>
                        <Icon name="log-out-outline" size={18} color={colors.danger} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[styles.menuRowTitle, { color: colors.danger }]}>
                          ออกจากระบบ
                        </Text>
                        <Text style={styles.menuRowDesc}>ออกจากบัญชีเจ้าของร้านในอุปกรณ์นี้</Text>
                      </View>
                    </TouchableOpacity>
                  </View>
                </ScrollView>

                {/* โซนอันตราย — แยกไว้ล่างสุดชัดเจน */}
                <View style={styles.dangerFooter}>
                  <TouchableOpacity
                    style={styles.deleteAccountBtn}
                    onPress={() => {
                      setDeleteConfirmText('');
                      setDeleteError('');
                      setView('delete_account');
                    }}
                    activeOpacity={0.8}
                  >
                    <Icon name="trash-outline" size={18} color={colors.danger} />
                    <Text style={styles.deleteAccountBtnText}>ลบบัญชีถาวร</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {view === 'change_password' && (
              <ScrollView
                style={styles.drawerBody}
                contentContainerStyle={styles.subViewContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                <View style={styles.infoBanner}>
                  <Icon name="information-circle-outline" size={18} color={colors.primary} />
                  <Text style={styles.infoBannerText}>
                    ตั้งรหัสผ่านใหม่สำหรับบัญชี {userEmail} (ความยาว 6–20 ตัวอักษร)
                  </Text>
                </View>

                <Text style={styles.fieldLabel}>รหัสผ่านใหม่</Text>
                <View style={styles.inputRow}>
                  <TextInput
                    style={styles.textInput}
                    value={newPassword}
                    onChangeText={(txt) => {
                      setNewPassword(txt);
                      if (passwordError) setPasswordError('');
                    }}
                    placeholder="กรอกรหัสผ่านใหม่ 6–20 ตัวอักษร"
                    placeholderTextColor={colors.textFaint}
                    secureTextEntry={!showNewPass}
                    autoCapitalize="none"
                    maxLength={20}
                    editable={!savingPassword}
                  />
                  <TouchableOpacity
                    style={styles.eyeBtn}
                    onPress={() => setShowNewPass((v) => !v)}
                    activeOpacity={0.7}
                  >
                    <Icon
                      name={showNewPass ? 'eye-off-outline' : 'eye-outline'}
                      size={18}
                      color={colors.textMuted}
                    />
                  </TouchableOpacity>
                </View>

                <Text style={[styles.fieldLabel, { marginTop: spacing.lg }]}>
                  ยืนยันรหัสผ่านใหม่
                </Text>
                <View style={styles.inputRow}>
                  <TextInput
                    style={styles.textInput}
                    value={confirmPassword}
                    onChangeText={(txt) => {
                      setConfirmPassword(txt);
                      if (passwordError) setPasswordError('');
                    }}
                    placeholder="กรอกรหัสผ่านใหม่อีกครั้ง (6–20 ตัวอักษร)"
                    placeholderTextColor={colors.textFaint}
                    secureTextEntry={!showConfirmPass}
                    autoCapitalize="none"
                    maxLength={20}
                    editable={!savingPassword}
                  />
                  <TouchableOpacity
                    style={styles.eyeBtn}
                    onPress={() => setShowConfirmPass((v) => !v)}
                    activeOpacity={0.7}
                  >
                    <Icon
                      name={showConfirmPass ? 'eye-off-outline' : 'eye-outline'}
                      size={18}
                      color={colors.textMuted}
                    />
                  </TouchableOpacity>
                </View>

                {passwordError ? (
                  <View style={styles.errorBox}>
                    <Icon name="alert-circle-outline" size={16} color={colors.danger} />
                    <Text style={styles.errorBoxText}>{passwordError}</Text>
                  </View>
                ) : null}

                <TouchableOpacity
                  style={[styles.primarySaveBtn, savingPassword && styles.btnDisabled]}
                  onPress={handleSavePassword}
                  disabled={savingPassword}
                  activeOpacity={0.85}
                >
                  {savingPassword ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Icon name="checkmark-circle-outline" size={18} color="#FFFFFF" />
                      <Text style={styles.primarySaveBtnText}>บันทึกรหัสผ่านใหม่</Text>
                    </>
                  )}
                </TouchableOpacity>
              </ScrollView>
            )}

            {view === 'delete_account' && (
              <ScrollView
                style={styles.drawerBody}
                contentContainerStyle={styles.subViewContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                <View style={styles.dangerWarningCard}>
                  <View style={styles.dangerWarningHeader}>
                    <Icon name="warning-outline" size={22} color={colors.danger} />
                    <Text style={styles.dangerWarningTitle}>คำเตือน: การลบไม่สามารถกู้คืนได้</Text>
                  </View>
                  <Text style={styles.dangerWarningDesc}>
                    การลบบัญชี <Text style={{ fontWeight: '800' }}>{userEmail}</Text> จะลบข้อมูลต่อไปนี้ออกจากระบบอย่างถาวร:
                  </Text>
                  <Text style={styles.dangerBullet}>• ร้านค้าทั้งหมดที่อยู่ในบัญชีนี้</Text>
                  <Text style={styles.dangerBullet}>• เมนูอาหาร ผังโต๊ะ และบัญชีพนักงาน</Text>
                  <Text style={styles.dangerBullet}>• ประวัติออเดอร์และรายงานยอดขายทั้งหมด</Text>
                </View>

                <Text style={styles.fieldLabel}>
                  พิมพ์คำว่า <Text style={{ color: colors.danger, fontWeight: '800' }}>delete</Text>{' '}
                  เพื่อยืนยันการลบบัญชีถาวร
                </Text>
                <View style={styles.inputRow}>
                  <TextInput
                    style={styles.textInput}
                    value={deleteConfirmText}
                    onChangeText={(txt) => {
                      setDeleteConfirmText(txt);
                      if (deleteError) setDeleteError('');
                    }}
                    placeholder="พิมพ์ delete ที่นี่"
                    placeholderTextColor={colors.textFaint}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!deletingAccount}
                  />
                </View>

                {deleteError ? (
                  <View style={styles.errorBox}>
                    <Icon name="alert-circle-outline" size={16} color={colors.danger} />
                    <Text style={styles.errorBoxText}>{deleteError}</Text>
                  </View>
                ) : null}

                <TouchableOpacity
                  style={[
                    styles.confirmDeleteBtn,
                    (!isDeleteReady || deletingAccount) && styles.btnDisabled,
                  ]}
                  onPress={handleDeleteAccount}
                  disabled={!isDeleteReady || deletingAccount}
                  activeOpacity={0.85}
                >
                  {deletingAccount ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Icon name="trash-outline" size={18} color="#FFFFFF" />
                      <Text style={styles.confirmDeleteBtnText}>ยืนยันลบบัญชีถาวร</Text>
                    </>
                  )}
                </TouchableOpacity>
              </ScrollView>
            )}
          </KeyboardAvoidingView>
        </Animated.View>
      </View>
    </Modal>
    ) : null}
    <SupportChatModal
      visible={chatModalVisible}
      onClose={() => setChatModalVisible(false)}
      senderRole="owner"
    />
    </>
  );
}

const styles = StyleSheet.create({
  /* Trigger Pill Button */
  triggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primarySoft,
    borderWidth: 1.5,
    borderColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  triggerBtnCompact: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 4,
  },
  triggerBtnText: {
    color: colors.primaryDeep,
    fontSize: 13,
    fontWeight: '700',
  },
  triggerBtnTextCompact: {
    fontSize: 12,
  },

  /* Drawer Modal Shell */
  overlayContainer: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
  },
  drawerPanel: {
    height: '100%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: 20,
    borderBottomLeftRadius: 20,
    overflow: 'hidden',
    ...shadow.raised,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: Platform.OS === 'ios' ? 54 : spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  drawerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  drawerBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
    paddingRight: 8,
  },
  drawerBackText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primary,
  },
  drawerSubHeaderTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
    marginHorizontal: 8,
  },
  closeIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Drawer Body */
  drawerBody: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  menuScrollContent: {
    padding: spacing.lg,
    paddingBottom: spacing.xl,
  },

  /* Profile Card */
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.lg,
    padding: 14,
    marginBottom: spacing.xl,
  },
  profileAvatarCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileEmail: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 4,
  },
  ownerBadge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  ownerBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primaryDark,
  },

  /* Section Label */
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textMuted,
    marginBottom: 8,
    marginLeft: 2,
  },

  /* LINE Support Card */
  lineSupportCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#F0FDF4',
    borderWidth: 1.5,
    borderColor: '#86EFAC',
    borderRadius: radius.lg,
    padding: 14,
    ...shadow.sm,
  },
  lineIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#06C755',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lineSupportTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.primaryDeep,
    marginBottom: 2,
  },
  lineSupportDesc: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 17,
  },

  /* Account Actions Card */
  menuGroupCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    ...shadow.sm,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
  },
  rowIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuRowTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 2,
  },
  menuRowDesc: {
    fontSize: 12,
    color: colors.textMuted,
  },
  rowDivider: {
    height: 1,
    backgroundColor: colors.borderLight,
    marginHorizontal: 14,
  },

  /* Danger Footer */
  dangerFooter: {
    padding: spacing.lg,
    paddingBottom: Platform.OS === 'ios' ? 28 : spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  deleteAccountBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radius.md,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  deleteAccountBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.danger,
  },

  /* Subviews: Change Password & Delete Account */
  subViewContent: {
    padding: spacing.lg,
    paddingBottom: 32,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: spacing.lg,
  },
  infoBannerText: {
    flex: 1,
    fontSize: 13,
    color: colors.primaryDeep,
    lineHeight: 19,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 6,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: 12,
  },
  textInput: {
    flex: 1,
    height: 44,
    fontSize: 14,
    color: colors.text,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  eyeBtn: {
    padding: 6,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radius.sm,
    padding: 10,
    marginTop: spacing.md,
  },
  errorBoxText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: colors.danger,
  },
  primarySaveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: 13,
    marginTop: spacing.xl,
  },
  primarySaveBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  dangerWarningCard: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radius.lg,
    padding: 14,
    marginBottom: spacing.lg,
  },
  dangerWarningHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  dangerWarningTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.dangerDark,
  },
  dangerWarningDesc: {
    fontSize: 13,
    color: colors.text,
    lineHeight: 19,
    marginBottom: 6,
  },
  dangerBullet: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 19,
    marginLeft: 4,
  },
  confirmDeleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.danger,
    borderRadius: radius.md,
    paddingVertical: 13,
    marginTop: spacing.xl,
  },
  confirmDeleteBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  btnDisabled: {
    opacity: 0.45,
  },
});
