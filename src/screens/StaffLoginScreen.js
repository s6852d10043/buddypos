// src/screens/StaffLoginScreen.js
import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  StatusBar,
  ScrollView,
  ActivityIndicator,
  Platform,
  Image,
  Modal,
  Linking,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { supabase } from '../lib/supabase';
import Icon from '../theme/Icon';
import { colors, spacing, radius, fontSize, shadow } from '../theme';
import { showAppAlert } from '../components/AppDialogHost';
import FloatingInput from '../components/FloatingInput';

const LINE_OA_ID = process.env.EXPO_PUBLIC_LINE_OA_ID || '@866xwulm';
const LINE_OA_URL = `https://line.me/R/ti/p/${LINE_OA_ID}`;

export default function StaffLoginScreen({ onBack, onStaffLogin, staffRole = 'cashier' }) {
  // State สำหรับเข้าสู่ระบบด้วย รหัสร้าน + Username + Password
  const [storeCodeInput, setStoreCodeInput] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // State การตรวจสอบข้อมูลร้าน
  const [verifying, setVerifying] = useState(false);
  const [recentStore, setRecentStore] = useState(null);

  // State สำหรับเปลี่ยนรหัสผ่านด้วย LINE OTP
  const [otpModalVisible, setOtpModalVisible] = useState(false);
  const [otpStep, setOtpStep] = useState('request'); // 'request' | 'verify'
  const [otpStoreCode, setOtpStoreCode] = useState('');
  const [otpUsername, setOtpUsername] = useState('');
  const [otpPhone, setOtpPhone] = useState('');
  const [otpCodeInput, setOtpCodeInput] = useState('');
  const [otpNewPassword, setOtpNewPassword] = useState('');
  const [showOtpNewPass, setShowOtpNewPass] = useState(false);
  const [otpLoading, setOtpLoading] = useState(false);

  const formatPhoneDisplay = (raw) => {
    const d = String(raw || '').replace(/[^0-9]/g, '').slice(0, 10);
    if (d.length <= 3) return d;
    if (d.length <= 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
    return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  };

  const openLineOtpModal = () => {
    setOtpStep('request');
    setOtpStoreCode(storeCodeInput);
    setOtpUsername(usernameInput);
    setOtpPhone('');
    setOtpCodeInput('');
    setOtpNewPassword('');
    setShowOtpNewPass(false);
    setOtpModalVisible(true);
  };

  const handleRequestLineOtp = async () => {
    if (otpLoading) return;
    const cleanCode = otpStoreCode.trim().toUpperCase();
    const cleanUser = otpUsername.trim().toLowerCase();
    const cleanPhone = otpPhone.replace(/[^0-9]/g, '');

    if (!cleanCode || !cleanUser || cleanPhone.length < 9) {
      showNotice('ข้อมูลไม่ครบถ้วน', 'กรุณากรอกรหัสร้าน, Username และเบอร์โทรศัพท์ 10 หลักให้ครบถ้วน');
      return;
    }

    try {
      setOtpLoading(true);
      const { data, error } = await supabase.functions.invoke('staff-line-otp', {
        body: {
          action: 'request',
          storeCode: cleanCode,
          username: cleanUser,
          phone: cleanPhone,
        },
      });

      if (error) {
        throw new Error(error.message || 'ไม่สามารถเชื่อมต่อระบบ LINE OTP ได้');
      }
      if (!data || !data.ok) {
        showNotice('ไม่สามารถส่ง OTP ได้', data?.error || 'กรุณาตรวจสอบข้อมูลและลองใหม่อีกครั้ง');
        return;
      }

      setOtpStep('verify');
      showAppAlert('ส่งรหัส OTP แล้ว', data.message || 'กรุณาตรวจสอบรหัส 6 หลักในแชท LINE ของคุณ', {
        type: 'success',
      });
    } catch (err) {
      showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถส่งรหัส OTP เข้า LINE ได้');
    } finally {
      if (isMountedRef.current) setOtpLoading(false);
    }
  };

  const handleVerifyAndResetPassword = async () => {
    if (otpLoading) return;
    const cleanOtp = otpCodeInput.replace(/[^0-9]/g, '');
    if (cleanOtp.length !== 6) {
      showNotice('รหัส OTP ไม่ครบ', 'กรุณากรอกรหัส OTP 6 หลักที่ได้รับทาง LINE');
      return;
    }
    if (otpNewPassword.length < 4 || otpNewPassword.length > 20) {
      showNotice('ความยาวรหัสผ่านไม่ถูกต้อง', 'กรุณากำหนดรหัสผ่านใหม่ความยาว 4–20 ตัวอักษร');
      return;
    }

    try {
      setOtpLoading(true);
      const { data, error } = await supabase.functions.invoke('staff-line-otp', {
        body: {
          action: 'verify_and_reset',
          storeCode: otpStoreCode.trim().toUpperCase(),
          username: otpUsername.trim().toLowerCase(),
          phone: otpPhone.replace(/[^0-9]/g, ''),
          otp: cleanOtp,
          newPassword: otpNewPassword,
        },
      });

      if (error) {
        throw new Error(error.message || 'ไม่สามารถเชื่อมต่อระบบได้');
      }
      if (!data || !data.ok) {
        showNotice('เปลี่ยนรหัสผ่านไม่สำเร็จ', data?.error || 'รหัส OTP ไม่ถูกต้องหรือหมดอายุแล้ว');
        return;
      }

      setStoreCodeInput(otpStoreCode.trim().toUpperCase());
      setUsernameInput(otpUsername.trim().toLowerCase());
      setPasswordInput('');
      setOtpModalVisible(false);
      showAppAlert(
        'เปลี่ยนรหัสผ่านสำเร็จ',
        data.message || 'สามารถใช้รหัสผ่านใหม่เข้าสู่ระบบได้ทันที',
        { type: 'success' }
      );
    } catch (err) {
      showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเปลี่ยนรหัสผ่านได้');
    } finally {
      if (isMountedRef.current) setOtpLoading(false);
    }
  };

  const isMountedRef = useRef(true);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    loadRecentStore();
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadRecentStore = async () => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('buddypos_recent_staff_store');
        if (!saved) return;
        const parsed = JSON.parse(saved);
        if (!parsed?.id || !parsed?.staffToken || !parsed?.staffAccountId) {
          localStorage.removeItem('buddypos_recent_staff_store');
          if (isMountedRef.current) setRecentStore(null);
          return;
        }
        const { data: verifyRes } = await supabase.rpc('staff_verify_session', {
          p_restaurant_id: parsed.id,
          p_staff_token: parsed.staffToken,
          p_staff_account_id: parsed.staffAccountId,
        });

        if (verifyRes?.ok && verifyRes.restaurant) {
          if (isMountedRef.current) {
            setRecentStore({
              ...parsed,
              name: verifyRes.restaurant.name || parsed.name,
              image_url: verifyRes.restaurant.image_url || parsed.image_url || null,
            });
          }
        } else {
          localStorage.removeItem('buddypos_recent_staff_store');
          if (isMountedRef.current) setRecentStore(null);
        }
      } catch (err) {
        console.warn('Load recent store error:', err);
      }
    }
  };

  const handleLoginRecentStore = async (storeObj) => {
    if (isSubmittingRef.current) return;
    if (!storeObj?.id || !storeObj?.staffToken || !storeObj?.staffAccountId) {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        localStorage.removeItem('buddypos_recent_staff_store');
      }
      if (isMountedRef.current) setRecentStore(null);
      showNotice(
        'ไม่สามารถเข้าสู่ระบบได้',
        'กรุณากรอกรหัสร้าน ชื่อผู้ใช้ และรหัสผ่านเพื่อเข้าสู่ระบบใหม่'
      );
      return;
    }

    try {
      isSubmittingRef.current = true;
      if (isMountedRef.current) setVerifying(true);
      const { data: verifyRes, error } = await supabase.rpc('staff_verify_session', {
        p_restaurant_id: storeObj.id,
        p_staff_token: storeObj.staffToken,
        p_staff_account_id: storeObj.staffAccountId,
      });

      if (verifyRes?.reason === 'pending') {
        showNotice(
          'ร้านค้าอยู่ระหว่างรอการอนุมัติ',
          'ร้านค้านี้กำลังรอผู้ดูแลระบบ (Admin) ตรวจสอบและกดอนุมัติเปิดร้าน ยังไม่สามารถเข้าสู่ระบบพนักงานได้'
        );
        return;
      }

      if (verifyRes?.reason === 'suspended') {
        showNotice(
          'ร้านค้าถูกระงับการใช้งาน',
          'ร้านค้านี้ถูกระงับการใช้งานชั่วคราวโดยผู้ดูแลระบบ ไม่สามารถเข้าสู่ระบบพนักงานได้'
        );
        return;
      }

      if (verifyRes?.reason === 'staff_disabled') {
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          localStorage.removeItem('buddypos_recent_staff_store');
        }
        if (isMountedRef.current) setRecentStore(null);
        showNotice(
          'บัญชีพนักงานถูกระงับหรือลบแล้ว',
          'เจ้าของร้านได้ปิดการใช้งานบัญชีพนักงานนี้แล้ว กรุณาติดต่อเจ้าของร้าน'
        );
        return;
      }

      if (error || !verifyRes || !verifyRes.ok || !verifyRes.restaurant) {
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          localStorage.removeItem('buddypos_recent_staff_store');
        }
        if (isMountedRef.current) setRecentStore(null);
        showNotice(
          'เซสชันร้านค้าหมดอายุ',
          'กรุณากรอกรหัสร้าน ชื่อผู้ใช้ และรหัสผ่านเพื่อเข้าสู่ระบบใหม่อีกครั้ง'
        );
        return;
      }

      const data = verifyRes.restaurant;
      if (onStaffLogin) {
        onStaffLogin({
          ...storeObj,
          name: data.name || storeObj.name,
          image_url: data.image_url || storeObj.image_url || null,
          staffToken: storeObj.staffToken,
          staffName: verifyRes.staff_name || storeObj.staffName || null,
          staffRole: verifyRes.staff_role || storeObj.staffRole || staffRole || 'cashier',
        });
      }
    } catch (err) {
      console.error('Verify recent store error:', err);
      showNotice('เกิดข้อผิดพลาด', 'ไม่สามารถตรวจสอบสถานะร้านค้าได้');
    } finally {
      isSubmittingRef.current = false;
      if (isMountedRef.current) {
        setVerifying(false);
      }
    }
  };

  const saveRecentStore = (storeObj) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        localStorage.setItem('buddypos_recent_staff_store', JSON.stringify(storeObj));
      } catch (err) {
        console.warn('Save recent store error:', err);
      }
    }
  };

  const showNotice = (title, message) => {
    if (!isMountedRef.current) return;
    showAppAlert(title, message);
  };

  // -------------------------------------------------------------
  // ระบบเข้าสู่ระบบด้วย รหัสร้าน (Store Code) + Username + Password
  // -------------------------------------------------------------
  const handleCredentialLogin = async () => {
    if (isSubmittingRef.current) return;
    const cleanCode = storeCodeInput.trim().toUpperCase();
    const cleanUsername = usernameInput.trim().toLowerCase();

    if (!cleanCode) {
      showNotice('กรุณากรอกรหัสร้าน', 'กรุณากรอกรหัสร้านที่ได้รับจากเจ้าของร้าน (เช่น BP-4219)');
      return;
    }
    if (!cleanUsername) {
      showNotice('กรุณากรอกชื่อผู้ใช้', 'กรุณากรอก Username ของพนักงาน');
      return;
    }
    if (!passwordInput) {
      showNotice('กรุณากรอกรหัสผ่าน', 'กรุณากรอกรหัสผ่านของพนักงาน');
      return;
    }
    if (passwordInput.length > 20) {
      showNotice('รหัสผ่านยาวเกินไป', 'รหัสผ่านต้องมีความยาวไม่เกิน 20 ตัวอักษร');
      return;
    }

    try {
      isSubmittingRef.current = true;
      if (isMountedRef.current) setVerifying(true);

      const { data: res, error } = await supabase.rpc('staff_login_with_code', {
        p_store_code: cleanCode,
        p_username: cleanUsername,
        p_password: passwordInput,
      });

      if (error) {
        console.error('staff_login_with_code error:', error);
        showNotice('เกิดข้อผิดพลาด', 'ไม่สามารถตรวจสอบข้อมูลเข้าสู่ระบบได้ กรุณาลองใหม่อีกครั้ง');
        return;
      }

      if (!res || !res.ok) {
        showNotice(
          'เข้าสู่ระบบไม่สำเร็จ',
          res?.error || 'รหัสร้าน, ชื่อผู้ใช้ หรือรหัสผ่านไม่ถูกต้อง'
        );
        return;
      }

      const storeObj = {
        id: res.restaurant_id,
        restaurantId: res.restaurant_id,
        name: res.restaurant_name,
        image_url: res.image_url || null,
        staffToken: res.staff_token,
        storeCode: res.store_code,
        staffAccountId: res.staff_account_id,
        staffName: res.staff_name,
        staffUsername: res.staff_username,
        role: 'staff',
        staffRole: res.staff_role || 'cashier',
        loginTime: new Date().toISOString(),
      };

      saveRecentStore(storeObj);
      if (onStaffLogin) {
        onStaffLogin(storeObj);
      }
    } catch (err) {
      console.error('Credential login error:', err);
      showNotice('เกิดข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้');
    } finally {
      isSubmittingRef.current = false;
      if (isMountedRef.current) setVerifying(false);
    }
  };

  // Component ย่อย: การ์ดร้านค้าล่าสุด
  const renderRecentStoreBanner = (showBadge = true) => {
    if (!recentStore) return null;
    return (
      <TouchableOpacity
        style={styles.quickStoreCard}
        onPress={() => handleLoginRecentStore(recentStore)}
        disabled={verifying}
        activeOpacity={0.85}
      >
        {showBadge && (
          <View style={styles.quickStoreBadgeRow}>
            <View style={styles.quickPulseDot} />
            <Text style={styles.quickStoreBadgeText}>ร้านที่เข้าทำงานล่าสุด • แตะเพื่อเข้าทันที</Text>
          </View>
        )}
        <View style={styles.quickStoreMainRow}>
          {recentStore.image_url ? (
            <Image source={{ uri: recentStore.image_url }} style={styles.quickStoreLogo} />
          ) : (
            <View style={styles.quickStoreIconBox}>
              <Icon name="storefront-outline" size={24} color={colors.primary} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={styles.quickStoreName} numberOfLines={1}>
              {recentStore.name}
            </Text>
            <Text style={styles.quickStoreHint} numberOfLines={1}>
              {recentStore.staffName
                ? `${recentStore.staffName} (${recentStore.staffRole === 'kitchen' ? 'ห้องครัว' : 'แคชเชียร์'})`
                : 'แตะเพื่อเข้าสู่ระบบร้านนี้ทันที'}
            </Text>
          </View>
          <View style={styles.quickEnterBtn}>
            <Text style={styles.quickEnterBtnText}>เข้าร้าน</Text>
            <Icon name="arrow-forward" size={16} color="#FFFFFF" />
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  const renderRecentStoreSection = () => {
    if (!recentStore) return null;
    return (
      <View style={styles.recentBottomSection}>
        <View style={styles.recentSectionHeader}>
          <Icon name="time-outline" size={16} color={colors.textSecondary} />
          <Text style={styles.recentSectionTitle}>บัญชีที่เข้าใช้งานล่าสุด</Text>
        </View>
        {renderRecentStoreBanner(false)}
      </View>
    );
  };

  // Component ย่อย: ฟอร์มเข้าสู่ระบบด้วย รหัสร้าน + Username + Password
  const renderCredentialLoginForm = () => (
    <View style={styles.credentialFormWrap}>
      <FloatingInput
        label="รหัสร้าน (เช่น BP-4219)"
        icon="storefront-outline"
        required
        value={storeCodeInput}
        onChangeText={(text) => setStoreCodeInput(text.toUpperCase())}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={16}
      />

      <View style={styles.storeCodeHelperBox}>
        <Icon name="help-circle-outline" size={16} color={colors.primaryDark} />
        <Text style={styles.storeCodeHelperText}>
          <Text style={styles.storeCodeHelperBold}>รหัสร้านคืออะไร? </Text>
          คือรหัสประจำร้าน 6 หลัก เช่น BP-4219 ขอได้จากเจ้าของร้าน (เมนู "พนักงาน & รหัสเข้างาน")
        </Text>
      </View>

      <FloatingInput
        label="ชื่อผู้ใช้พนักงาน (Username)"
        icon="person-outline"
        required
        value={usernameInput}
        onChangeText={(text) => setUsernameInput(text.replace(/\s+/g, ''))}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={40}
      />

      <FloatingInput
        label="รหัสผ่าน (4–20 ตัวอักษร)"
        icon="lock-closed-outline"
        required
        value={passwordInput}
        onChangeText={setPasswordInput}
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={20}
        rightAccessory={
          <TouchableOpacity
            onPress={() => setShowPassword((prev) => !prev)}
            style={styles.eyeToggleBtn}
            activeOpacity={0.7}
          >
            <Icon
              name={showPassword ? 'eye-off-outline' : 'eye-outline'}
              size={20}
              color={colors.textMuted}
            />
          </TouchableOpacity>
        }
      />

      <TouchableOpacity
        style={[styles.credLoginBtn, verifying && { opacity: 0.7 }]}
        onPress={handleCredentialLogin}
        disabled={verifying}
        activeOpacity={0.85}
      >
        {verifying ? (
          <ActivityIndicator size="small" color={colors.textOnPrimary} />
        ) : (
          <>
            <Icon name="log-in-outline" size={20} color={colors.textOnPrimary} />
            <Text style={styles.credLoginBtnText}>เข้าสู่ระบบพนักงาน</Text>
          </>
        )}
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.forgotOtpBtn}
        onPress={openLineOtpModal}
        activeOpacity={0.75}
      >
        <Icon name="chatbubble-ellipses-outline" size={16} color={colors.primaryDark} />
        <Text style={styles.forgotOtpBtnText}>
          ลืมรหัสผ่าน / เปลี่ยนรหัสผ่านด้วย LINE OTP
        </Text>
      </TouchableOpacity>
    </View>
  );

  // Component ย่อย: กล่องคำแนะนำสำหรับพนักงาน
  const renderTipsBox = () => (
    <View style={styles.tipsBox}>
      <View style={styles.tipsHeaderRow}>
        <Icon name="information-circle-outline" size={16} color="#B45309" />
        <Text style={styles.tipsTitle}>ข้อแนะนำสำหรับพนักงาน</Text>
      </View>
      <Text style={styles.tipsItem}>
        • ขอ รหัสร้าน (Store Code), Username และ Password ได้จากเจ้าของร้านในเมนู "พนักงาน & รหัสเข้างาน"
      </Text>
      <Text style={styles.tipsItem}>
        • ระบบจะเปิดหน้าจอ แคชเชียร์ หรือ ห้องครัว ให้อัตโนมัติตามบทบาทที่เจ้าของร้านกำหนด
      </Text>
    </View>
  );

  return (
    <View style={styles.root}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.bg} />

      {/* ปุ่มย้อนกลับซ้ายบน */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.topLeftBackBtn}
          onPress={onBack}
          activeOpacity={0.75}
        >
          <Icon name="chevron-back" size={18} color={colors.textSecondary} />
          <Text style={styles.topLeftBackText}>ย้อนกลับ</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.scrollCenter}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.inner}>
          {/* ส่วนหัวโลโก้ */}
          <View style={styles.brandHeader}>
            <View style={styles.brandLogoBox}>
              <Image
                source={require('../../assets/icon.png')}
                style={styles.brandLogoImg}
                resizeMode="cover"
              />
            </View>
            <Text style={styles.brandTitle}>BuddyPOS</Text>
            <Text style={styles.brandSub}>
              เข้าสู่ระบบสำหรับพนักงาน (แคชเชียร์ / ห้องครัว)
            </Text>
          </View>

          {/* การ์ดหลัก: ฟอร์มรหัสร้าน + Username + Password */}
          <View style={styles.card}>
            <View style={styles.cardHeaderArea}>
              <Text style={styles.cardModeTitle}>เข้าสู่ระบบด้วยรหัสร้านและบัญชีพนักงาน</Text>
              <Text style={styles.cardModeSub}>
                กรอกรหัสร้าน (เช่น BP-4219) พร้อม Username และ Password ที่เจ้าของร้านกำหนด
              </Text>
            </View>

            {renderCredentialLoginForm()}
          </View>

          {/* แถบร้านค้าที่เคยเข้าใช้งานล่าสุด (วางใต้การ์ด) */}
          {renderRecentStoreSection()}

          {/* กล่องคำแนะนำสำหรับพนักงาน */}
          {renderTipsBox()}
        </View>
      </ScrollView>

      {/* โมดอลเปลี่ยนรหัสผ่านพนักงานด้วย LINE OTP 6 หลัก */}
      <Modal
        visible={otpModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !otpLoading && setOtpModalVisible(false)}
      >
        <View style={styles.otpOverlay}>
          <View style={styles.otpCard}>
            <View style={styles.otpHeader}>
              <View style={styles.otpHeaderLeft}>
                <View style={styles.otpIconCircle}>
                  <Icon name="chatbubble-ellipses" size={20} color="#15803D" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.otpTitle}>เปลี่ยนรหัสผ่านด้วย LINE OTP</Text>
                  <Text style={styles.otpSub}>
                    {otpStep === 'request'
                      ? 'ขั้นที่ 1/2: ยืนยันข้อมูลเพื่อรับรหัส 6 หลักทาง LINE'
                      : 'ขั้นที่ 2/2: กรอกรหัส OTP 6 หลักและตั้งรหัสผ่านใหม่'}
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                style={styles.otpCloseBtn}
                onPress={() => !otpLoading && setOtpModalVisible(false)}
              >
                <Icon name="close" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={true}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingBottom: 4 }}
            >
            {otpStep === 'request' ? (
              <View style={{ marginTop: 12 }}>
                <FloatingInput
                  label="รหัสร้าน (เช่น BP-3687)"
                  icon="storefront-outline"
                  required
                  value={otpStoreCode}
                  onChangeText={(txt) => setOtpStoreCode(txt.toUpperCase())}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  maxLength={16}
                />
                <FloatingInput
                  label="Username พนักงาน"
                  icon="person-outline"
                  required
                  value={otpUsername}
                  onChangeText={(txt) => setOtpUsername(txt.replace(/\s+/g, ''))}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={40}
                />
                <FloatingInput
                  label="เบอร์โทรศัพท์ที่ลงทะเบียนไว้ (08X-XXX-XXXX)"
                  icon="call-outline"
                  required
                  value={otpPhone}
                  onChangeText={(txt) => setOtpPhone(formatPhoneDisplay(txt))}
                  keyboardType="phone-pad"
                  maxLength={12}
                />

                <View style={styles.otpLineBox}>
                  <View style={styles.otpLineQrWrap}>
                    <QRCode value={LINE_OA_URL} size={68} />
                  </View>
                  <View style={styles.otpLineInfo}>
                    <Text style={styles.otpLineTitle}>ยังไม่เคยผูก LINE ({LINE_OA_ID})?</Text>
                    <Text style={styles.otpHintText}>
                      สแกน QR หรือกดปุ่มเพื่อเพิ่มเพื่อน LINE OA แล้วพิมพ์เบอร์โทร 10 หลักส่งในแชทก่อน 1 ครั้ง
                    </Text>
                    <TouchableOpacity
                      style={styles.otpAddLineBtn}
                      onPress={() => Linking.openURL(LINE_OA_URL)}
                      activeOpacity={0.85}
                    >
                      <Icon name="chatbubble-ellipses" size={13} color="#FFFFFF" />
                      <Text style={styles.otpAddLineBtnText}>เพิ่มเพื่อน LINE OA</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                <TouchableOpacity
                  style={[styles.credLoginBtn, otpLoading && { opacity: 0.7 }]}
                  onPress={handleRequestLineOtp}
                  disabled={otpLoading}
                  activeOpacity={0.85}
                >
                  {otpLoading ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Icon name="paper-plane-outline" size={18} color="#FFFFFF" />
                      <Text style={styles.credLoginBtnText}>ส่งรหัส OTP เข้า LINE</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            ) : (
              <View style={{ marginTop: 12 }}>
                <FloatingInput
                  label="รหัส OTP 6 หลักจากแชท LINE"
                  icon="keypad-outline"
                  required
                  value={otpCodeInput}
                  onChangeText={(txt) => setOtpCodeInput(txt.replace(/[^0-9]/g, '').slice(0, 6))}
                  keyboardType="numeric"
                  maxLength={6}
                />
                <FloatingInput
                  label="รหัสผ่านใหม่ (4–20 ตัวอักษร)"
                  icon="lock-closed-outline"
                  required
                  value={otpNewPassword}
                  onChangeText={setOtpNewPassword}
                  secureTextEntry={!showOtpNewPass}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={20}
                  rightAccessory={
                    <TouchableOpacity
                      onPress={() => setShowOtpNewPass((prev) => !prev)}
                      style={styles.eyeToggleBtn}
                    >
                      <Icon
                        name={showOtpNewPass ? 'eye-off-outline' : 'eye-outline'}
                        size={20}
                        color={colors.textMuted}
                      />
                    </TouchableOpacity>
                  }
                />

                <View style={styles.otpStep2Btns}>
                  <TouchableOpacity
                    style={styles.otpBackStepBtn}
                    onPress={() => setOtpStep('request')}
                    disabled={otpLoading}
                  >
                    <Text style={styles.otpBackStepText}>ย้อนกลับ</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.credLoginBtn, { flex: 1, marginTop: 0 }, otpLoading && { opacity: 0.7 }]}
                    onPress={handleVerifyAndResetPassword}
                    disabled={otpLoading}
                  >
                    {otpLoading ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Text style={styles.credLoginBtnText}>ยืนยันเปลี่ยนรหัสผ่าน</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },

  topBar: {
    width: '100%',
    paddingHorizontal: spacing.xl,
    paddingTop: 14,
    paddingBottom: 4,
    alignItems: 'flex-start',
  },
  topLeftBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingLeft: 10,
    paddingRight: 16,
    paddingVertical: 8,
    borderRadius: radius.pill,
    ...shadow.sm,
  },
  topLeftBackText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
    marginLeft: 4,
  },
  container: {
    flex: 1,
  },
  scrollCenter: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingTop: 6,
    paddingBottom: 48,
  },
  inner: {
    width: '100%',
    maxWidth: 420,
    alignItems: 'center',
  },

  /* ส่วนหัวโลโก้ */
  brandHeader: {
    alignItems: 'center',
    marginBottom: 22,
  },
  brandLogoBox: {
    width: 72,
    height: 72,
    borderRadius: 18,
    backgroundColor: colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
    marginBottom: 12,
    ...shadow.raised,
  },
  brandLogoImg: {
    width: '100%',
    height: '100%',
  },
  brandTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: colors.text,
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  brandSub: {
    fontSize: 14,
    color: colors.textMuted,
    marginTop: 4,
    textAlign: 'center',
  },

  /* การ์ดหลัก */
  card: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: radius.xl,
    padding: spacing.xl,
    borderWidth: 1,
    borderColor: colors.borderLight,
    ...shadow.card,
  },
  cardHeaderArea: {
    width: '100%',
    marginBottom: spacing.md,
    alignItems: 'center',
  },
  cardModeTitle: {
    fontSize: fontSize.md,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 4,
    textAlign: 'center',
  },
  cardModeSub: {
    fontSize: fontSize.xs,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 18,
  },

  /* ฟอร์มล็อกอินด้วย รหัสร้าน + Username + Password */
  credentialFormWrap: {
    width: '100%',
    marginTop: 4,
  },
  eyeToggleBtn: {
    padding: 6,
    marginLeft: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  credLoginBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 14,
    marginTop: 4,
    ...shadow.sm,
  },
  credLoginBtnText: {
    fontSize: 15.5,
    fontWeight: '700',
    color: colors.textOnPrimary,
  },

  /* การ์ดร้านที่เคยเข้าล่าสุด */
  quickStoreCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1.5,
    borderColor: colors.primary,
    ...shadow.card,
  },
  quickStoreBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
  },
  quickPulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.primary,
  },
  quickStoreBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  quickStoreMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  quickStoreLogo: {
    width: 48,
    height: 48,
    borderRadius: 12,
    marginRight: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  quickStoreIconBox: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  quickStoreName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  quickStoreHint: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
  quickEnterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    marginLeft: 8,
  },
  quickEnterBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  recentBottomSection: {
    width: '100%',
    marginTop: spacing.lg,
  },
  recentSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: spacing.sm,
    paddingHorizontal: 4,
  },
  recentSectionTitle: {
    fontSize: fontSize.sm,
    fontWeight: '600',
    color: colors.textSecondary,
  },

  /* กล่องคำแนะนำสำหรับพนักงาน */
  tipsBox: {
    width: '100%',
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: radius.lg,
    padding: spacing.md,
    marginTop: spacing.lg,
  },
  tipsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  tipsTitle: {
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: '#92400E',
  },
  tipsItem: {
    fontSize: 11,
    color: '#B45309',
    lineHeight: 17,
    marginTop: 2,
  },
  forgotOtpBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  forgotOtpBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  otpOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  otpCard: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '90%',
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 18,
    ...shadow.raised,
  },
  otpHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  otpHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 10,
  },
  otpIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  otpTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: colors.text,
  },
  otpSub: {
    fontSize: 11.5,
    color: colors.textMuted,
    marginTop: 2,
  },
  otpCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  otpHintBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  otpHintText: {
    fontSize: 11.5,
    color: '#166534',
    lineHeight: 16,
  },
  otpLineBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  otpLineQrWrap: {
    padding: 5,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  otpLineInfo: {
    flex: 1,
    minWidth: 0,
  },
  otpLineTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#14532D',
    marginBottom: 2,
  },
  otpAddLineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    backgroundColor: '#06C755',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    marginTop: 7,
  },
  otpAddLineBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  otpStep2Btns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  otpBackStepBtn: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: 14,
    backgroundColor: colors.surfaceSubtle,
  },
  otpBackStepText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  storeCodeHelperBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: -6,
    marginBottom: 12,
  },
  storeCodeHelperText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: colors.textSecondary,
  },
  storeCodeHelperBold: {
    fontWeight: '700',
    color: colors.primaryDark,
  },
});
