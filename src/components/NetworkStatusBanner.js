// src/components/NetworkStatusBanner.js
// แถบแจ้งเตือนด้านบนอัตโนมัติเมื่ออินเทอร์เน็ต/Wi-Fi หลุด (รองรับทั้ง Web และ Mobile)
import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, Text, View, Platform, AppState } from 'react-native';
import Icon from '../theme/Icon';
import { colors } from '../theme';

const HEALTH_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || '';

export default function NetworkStatusBanner() {
  const [isOffline, setIsOffline] = useState(
    Platform.OS === 'web' && typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [justReconnected, setJustReconnected] = useState(false);
  const wasOfflineRef = useRef(false);
  const reconnectTimerRef = useRef(null);

  useEffect(() => {
    const markOffline = () => {
      wasOfflineRef.current = true;
      setIsOffline(true);
      setJustReconnected(false);
    };

    const markOnline = () => {
      setIsOffline(false);
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false;
        setJustReconnected(true);
        if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = setTimeout(() => {
          setJustReconnected(false);
        }, 3500);
      }
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('offline', markOffline);
      window.addEventListener('online', markOnline);
      return () => {
        window.removeEventListener('offline', markOffline);
        window.removeEventListener('online', markOnline);
        if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      };
    }

    // Native (Android / iOS): ตรวจการเชื่อมต่อเบาๆ ทุก 20 วินาทีและเมื่อกลับเข้าแอป
    let active = true;
    const pingServer = async () => {
      if (!HEALTH_URL) return;
      try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 5000);
        await fetch(HEALTH_URL, { method: 'HEAD', signal: controller.signal });
        clearTimeout(tid);
        if (active) markOnline();
      } catch (e) {
        if (active) markOffline();
      }
    };

    const intervalId = setInterval(pingServer, 20000);
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') pingServer();
    });

    return () => {
      active = false;
      clearInterval(intervalId);
      appSub?.remove?.();
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    };
  }, []);

  if (!isOffline && !justReconnected) return null;

  return (
    <View style={[styles.banner, isOffline ? styles.bannerOffline : styles.bannerOnline]}>
      <Icon
        name={isOffline ? 'cloud-offline-outline' : 'checkmark-circle-outline'}
        size={16}
        color="#FFFFFF"
      />
      <Text style={styles.text} numberOfLines={2}>
        {isOffline
          ? 'ขาดการเชื่อมต่ออินเทอร์เน็ต — กรุณาตรวจสอบ Wi-Fi ก่อนกดคิดเงินหรือส่งออเดอร์'
          : 'เชื่อมต่ออินเทอร์เน็ตกลับคืนแล้ว'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  bannerOffline: {
    backgroundColor: colors.danger,
  },
  bannerOnline: {
    backgroundColor: colors.primary,
  },
  text: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center',
  },
});
