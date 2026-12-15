// LoginScreen.js
import React, { useState, useRef, useEffect } from "react";
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Platform,
  ScrollView,
  Image,
  Modal,
} from "react-native";
import * as WebBrowser from "expo-web-browser";
import * as AuthSession from "expo-auth-session";
import { supabase } from "../lib/supabase";
import Icon from "../theme/Icon";
import { colors, spacing, radius, fontSize, shadow } from "../theme";

WebBrowser.maybeCompleteAuthSession();

const GOOGLE_WEB_CLIENT_ID =
  "557162360041-01pdm14s1kg25pl4qbc4o0qo2lde58o4.apps.googleusercontent.com";
const PRODUCTION_WEB_ORIGIN = "https://buddypos-beta.vercel.app";

// Pure-JS SHA-256 (ทำงานได้ทั้งบน Web และ Android Hermes โดยไม่ต้องพึ่ง WebCrypto)
const sha256Hex = (ascii) => {
  const rightRotate = (value, amount) => (value >>> amount) | (value << (32 - amount));
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = "";
  const words = [];
  const asciiBitLength = ascii.length * 8;
  let hash = [];
  const k = [];
  let primeCounter = 0;
  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) {
        isComposite[i] = candidate;
      }
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  ascii += "\x80";
  while ((ascii.length % 64) - 56) ascii += "\x00";
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    if (j >> 8) return "";
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;
  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash;
    hash = hash.slice(0, 8);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];
      const a = hash[0];
      const e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash = [(temp1 + temp2) | 0].concat(hash);
      hash[4] = (hash[4] + temp1) | 0;
    }
    for (let i = 0; i < 8; i++) {
      hash[i] = (hash[i] + oldHash[i]) | 0;
    }
  }
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? 0 : "") + b.toString(16);
    }
  }
  return result;
};

const generateRandomNonce = () => {
  let s = "";
  for (let i = 0; i < 32; i++) {
    s += Math.floor(Math.random() * 16).toString(16);
  }
  return s;
};

const isValidEmail = (str) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str.trim());

const getErrorMessageTH = (error) => {
  if (!error || !error.message) return "เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง";

  const msg = error.message.toLowerCase();

  if (msg.includes("invalid login credentials")) {
    return "อีเมลหรือรหัสผ่านไม่ถูกต้อง กรุณาตรวจสอบใหม่อีกครั้ง";
  }
  if (
    msg.includes("user already registered") ||
    msg.includes("already exists")
  ) {
    return "อีเมลนี้ถูกใช้งานแล้ว กรุณาใช้อีเมลอื่น หรือกดเข้าสู่ระบบ";
  }
  if (msg.includes("email not confirmed")) {
    return "กรุณายืนยันตัวตนผ่านลิงก์ในอีเมลของคุณก่อนเข้าสู่ระบบ";
  }
  if (msg.includes("password should be at least")) {
    return "รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษร";
  }
  if (
    msg.includes("unable to validate email address") ||
    msg.includes("invalid email")
  ) {
    return "รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีเมลของคุณ";
  }
  if (msg.includes("too many requests") || msg.includes("rate limit")) {
    return "มีการทำรายการถี่เกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง";
  }
  if (
    msg.includes("network request failed") ||
    msg.includes("fetch failed")
  ) {
    return "ไม่สามารถเชื่อมต่ออินเทอร์เน็ตได้ กรุณาเช็กการเชื่อมต่อ";
  }

  return error.message;
};

export default function LoginScreen({ role, onLoginSuccess, onBack }) {
  const [mode, setMode] = useState("login"); // 'login' | 'register' | 'forgot'
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [focusedField, setFocusedField] = useState(null); // 'email' | 'password' | 'confirm' | null
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [alertModal, setAlertModal] = useState({
    visible: false,
    title: "",
    message: "",
    type: "error",
  });

  const passwordRef = useRef(null);
  const confirmRef = useRef(null);
  const isMountedRef = useRef(true);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const showAlert = (title, message, type) => {
    if (!isMountedRef.current) return;
    let resolvedType = type;
    if (!resolvedType) {
      if (title.includes("สำเร็จ") && !title.includes("ไม่สำเร็จ")) {
        resolvedType = "success";
      } else if (
        title.includes("ไม่สำเร็จ") ||
        title.includes("ผิดพลาด") ||
        title.includes("ไม่ถูกต้อง") ||
        title.includes("สั้นเกินไป") ||
        title.includes("ไม่ตรงกัน") ||
        title.includes("Error")
      ) {
        resolvedType = "error";
      } else {
        resolvedType = "warning";
      }
    }
    setAlertModal({
      visible: true,
      title,
      message,
      type: resolvedType,
    });
  };

  // สลับโหมดพร้อมล้างรหัสผ่านที่ค้างอยู่
  const switchMode = (nextMode) => {
    setMode(nextMode);
    setPassword("");
    setConfirmPassword("");
    setFocusedField(null);
  };

  const handleLogin = async () => {
    if (isSubmittingRef.current) return;
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      return showAlert(
        "กรุณากรอกข้อมูล",
        "กรุณากรอกอีเมลและรหัสผ่านให้ครบถ้วน"
      );
    }
    if (!isValidEmail(cleanEmail)) {
      return showAlert(
        "รูปแบบอีเมลไม่ถูกต้อง",
        "กรุณาตรวจสอบรูปแบบอีเมลของคุณ เช่น name@example.com"
      );
    }
    try {
      isSubmittingRef.current = true;
      if (isMountedRef.current) setLoading(true);
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (error) throw error;
      if (onLoginSuccess && data.user) {
        onLoginSuccess(data.user);
      }
    } catch (error) {
      showAlert("เข้าสู่ระบบไม่สำเร็จ", getErrorMessageTH(error));
    } finally {
      isSubmittingRef.current = false;
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  const handleGoogleLogin = async () => {
    if (isSubmittingRef.current) return;
    try {
      isSubmittingRef.current = true;
      if (isMountedRef.current) setGoogleLoading(true);

      if (Platform.OS === "web") {
        if (role === "super_admin") {
          sessionStorage.setItem("buddypos_google_admin", "1");
          sessionStorage.setItem("buddypos_admin_mode", "1");
          try {
            localStorage.setItem("buddypos_google_admin", "1");
          } catch (e) {}
        } else {
          sessionStorage.removeItem("buddypos_google_admin");
          try {
            localStorage.removeItem("buddypos_google_admin");
          } catch (e) {}
        }

        const isOriginSupported =
          window.location.origin === PRODUCTION_WEB_ORIGIN ||
          window.location.origin === "http://localhost:8081";

        if (isOriginSupported) {
          const rawNonce = generateRandomNonce();
          const hashedNonce = sha256Hex(rawNonce);
          const webState = `${role === "super_admin" ? "web_admin" : "web_owner"}.${rawNonce}`;

          sessionStorage.setItem("buddypos_google_nonce", rawNonce);
          try {
            localStorage.setItem("buddypos_google_nonce", rawNonce);
          } catch (e) {}

          const redirectUri = window.location.origin;

          const googleAuthUrl =
            `https://accounts.google.com/o/oauth2/v2/auth` +
            `?client_id=${encodeURIComponent(GOOGLE_WEB_CLIENT_ID)}` +
            `&redirect_uri=${encodeURIComponent(redirectUri)}` +
            `&response_type=id_token` +
            `&scope=${encodeURIComponent("openid email profile")}` +
            `&nonce=${encodeURIComponent(hashedNonce)}` +
            `&state=${encodeURIComponent(webState)}` +
            `&prompt=select_account`;

          window.location.assign(googleAuthUrl);
          return;
        }

        const lowerPath = (window.location.pathname || "").toLowerCase();
        const isWebAdminPath =
          lowerPath === "/admin" ||
          lowerPath.startsWith("/admin/");
        const targetRedirect =
          role === "super_admin"
            ? isWebAdminPath
              ? `${window.location.origin}/admin`
              : `${window.location.origin}${window.location.pathname}?mode=admin`
            : window.location.origin;
        const { error } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo: targetRedirect,
            queryParams: { prompt: "select_account" },
          },
        });
        if (error) throw error;
      } else {
        const appReturnUrl = AuthSession.makeRedirectUri({
          scheme: "buddypos",
          path: "auth/callback",
        });

        const rawNonce = generateRandomNonce();
        const hashedNonce = sha256Hex(rawNonce);
        const stateTag = `native_app_${Date.now()}`;

        const googleAuthUrl =
          `https://accounts.google.com/o/oauth2/v2/auth` +
          `?client_id=${encodeURIComponent(GOOGLE_WEB_CLIENT_ID)}` +
          `&redirect_uri=${encodeURIComponent(PRODUCTION_WEB_ORIGIN)}` +
          `&response_type=id_token` +
          `&scope=${encodeURIComponent("openid email profile")}` +
          `&nonce=${encodeURIComponent(hashedNonce)}` +
          `&state=${encodeURIComponent(stateTag)}` +
          `&prompt=select_account`;

        const result = await WebBrowser.openAuthSessionAsync(
          googleAuthUrl,
          appReturnUrl,
          { showInRecents: true }
        );

        if (result.type === "success" && result.url) {
          const resUrl = result.url;

          const getParam = (url, param) => {
            const match = url.match(new RegExp(`[#?&]${param}=([^&]*)`));
            return match ? decodeURIComponent(match[1]) : null;
          };

          const idToken = getParam(resUrl, "id_token");
          const accessToken = getParam(resUrl, "access_token");
          const refreshToken = getParam(resUrl, "refresh_token");
          const authCode = getParam(resUrl, "code");

          if (idToken) {
            const { data: sessionData, error: sessionError } =
              await supabase.auth.signInWithIdToken({
                provider: "google",
                token: idToken,
                nonce: rawNonce,
              });

            if (sessionError) throw sessionError;

            if (onLoginSuccess && sessionData?.user) {
              return onLoginSuccess(sessionData.user);
            }
          } else if (accessToken && refreshToken) {
            const { data: sessionData, error: sessionError } =
              await supabase.auth.setSession({
                access_token: accessToken,
                refresh_token: refreshToken,
              });

            if (sessionError) throw sessionError;

            if (onLoginSuccess && sessionData.user) {
              return onLoginSuccess(sessionData.user);
            }
          } else if (authCode) {
            const { data: sessionData, error: sessionError } =
              await supabase.auth.exchangeCodeForSession(authCode);

            if (sessionError) throw sessionError;

            if (onLoginSuccess && sessionData?.user) {
              return onLoginSuccess(sessionData.user);
            }
          }
        }

        const { data: currentSession } = await supabase.auth.getSession();
        if (currentSession?.session?.user && onLoginSuccess) {
          return onLoginSuccess(currentSession.session.user);
        }
      }
    } catch (error) {
      console.error("Google Auth Error:", error);
      showAlert("Google Auth Error", getErrorMessageTH(error));
    } finally {
      isSubmittingRef.current = false;
      if (isMountedRef.current) {
        setGoogleLoading(false);
      }
    }
  };

  const handleRegister = async () => {
    if (isSubmittingRef.current) return;
    const cleanEmail = email.trim();

    if (!cleanEmail || !password || !confirmPassword) {
      return showAlert(
        "กรุณากรอกข้อมูล",
        "กรุณากรอกข้อมูลให้ครบทุกช่อง"
      );
    }
    if (!isValidEmail(cleanEmail)) {
      return showAlert(
        "รูปแบบอีเมลไม่ถูกต้อง",
        "กรุณาตรวจสอบรูปแบบอีเมลของคุณ เช่น name@example.com"
      );
    }
    if (password.length < 6 || password.length > 20) {
      return showAlert(
        "ความยาวรหัสผ่านไม่ถูกต้อง",
        "รหัสผ่านต้องมีความยาว 6–20 ตัวอักษร"
      );
    }
    if (password !== confirmPassword) {
      return showAlert(
        "รหัสผ่านไม่ตรงกัน",
        "กรุณาตรวจสอบการยืนยันรหัสผ่านใหม่อีกครั้ง"
      );
    }

    try {
      isSubmittingRef.current = true;
      if (isMountedRef.current) setLoading(true);
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password: password,
      });

      if (error) throw error;

      // กรณีอีเมลนี้เคยสมัครไว้แล้ว (Supabase คืน identities เป็นอาเรย์ว่าง)
      if (
        data?.user &&
        Array.isArray(data.user.identities) &&
        data.user.identities.length === 0
      ) {
        showAlert(
          "อีเมลนี้ถูกใช้งานแล้ว",
          "อีเมลนี้มีบัญชีอยู่ในระบบแล้ว กรุณากดเข้าสู่ระบบ หรือเข้าสู่ระบบด้วย Google"
        );
        if (isMountedRef.current) switchMode("login");
        return;
      }

      // กรณีปิด Confirm Email ไว้ ระบบจะได้ session และเข้าสู่ระบบให้อัตโนมัติ
      if (data?.session && data?.user) {
        if (onLoginSuccess) onLoginSuccess(data.user);
        return;
      }

      if (data?.user) {
        showAlert(
          "ลงทะเบียนสำเร็จ!",
          "ระบบได้สร้างบัญชีของคุณแล้ว หากยังเข้าสู่ระบบไม่ได้ กรุณาตรวจสอบลิงก์ยืนยันตัวตนในอีเมลของคุณ"
        );
        if (isMountedRef.current) switchMode("login");
      }
    } catch (error) {
      showAlert("ลงทะเบียนไม่สำเร็จ", getErrorMessageTH(error));
    } finally {
      isSubmittingRef.current = false;
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  const handleForgotPassword = async () => {
    if (isSubmittingRef.current) return;
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      return showAlert(
        "กรุณากรอก Email",
        "ระบุ Email เพื่อรับลิงก์สำหรับตั้งรหัสผ่านใหม่"
      );
    }
    if (!isValidEmail(cleanEmail)) {
      return showAlert(
        "รูปแบบอีเมลไม่ถูกต้อง",
        "กรุณาตรวจสอบรูปแบบอีเมลของคุณ เช่น name@example.com"
      );
    }

    try {
      isSubmittingRef.current = true;
      if (isMountedRef.current) setLoading(true);

      let redirectUrl = "";
      if (Platform.OS === "web") {
        redirectUrl =
          role === "super_admin"
            ? `${window.location.origin}/admin`
            : window.location.origin;
      } else {
        redirectUrl = AuthSession.makeRedirectUri({
          scheme: "buddypos",
          path: "auth/callback",
        });
      }

      const { error } = await supabase.auth.resetPasswordForEmail(
        cleanEmail,
        {
          redirectTo: redirectUrl,
        }
      );

      if (error) throw error;

      showAlert(
        "ส่งอีเมลสำเร็จ",
        "ระบบได้ส่งลิงก์รีเซ็ตรหัสผ่านไปยัง Email ของคุณแล้ว กรุณาตรวจสอบกล่องข้อความ"
      );
      if (isMountedRef.current) switchMode("login");
    } catch (error) {
      showAlert("เกิดข้อผิดพลาด", getErrorMessageTH(error));
    } finally {
      isSubmittingRef.current = false;
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  const onSubmitMain =
    mode === "login"
      ? handleLogin
      : mode === "register"
      ? handleRegister
      : handleForgotPassword;

  const isEmailFocused = focusedField === "email";
  const isPassFocused = focusedField === "password";
  const isConfirmFocused = focusedField === "confirm";
  const isAdminPortal = role === "super_admin";

  return (
    <View style={[styles.root, isAdminPortal && styles.adminRoot]}>
      {/* แถบด้านบนสำหรับปุ่มย้อนกลับในโหมดปกติ (ซ่อนในโหมดเว็บแอดมินแยก) */}
      {!isAdminPortal && onBack ? (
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
      ) : (
        <View style={{ height: 12 }} />
      )}

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.scrollCenter}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.inner, isAdminPortal && { maxWidth: 420 }]}>
          {/* ส่วนหัวโลโก้ แยกดีไซน์ชัดเจนระหว่าง Admin Portal กับแอปหน้าร้าน */}
          <View style={[styles.brandHeader, isAdminPortal && { marginBottom: 14 }]}>
            <View style={[styles.brandLogoWrap, isAdminPortal && { marginBottom: 8 }]}>
              <View style={[styles.brandLogoBox, isAdminPortal && styles.adminLogoBox]}>
                <Image
                  source={require("../../assets/icon.png")}
                  style={styles.brandLogoImg}
                  resizeMode="cover"
                />
              </View>
              {isAdminPortal && (
                <View style={styles.adminCornerBadge}>
                  <Icon name="shield-checkmark" size={13} color="#FFFFFF" />
                </View>
              )}
            </View>

            {isAdminPortal && (
              <View style={styles.adminRoleTag}>
                <Icon name="terminal-outline" size={12} color="#047857" />
                <Text style={styles.adminRoleTagText}>SUPER ADMIN WEB CONSOLE</Text>
              </View>
            )}

            <Text style={[styles.brandTitle, isAdminPortal && styles.adminBrandTitle]}>
              {isAdminPortal ? "BuddyPOS Admin Portal" : "BuddyPOS"}
            </Text>
            <Text style={[styles.brandSub, isAdminPortal && styles.adminBrandSub]}>
              {isAdminPortal
                ? "ศูนย์ควบคุมการอนุมัติร้านค้าใหม่และตรวจสอบภาพรวมระบบกลาง"
                : "ระบบจัดการร้านอาหารสำหรับเจ้าของร้าน"}
            </Text>
          </View>

          {/* การ์ดฟอร์ม */}
          <View style={[styles.card, isAdminPortal && styles.adminCard]}>
            {isAdminPortal && <View style={styles.adminCardAccentBar} />}
            {isAdminPortal && mode !== "forgot" ? null : mode !== "forgot" ? (
              <View style={styles.segmentedBar}>
                <TouchableOpacity
                  style={[styles.segmentBtn, mode === "login" && styles.segmentBtnActive]}
                  onPress={() => switchMode("login")}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.segmentText, mode === "login" && styles.segmentTextActive]}>
                    เข้าสู่ระบบ
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.segmentBtn, mode === "register" && styles.segmentBtnActive]}
                  onPress={() => switchMode("register")}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.segmentText, mode === "register" && styles.segmentTextActive]}>
                    ลงทะเบียนใหม่
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.forgotHeaderBox}>
                <Text style={styles.forgotHeaderTitle}>ลืมรหัสผ่าน</Text>
                <Text style={styles.forgotHeaderSub}>กรอกอีเมลเพื่อรับลิงก์ตั้งรหัสผ่านใหม่</Text>
              </View>
            )}

            {/* ส่วนของ Input */}
            <View style={styles.formWrap}>
              {/* ช่องกรอก Email */}
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, isEmailFocused && styles.fieldLabelFocused]}>
                  อีเมลผู้ใช้งาน
                </Text>
                <View style={[styles.inputBox, isEmailFocused && styles.inputBoxFocused]}>
                  <View style={[styles.iconBadge, isEmailFocused && styles.iconBadgeFocused]}>
                    <Icon
                      name="mail-outline"
                      size={18}
                      color={isEmailFocused ? colors.primary : colors.textMuted}
                    />
                  </View>
                  <TextInput
                    style={styles.textInput}
                    placeholder="name@example.com"
                    placeholderTextColor={colors.textFaint}
                    value={email}
                    onChangeText={setEmail}
                    onFocus={() => setFocusedField("email")}
                    onBlur={() => setFocusedField(null)}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    returnKeyType={mode === "forgot" ? "done" : "next"}
                    onSubmitEditing={() => {
                      if (mode === "forgot") {
                        handleForgotPassword();
                      } else {
                        passwordRef.current?.focus();
                      }
                    }}
                  />
                  {email.length > 0 && (
                    <TouchableOpacity
                      style={styles.clearBtn}
                      onPress={() => setEmail("")}
                      activeOpacity={0.7}
                    >
                      <Icon name="close-circle" size={17} color={colors.textFaint} />
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              {/* ช่องกรอก Password */}
              {mode !== "forgot" && (
                <View style={styles.fieldGroup}>
                  <View style={styles.labelRow}>
                    <Text style={[styles.fieldLabel, isPassFocused && styles.fieldLabelFocused, { marginBottom: 0 }]}>
                      รหัสผ่าน
                    </Text>
                    {mode === "login" && (
                      <TouchableOpacity onPress={() => switchMode("forgot")} activeOpacity={0.7}>
                        <Text style={styles.forgotInlineText}>ลืมรหัสผ่าน?</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  <View style={[styles.inputBox, isPassFocused && styles.inputBoxFocused]}>
                    <View style={[styles.iconBadge, isPassFocused && styles.iconBadgeFocused]}>
                      <Icon
                        name="lock-closed-outline"
                        size={18}
                        color={isPassFocused ? colors.primary : colors.textMuted}
                      />
                    </View>
                    <TextInput
                      ref={passwordRef}
                      style={styles.textInput}
                      placeholder={mode === "register" ? "ตั้งรหัสผ่าน 6–20 ตัวอักษร" : "กรอกรหัสผ่านของคุณ (สูงสุด 20 ตัวอักษร)"}
                      placeholderTextColor={colors.textFaint}
                      value={password}
                      onChangeText={setPassword}
                      onFocus={() => setFocusedField("password")}
                      onBlur={() => setFocusedField(null)}
                      secureTextEntry={!showPassword}
                      maxLength={20}
                      returnKeyType={mode === "register" ? "next" : "done"}
                      onSubmitEditing={() => {
                        if (mode === "register") {
                          confirmRef.current?.focus();
                        } else {
                          handleLogin();
                        }
                      }}
                    />
                    <TouchableOpacity
                      style={styles.eyeTouch}
                      onPress={() => setShowPassword(!showPassword)}
                      activeOpacity={0.7}
                    >
                      <Icon
                        name={showPassword ? "eye-off-outline" : "eye-outline"}
                        size={20}
                        color={showPassword ? colors.primary : colors.textMuted}
                      />
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {/* ช่องยืนยัน Password */}
              {mode === "register" && (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, isConfirmFocused && styles.fieldLabelFocused]}>
                    ยืนยันรหัสผ่านอีกครั้ง
                  </Text>
                  <View style={[styles.inputBox, isConfirmFocused && styles.inputBoxFocused]}>
                    <View style={[styles.iconBadge, isConfirmFocused && styles.iconBadgeFocused]}>
                      <Icon
                        name="shield-checkmark-outline"
                        size={18}
                        color={isConfirmFocused ? colors.primary : colors.textMuted}
                      />
                    </View>
                    <TextInput
                      ref={confirmRef}
                      style={styles.textInput}
                      placeholder="กรอกรหัสผ่านซ้ำอีกครั้ง (6–20 ตัวอักษร)"
                      placeholderTextColor={colors.textFaint}
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      onFocus={() => setFocusedField("confirm")}
                      onBlur={() => setFocusedField(null)}
                      secureTextEntry={!showPassword}
                      maxLength={20}
                      returnKeyType="done"
                      onSubmitEditing={handleRegister}
                    />
                  </View>
                </View>
              )}

              {/* ปุ่มหลัก */}
              <TouchableOpacity
                style={[styles.submitBtn, isAdminPortal && styles.adminSubmitBtn]}
                onPress={onSubmitMain}
                disabled={loading || googleLoading}
                activeOpacity={0.85}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    {isAdminPortal && mode === "login" && (
                      <Icon name="shield-checkmark-outline" size={18} color="#FFFFFF" />
                    )}
                    <Text style={styles.submitBtnText}>
                      {mode === "login" && (isAdminPortal ? "เข้าสู่ระบบผู้ดูแลระบบ (Super Admin)" : "เข้าสู่ระบบ")}
                      {mode === "register" && "สร้างบัญชีเจ้าของร้าน"}
                      {mode === "forgot" && "ส่งลิงก์ตั้งรหัสผ่านใหม่"}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>

              {/* ปุ่ม Google */}
              {mode === "login" && (
                <>
                  <View style={styles.orRow}>
                    <View style={styles.orLine} />
                    <Text style={styles.orText}>หรือดำเนินการต่อด้วย</Text>
                    <View style={styles.orLine} />
                  </View>

                  <TouchableOpacity
                    style={styles.googleBtn}
                    onPress={handleGoogleLogin}
                    disabled={loading || googleLoading}
                    activeOpacity={0.85}
                  >
                    {googleLoading ? (
                      <ActivityIndicator color={colors.text} />
                    ) : (
                      <View style={styles.googleInner}>
                        <Icon name="logo-google" size={18} color="#EA4335" />
                        <Text style={styles.googleText}>เข้าสู่ระบบด้วย Google</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                </>
              )}
            </View>

            {mode === "forgot" && (
              <TouchableOpacity style={styles.centerLinkBtn} onPress={() => switchMode("login")}>
                <Text style={styles.centerLinkText}>กลับไปหน้าเข้าสู่ระบบ</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </ScrollView>

      {/* Custom Alert Popup Modal */}
      <Modal
        visible={alertModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setAlertModal((prev) => ({ ...prev, visible: false }))}
      >
        <View style={styles.alertOverlay}>
          <View style={styles.alertCard}>
            <View
              style={[
                styles.alertIconCircle,
                alertModal.type === "success"
                  ? styles.alertIconSuccess
                  : alertModal.type === "warning"
                  ? styles.alertIconWarning
                  : styles.alertIconError,
              ]}
            >
              <Icon
                name={
                  alertModal.type === "success"
                    ? "checkmark-circle"
                    : alertModal.type === "warning"
                    ? "alert-circle"
                    : "close-circle"
                }
                size={30}
                color={
                  alertModal.type === "success"
                    ? colors.success
                    : alertModal.type === "warning"
                    ? colors.warning
                    : colors.danger
                }
              />
            </View>
            <Text style={styles.alertTitle}>{alertModal.title}</Text>
            <Text style={styles.alertMessage}>{alertModal.message}</Text>
            <TouchableOpacity
              style={[
                styles.alertBtn,
                isAdminPortal && { backgroundColor: "#0F172A" },
              ]}
              onPress={() => setAlertModal((prev) => ({ ...prev, visible: false }))}
              activeOpacity={0.85}
            >
              <Text style={styles.alertBtnText}>ตกลง</Text>
            </TouchableOpacity>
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
  adminRoot: {
    backgroundColor: "#F1F5F9",
  },
  adminTopBar: {
    width: "100%",
    backgroundColor: "#0F172A",
    borderBottomWidth: 1,
    borderBottomColor: "#1E293B",
    paddingVertical: 8,
    paddingHorizontal: spacing.xl,
    alignItems: "center",
  },
  adminTopBarInner: {
    width: "100%",
    maxWidth: 1080,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  adminTopBrandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  adminTopShield: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: "rgba(16, 185, 129, 0.15)",
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.35)",
    alignItems: "center",
    justifyContent: "center",
  },
  adminTopTitle: {
    color: "#F8FAFC",
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  adminSecurityPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(16, 185, 129, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(52, 211, 153, 0.3)",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  adminSecurityPillText: {
    color: "#34D399",
    fontSize: 11,
    fontWeight: "700",
  },
  brandLogoWrap: {
    position: "relative",
    marginBottom: 8,
  },
  adminLogoBox: {
    width: 46,
    height: 46,
    borderRadius: 13,
    marginBottom: 0,
    borderWidth: 2,
    borderColor: "#0F172A",
  },
  adminCornerBadge: {
    position: "absolute",
    bottom: -3,
    right: -5,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#0F172A",
    borderWidth: 2,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  adminRoleTag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#D1FAE5",
    borderWidth: 1,
    borderColor: "#6EE7B7",
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 999,
    marginBottom: 2,
  },
  adminRoleTagText: {
    fontSize: 10,
    fontWeight: "800",
    color: "#065F46",
    letterSpacing: 0.6,
  },
  adminBrandTitle: {
    color: "#0F172A",
    fontSize: 20,
  },
  adminBrandSub: {
    color: "#475569",
    fontSize: 12,
    maxWidth: 380,
    lineHeight: 16,
    marginTop: 1,
  },
  adminCard: {
    position: "relative",
    overflow: "hidden",
    borderColor: "#CBD5E1",
    paddingTop: 16,
    paddingBottom: 14,
    paddingHorizontal: 20,
  },
  adminCardAccentBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: "#0F172A",
  },
  adminCardHeaderBox: {
    marginBottom: 12,
  },
  adminCardHeaderTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 8,
  },
  adminHeaderIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "#ECFDF5",
    borderWidth: 1,
    borderColor: "#A7F3D0",
    alignItems: "center",
    justifyContent: "center",
  },
  adminCardHeaderTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: "#0F172A",
  },
  adminCardHeaderSub: {
    fontSize: 11.5,
    color: "#64748B",
    marginTop: 1,
    lineHeight: 15,
  },
  adminNoticeStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#F0FDF4",
    borderWidth: 1,
    borderColor: "#BBF7D0",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  adminNoticeStripText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: "600",
    color: "#166534",
  },
  adminSubmitBtn: {
    backgroundColor: "#0F172A",
  },
  topBar: {
    width: "100%",
    paddingHorizontal: spacing.xl,
    paddingTop: 16,
    paddingBottom: 4,
    alignItems: "flex-start",
  },
  topLeftBackBtn: {
    flexDirection: "row",
    alignItems: "center",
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
    fontWeight: "600",
    color: colors.textSecondary,
    marginLeft: 4,
  },
  container: {
    flex: 1,
  },
  scrollCenter: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: spacing.xl,
    paddingTop: 6,
    paddingBottom: 14,
  },
  inner: {
    width: "100%",
    maxWidth: 420,
    alignItems: "center",
  },

  /* ส่วนหัวโลโก้เหมือน RoleSelectScreen */
  brandHeader: {
    alignItems: "center",
    marginBottom: 14,
  },
  brandLogoBox: {
    width: 60,
    height: 60,
    borderRadius: 16,
    backgroundColor: colors.primary,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
    marginBottom: 10,
    ...shadow.raised,
  },
  brandLogoImg: {
    width: "100%",
    height: "100%",
  },
  brandTitle: {
    fontSize: 24,
    fontWeight: "800",
    color: colors.text,
    letterSpacing: -0.4,
    textAlign: "center",
  },
  brandSub: {
    fontSize: 13.5,
    color: colors.textMuted,
    marginTop: 4,
    textAlign: "center",
  },

  /* การ์ดหลัก */
  card: {
    width: "100%",
    backgroundColor: colors.surface,
    borderRadius: 18,
    paddingVertical: 20,
    paddingHorizontal: 22,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.card,
  },

  /* แถบสลับโหมด เข้าสู่ระบบ / ลงทะเบียน */
  segmentedBar: {
    flexDirection: "row",
    backgroundColor: colors.surfaceSubtle,
    padding: 4,
    borderRadius: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: "center",
  },
  segmentBtnActive: {
    backgroundColor: "#FFFFFF",
    ...shadow.sm,
  },
  segmentText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: colors.textMuted,
  },
  segmentTextActive: {
    color: colors.text,
    fontWeight: "700",
  },

  forgotHeaderBox: {
    alignItems: "center",
    marginBottom: 14,
  },
  forgotHeaderTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: colors.text,
  },
  forgotHeaderSub: {
    fontSize: 12.5,
    color: colors.textMuted,
    marginTop: 3,
  },

  /* ส่วนของ Input ดีไซน์ใหม่ */
  formWrap: {
    width: "100%",
  },
  fieldGroup: {
    marginBottom: 12,
  },
  labelRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 5,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: "700",
    color: colors.textSecondary,
    marginBottom: 5,
  },
  fieldLabelFocused: {
    color: colors.primary,
  },
  forgotInlineText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: colors.primary,
  },
  inputBox: {
    flexDirection: "row",
    alignItems: "center",
    height: 44,
    backgroundColor: "#F8FAFC",
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 8,
  },
  inputBoxFocused: {
    backgroundColor: "#FFFFFF",
    borderColor: colors.primary,
    ...Platform.select({
      web: {
        boxShadow: "0 0 0 3px rgba(5, 150, 105, 0.12)",
      },
      default: {},
    }),
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: colors.borderLight,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 8,
  },
  iconBadgeFocused: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primaryBorder,
  },
  textInput: {
    flex: 1,
    height: "100%",
    fontSize: 14,
    fontWeight: "500",
    color: colors.text,
    ...Platform.select({
      web: {
        outlineStyle: "none",
      },
      default: {},
    }),
  },
  clearBtn: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  eyeTouch: {
    width: 30,
    height: 30,
    borderRadius: 8,
    justifyContent: "center",
    alignItems: "center",
  },

  /* ปุ่มกด */
  submitBtn: {
    height: 44,
    backgroundColor: colors.primary,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
    ...shadow.sm,
  },
  submitBtnText: {
    color: "#FFFFFF",
    fontSize: 14.5,
    fontWeight: "700",
  },
  orRow: {
    flexDirection: "row",
    alignItems: "center",
    marginVertical: 12,
  },
  orLine: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border,
  },
  orText: {
    marginHorizontal: 10,
    fontSize: 11.5,
    color: colors.textFaint,
    fontWeight: "500",
  },
  googleBtn: {
    height: 44,
    backgroundColor: "#FFFFFF",
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  googleInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  googleText: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.text,
  },
  centerLinkBtn: {
    marginTop: 18,
    alignItems: "center",
  },
  centerLinkText: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.primary,
  },
  alertOverlay: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  alertCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 24,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.raised,
  },
  alertIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  alertIconError: {
    backgroundColor: colors.dangerSoft,
  },
  alertIconSuccess: {
    backgroundColor: colors.successSoft,
  },
  alertIconWarning: {
    backgroundColor: colors.warningSoft,
  },
  alertTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: colors.text,
    textAlign: "center",
    marginBottom: 6,
  },
  alertMessage: {
    fontSize: 13.5,
    color: colors.textSecondary,
    textAlign: "center",
    lineHeight: 20,
    marginBottom: 20,
  },
  alertBtn: {
    width: "100%",
    height: 44,
    backgroundColor: colors.primary,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  alertBtnText: {
    color: "#FFFFFF",
    fontSize: 14.5,
    fontWeight: "700",
  },
});
