import { Platform } from 'react-native';
import { createClient } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

// บน Web ใช้ sessionStorage แยกอิสระรายแท็บ เพื่อให้เปิดหลายแท็บ (แอดมิน / เจ้าของร้าน / แคชเชียร์ / ครัว / ลูกค้า) พร้อมกันได้ในเบราว์เซอร์เดียวโดยไม่ชนกัน
// บน Mobile (Android/iOS) ใช้ AsyncStorage ตามปกติเพื่อจำสถานะล็อกอินถาวรในเครื่อง
const authStorage =
  Platform.OS === 'web'
    ? {
        getItem: (key) => {
          try {
            if (typeof window !== 'undefined' && window.sessionStorage) {
              return Promise.resolve(window.sessionStorage.getItem(key));
            }
          } catch (e) {}
          return Promise.resolve(null);
        },
        setItem: (key, value) => {
          try {
            if (typeof window !== 'undefined' && window.sessionStorage) {
              window.sessionStorage.setItem(key, value);
            }
          } catch (e) {}
          return Promise.resolve();
        },
        removeItem: (key) => {
          try {
            if (typeof window !== 'undefined' && window.sessionStorage) {
              window.sessionStorage.removeItem(key);
            }
          } catch (e) {}
          return Promise.resolve();
        },
      }
    : AsyncStorage;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: authStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});