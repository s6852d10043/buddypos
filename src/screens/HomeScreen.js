// HomeScreen.js
import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  StatusBar,
  TextInput,
  Alert,
  Platform,
  ActivityIndicator,
  Image,
  Linking,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { supabase } from '../lib/supabase';
import Icon from '../theme/Icon';
import { colors, spacing, radius, fontSize, shadow } from '../theme';
import { showAppAlert, showAppConfirm } from '../components/AppDialogHost';
import FloatingInput from '../components/FloatingInput';
import OwnerAccountDrawer, { OwnerAccountButton } from '../components/OwnerAccountDrawer';
import SupportChatModal from '../components/SupportChatModal';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // จำกัดขนาดรูปไม่เกิน 10 MB

// Helper: แปลงรูปภาพเป็น WebP บน Web Browser ผ่าน Canvas
const convertToWebPOnWeb = (uri) => {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);

      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Canvas toBlob failed'));
        },
        'image/webp',
        0.8
      );
    };
    img.onerror = (error) => reject(error);
    img.src = uri;
  });
};

export default function HomeScreen({ session, navigation, onLogout }) {
  const [restaurants, setRestaurants] = useState([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState(null);
  const [loading, setLoading] = useState(true);
  const [accountDrawerVisible, setAccountDrawerVisible] = useState(false);

  // State ฟอร์ม
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [restaurantName, setRestaurantName] = useState('');
  const [ownerFullName, setOwnerFullName] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [storeAddress, setStoreAddress] = useState('');
  const [storeImages, setStoreImages] = useState([]); // สูงสุด 5 รูป (รูปแรก = โลโก้/หน้าร้าน, รูปถัดไป = ภายในร้าน)
  const [submitting, setSubmitting] = useState(false);
  const [supportChatVisible, setSupportChatVisible] = useState(false);
  const [chatStore, setChatStore] = useState(null);

  // Synchronous locks & lifecycle guards
  const isMountedRef = useRef(true);
  const isSavingRef = useRef(false);
  const isDeletingRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    fetchRestaurants();

    // Realtime ซิงค์สถานะร้านค้าเมื่อแอดมินกดอนุมัติหรือระงับร้าน
    const channel = supabase
      .channel(`owner-restaurants-${session?.user?.id || 'guest'}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'restaurants',
        },
        (payload) => {
          if (!isMountedRef.current) return;
          const row = payload.new || payload.old;
          if (!row?.owner_id || row.owner_id === session?.user?.id) {
            fetchRestaurants();
          }
        }
      )
      .subscribe();

    return () => {
      isMountedRef.current = false;
      supabase.removeChannel(channel);
    };
  }, [session?.user?.id]);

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

  // 1. READ: ดึงข้อมูลร้านค้าทั้งหมด
  const fetchRestaurants = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('restaurants')
        .select('*')
        .eq('owner_id', session?.user?.id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      if (!isMountedRef.current) return;

      setRestaurants(data || []);
      if (data && data.length > 0) {
        setSelectedRestaurant(data[0]);
      } else {
        setSelectedRestaurant(null);
        openCreateForm();
      }
    } catch (error) {
      console.error('Fetch Restaurants Error:', error);
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  // เลือกรูปภาพจากเครื่อง (ได้สูงสุด 5 รูป: โลโก้/หน้าร้าน และรูปภายในร้าน)
  const pickImages = async () => {
    const remaining = 5 - storeImages.length;
    if (remaining <= 0) {
      showAppAlert('ครบจำนวนสูงสุดแล้ว', 'แนบรูปภาพร้านค้าได้สูงสุด 5 รูป (โลโก้/หน้าร้าน และรูปภายในร้าน)', {
        type: 'warning',
      });
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsMultipleSelection: true,
      selectionLimit: remaining,
      quality: 0.8,
    });

    if (!result.canceled && result.assets && result.assets.length > 0) {
      const validUris = [];
      let hasOversized = false;

      for (const asset of result.assets) {
        let sizeBytes = asset.fileSize || asset.file?.size || 0;
        if (!sizeBytes && Platform.OS === 'web' && asset.uri) {
          try {
            const resp = await fetch(asset.uri);
            const blob = await resp.blob();
            sizeBytes = blob.size || 0;
          } catch (e) {}
        }
        if (sizeBytes > MAX_IMAGE_BYTES) {
          hasOversized = true;
          continue;
        }
        if (asset.uri) validUris.push(asset.uri);
      }

      if (hasOversized) {
        showAppAlert(
          'ไฟล์รูปขนาดใหญ่เกินไป',
          'บางรูปภาพมีขนาดเกิน 10 MB ระบบจำกัดขนาดไม่เกิน 10 MB ต่อรูปครับ',
          { type: 'warning' }
        );
      }

      if (validUris.length > 0) {
        setStoreImages((prev) => [...prev, ...validUris].slice(0, 5));
      }
    }
  };

  const removeStoreImage = (indexToRemove) => {
    setStoreImages((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const base64ToArrayBuffer = (base64) => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/[^A-Za-z0-9+/=]/g, '');
    const len = clean.length;
    let bufferLength = (len * 3) / 4;
    if (clean[len - 1] === '=') bufferLength--;
    if (clean[len - 2] === '=') bufferLength--;
    const bytes = new Uint8Array(bufferLength);
    let p = 0;
    for (let i = 0; i < len; i += 4) {
      const encoded1 = chars.indexOf(clean[i]);
      const encoded2 = chars.indexOf(clean[i + 1]);
      const encoded3 = clean[i + 2] === '=' ? 0 : chars.indexOf(clean[i + 2]);
      const encoded4 = clean[i + 3] === '=' ? 0 : chars.indexOf(clean[i + 3]);
      bytes[p++] = (encoded1 << 2) | (encoded2 >> 4);
      if (clean[i + 2] !== '=') bytes[p++] = ((encoded2 & 15) << 4) | (encoded3 >> 2);
      if (clean[i + 3] !== '=') bytes[p++] = ((encoded3 & 3) << 6) | (encoded4 & 63);
    }
    return bytes.buffer;
  };

  // อัปโหลดรูปภาพไปยัง Supabase Storage พร้อมแปลงไฟล์เป็น .webp
  const uploadImage = async (uri) => {
    if (!uri || uri.startsWith('http')) return uri;

    const fileName = `${Date.now()}_${Math.random().toString(36).substring(7)}.webp`;
    const filePath = `logos/${fileName}`;
    let uploadPayload;

    try {
      if (Platform.OS === 'web') {
        uploadPayload = await convertToWebPOnWeb(uri);
      } else {
        const manipulatedImage = await ImageManipulator.manipulateAsync(
          uri,
          [{ resize: { width: 800 } }],
          {
            compress: 0.8,
            format: ImageManipulator.SaveFormat.WEBP,
            base64: true,
          }
        );

        if (manipulatedImage.base64) {
          uploadPayload = base64ToArrayBuffer(manipulatedImage.base64);
        } else {
          const response = await fetch(manipulatedImage.uri);
          uploadPayload = await response.blob();
        }
      }

      const payloadSize = uploadPayload?.byteLength ?? uploadPayload?.size ?? 0;
      if (payloadSize > MAX_IMAGE_BYTES) {
        throw new Error('ขนาดไฟล์รูปภาพต้องไม่เกิน 10 MB');
      }

      const { error: uploadError } = await supabase.storage
        .from('restaurant-images')
        .upload(filePath, uploadPayload, {
          contentType: 'image/webp',
          upsert: true,
        });

      if (uploadError) throw uploadError;

      const { data } = supabase.storage
        .from('restaurant-images')
        .getPublicUrl(filePath);

      return data.publicUrl;
    } catch (error) {
      console.error('Upload Error:', error);
      throw error;
    }
  };

  // 2. CREATE / UPDATE: บันทึกข้อมูลร้านค้าพร้อมข้อมูลยืนยันตัวตนเพื่อรอแอดมินอนุมัติ
  const handleSaveStore = async () => {
    if (isSavingRef.current) return;

    const cleanStoreName = restaurantName.trim();
    const cleanFullName = ownerFullName.trim();
    const cleanPhone = ownerPhone.replace(/[^0-9]/g, '');
    const cleanAddress = storeAddress.trim();

    const showFormWarning = (msg) => {
      showAppAlert('กรุณากรอกข้อมูลให้ครบถ้วน', msg, { type: 'warning' });
    };

    if (storeImages.length === 0) {
      showFormWarning('กรุณาแนบรูปภาพโลโก้/หน้าร้านอย่างน้อย 1 รูปเพื่อใช้ตรวจสอบอนุมัติ');
      return;
    }
    if (!cleanStoreName) {
      showFormWarning('กรุณากรอกชื่อร้านค้า');
      return;
    }
    if (!cleanFullName) {
      showFormWarning('กรุณากรอกชื่อ-นามสกุลจริงของเจ้าของร้าน');
      return;
    }
    if (cleanPhone.length < 9 || cleanPhone.length > 10) {
      showFormWarning('กรุณากรอกเบอร์โทรศัพท์ติดต่อที่ถูกต้อง (9-10 หลัก)');
      return;
    }
    if (!cleanAddress) {
      showFormWarning('กรุณากรอกที่อยู่ร้านค้า');
      return;
    }

    if (!editingId) {
      if (restaurants.length >= 1) {
        showAppAlert('ไม่สามารถสร้างร้านเพิ่มได้', 'จำกัด 1 บัญชีสามารถสร้างได้เพียง 1 ร้านค้าเท่านั้น', {
          type: 'warning',
        });
        return;
      }
      const { count } = await supabase
        .from('restaurants')
        .select('id', { count: 'exact', head: true })
        .eq('owner_id', session?.user?.id);
      if ((count || 0) >= 1) {
        showAppAlert('ไม่สามารถสร้างร้านเพิ่มได้', 'จำกัด 1 บัญชีสามารถสร้างได้เพียง 1 ร้านค้าเท่านั้น', {
          type: 'warning',
        });
        return;
      }
    }

    try {
      isSavingRef.current = true;
      setSubmitting(true);
      const uploadedUrls = [];
      for (const uri of storeImages.slice(0, 5)) {
        if (uri && !uri.startsWith('http')) {
          const publicUrl = await uploadImage(uri);
          if (publicUrl) uploadedUrls.push(publicUrl);
        } else if (uri) {
          uploadedUrls.push(uri);
        }
      }

      const uploadedImageUrl = uploadedUrls[0] || null;
      const galleryUrls = uploadedUrls.slice(1);
      const packedMeta = `${session?.user?.email || ''} ||| ${cleanFullName} ||| ${cleanPhone} ||| ${cleanAddress}`;

      if (editingId) {
        let { error } = await supabase
          .from('restaurants')
          .update({
            name: cleanStoreName,
            image_url: uploadedImageUrl,
            gallery_urls: galleryUrls,
            owner_full_name: cleanFullName,
            owner_phone: cleanPhone,
            store_address: cleanAddress,
            owner_email: packedMeta,
          })
          .eq('id', editingId);

        if (error) {
          const fallbackRes = await supabase
            .from('restaurants')
            .update({
              name: cleanStoreName,
              image_url: uploadedImageUrl,
              owner_email: packedMeta,
            })
            .eq('id', editingId);
          error = fallbackRes.error;
        }

        if (error) throw error;
      } else {
        let { data, error } = await supabase
          .from('restaurants')
          .insert([
            {
              name: cleanStoreName,
              image_url: uploadedImageUrl,
              gallery_urls: galleryUrls,
              owner_id: session?.user?.id,
              owner_full_name: cleanFullName,
              owner_phone: cleanPhone,
              store_address: cleanAddress,
              owner_email: packedMeta,
              status: 'pending',
            },
          ])
          .select();

        if (error) {
          const fallbackIns = await supabase
            .from('restaurants')
            .insert([
              {
                name: cleanStoreName,
                image_url: uploadedImageUrl,
                owner_id: session?.user?.id,
                owner_email: packedMeta,
                status: 'pending',
              },
            ])
            .select();
          data = fallbackIns.data;
          error = fallbackIns.error;
        }

        if (error) throw error;
        if (data && data.length > 0 && isMountedRef.current) {
          setSelectedRestaurant(data[0]);
        }
      }

      if (isMountedRef.current) {
        resetForm();
        fetchRestaurants();
      }

      const successMsg = editingId
        ? 'บันทึกการแก้ไขข้อมูลร้านค้าเรียบร้อยแล้ว'
        : 'ส่งคำขอเปิดร้านค้าใหม่เรียบร้อยแล้ว!\n\nสถานะปัจจุบัน: รอผู้ดูแลระบบ (Admin) ตรวจสอบข้อมูลและกดอนุมัติก่อนเปิดใช้งาน';
      showAppAlert('สำเร็จ', successMsg, { type: 'success' });
    } catch (error) {
      console.error('Save Store Error:', error);
      const errorMsg = error.message || 'ไม่สามารถบันทึกข้อมูลได้';
      showAppAlert('เกิดข้อผิดพลาด', errorMsg, { type: 'error' });
    } finally {
      isSavingRef.current = false;
      if (isMountedRef.current) {
        setSubmitting(false);
      }
    }
  };

  // 3. DELETE: ลบร้านค้า
  const handleDeleteStore = (store) => {
    if (isDeletingRef.current) return;

    const confirmAction = async () => {
      if (isDeletingRef.current) return;
      try {
        isDeletingRef.current = true;
        setLoading(true);
        const { error } = await supabase
          .from('restaurants')
          .delete()
          .eq('id', store.id);

        if (error) throw error;

        if (isMountedRef.current) {
          if (selectedRestaurant?.id === store.id) {
            setSelectedRestaurant(null);
          }
          fetchRestaurants();
        }

        const msg = `ลบร้าน "${store.name}" เรียบร้อยแล้ว`;
        showAppAlert('สำเร็จ', msg, { type: 'success' });
      } catch (error) {
        console.error('Delete Store Error:', error);
        const errorMsg = error.message || 'ไม่สามารถลบร้านค้าได้';
        showAppAlert('เกิดข้อผิดพลาด', errorMsg, { type: 'error' });
      } finally {
        isDeletingRef.current = false;
        if (isMountedRef.current) {
          setLoading(false);
        }
      }
    };

    showAppConfirm(
      'ยืนยันการลบ',
      `คุณต้องการลบร้าน "${store.name}" ใช่หรือไม่?`,
      confirmAction,
      { tone: 'danger', confirmLabel: 'ลบร้านค้า' }
    );
  };

  // ฟังก์ชันกดเข้าร้านค้า (ต้องได้รับการอนุมัติ status === 'active' เท่านั้น)
  const handleEnterStore = (store) => {
    if (store?.status === 'pending') {
      const msg =
        'ร้านค้านี้กำลังอยู่ในสถานะ "รอแอดมินตรวจสอบและอนุมัติ"\n\nเมื่อผู้ดูแลระบบตรวจสอบชื่อ-นามสกุล เบอร์โทร ที่อยู่ และรูปร้านค้าเรียบร้อยแล้ว คุณจะสามารถเข้าใช้งานระบบจัดการร้านได้ทันที';
      showAppConfirm(
        'รอการอนุมัติจากผู้ดูแลระบบ',
        msg,
        () => {
          setChatStore(store);
          setSupportChatVisible(true);
        },
        {
          tone: 'warning',
          cancelLabel: 'ปิด',
          confirmLabel: 'แชทกับแอดมิน',
          confirmColor: colors.primary,
          confirmIcon: 'chatbubble-ellipses-outline',
          requireDeleteWord: false,
        }
      );
      return;
    }
    if (store?.status === 'suspended') {
      const reasonLine = store?.suspend_reason
        ? `\n\nเหตุผลที่ระงับ: ${store.suspend_reason}`
        : '';
      const msg = `ร้านค้านี้ถูกระงับการใช้งานชั่วคราวโดยผู้ดูแลระบบกลาง (Super Admin)${reasonLine}\n\nกรุณาติดต่อผู้ดูแลระบบเพื่อดำเนินการแก้ไข`;
      showAppConfirm(
        'ถูกระงับการใช้งาน',
        msg,
        () => {
          setChatStore(store);
          setSupportChatVisible(true);
        },
        {
          tone: 'error',
          cancelLabel: 'ปิด',
          confirmLabel: 'แชทกับแอดมิน',
          confirmColor: colors.primary,
          confirmIcon: 'chatbubble-ellipses-outline',
          requireDeleteWord: false,
        }
      );
      return;
    }
    setSelectedRestaurant(store);
    navigation?.navigate('StoreDashboard', {
      restaurantId: store.id,
      restaurantName: store.name,
      image_url: store.image_url || null,
    });
  };

  const openCreateForm = () => {
    if (restaurants.length >= 1) {
      showAppAlert('ไม่สามารถสร้างร้านเพิ่มได้', 'จำกัด 1 บัญชีสามารถสร้างได้เพียง 1 ร้านค้าเท่านั้น', {
        type: 'warning',
      });
      return;
    }
    setEditingId(null);
    setRestaurantName('');
    setOwnerFullName('');
    setOwnerPhone('');
    setStoreAddress('');
    setStoreImages([]);
    setShowForm(true);
  };

  const formatPhoneInput = (raw) => {
    const digits = String(raw || '').replace(/[^0-9]/g, '').slice(0, 10);
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  };

  const openEditForm = (store) => {
    const v = parseStoreVerification(store);
    const existingGallery = Array.isArray(store.gallery_urls) ? store.gallery_urls : [];
    const combinedImages = [store.image_url, ...existingGallery].filter(Boolean).slice(0, 5);
    setEditingId(store.id);
    setRestaurantName(store.name || '');
    setOwnerFullName(v.fullName);
    setOwnerPhone(formatPhoneInput(v.phone));
    setStoreAddress(v.address);
    setStoreImages(combinedImages);
    setShowForm(true);
  };

  const resetForm = () => {
    setShowForm(false);
    setEditingId(null);
    setRestaurantName('');
    setOwnerFullName('');
    setOwnerPhone('');
    setStoreAddress('');
    setStoreImages([]);
  };

  const handleLogout = async () => {
    if (onLogout) {
      await onLogout();
    } else {
      await supabase.auth.signOut();
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.surface} />
      <ScrollView contentContainerStyle={styles.container}>
        
        {/* Header */}
        <View style={styles.header}>
          <View style={{ flex: 1, minWidth: 0, marginRight: 10 }}>
            <Text style={styles.greetingText} numberOfLines={1}>ระบบจัดการร้านค้า</Text>
            <Text style={styles.userEmail} numberOfLines={1}>{session?.user?.email}</Text>
          </View>
          <OwnerAccountButton onPress={() => setAccountDrawerVisible(true)} />
        </View>

        {/* Section Title */}
        <View style={styles.sectionHeader}>
          <View style={styles.sectionTitleRow}>
            <Icon name="storefront-outline" size={20} color={colors.primary} />
            <Text style={styles.sectionTitle}>ร้านค้าของคุณ</Text>
          </View>
          {(showForm || restaurants.length === 0) && (
            <TouchableOpacity 
              onPress={() => (showForm ? resetForm() : openCreateForm())}
              style={styles.toggleAddBtn}
              activeOpacity={0.7}
            >
              <Icon
                name={showForm ? 'close' : 'add'}
                size={16}
                color={colors.primary}
              />
              <Text style={styles.actionText}>
                {showForm ? 'ยกเลิก' : 'เพิ่มร้านใหม่'}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* ฟอร์ม เพิ่ม/แก้ไข ร้านค้า */}
        {showForm && (
          <View style={styles.formCard}>
            <View style={styles.formTitleRow}>
              <Icon
                name={editingId ? 'create-outline' : 'add-circle-outline'}
                size={18}
                color={colors.primaryDeep}
              />
              <Text style={styles.formTitle}>
                {editingId ? 'แก้ไขข้อมูลร้านค้า' : 'ลงทะเบียนขอเปิดร้านค้าใหม่'}
              </Text>
            </View>

            {!editingId && (
              <View
                style={{
                  backgroundColor: colors.warningSoft,
                  borderRadius: radius.sm,
                  padding: 10,
                  marginBottom: 14,
                  borderWidth: 1,
                  borderColor: colors.warning,
                }}
              >
                <Text style={{ fontSize: 12, color: colors.text, fontWeight: '600', lineHeight: 18 }}>
                  กรุณากรอกข้อมูลยืนยันตัวตนและแนบรูปร้านค้าให้ครบถ้วน หลังกดส่งคำขอจะต้องรอแอดมินกดอนุมัติก่อนเริ่มใช้งานร้าน
                </Text>
              </View>
            )}
            
            <View style={styles.multiImageSection}>
              <View style={styles.multiImageHeader}>
                <Text style={styles.multiImageTitle}>
                  รูปโลโก้/หน้าร้าน และรูปภายในร้าน <Text style={{ color: colors.danger }}>*</Text>
                </Text>
                <Text style={styles.multiImageCount}>{storeImages.length}/5 รูป</Text>
              </View>
              <Text style={styles.multiImageHint}>
                รูปแรกจะใช้เป็นรูปโลโก้หรือหน้าร้าน ส่วนรูปที่ 2-5 ใช้เป็นรูปบรรยากาศภายในร้าน (ไม่เกิน 10 MB/รูป)
              </Text>

              <View style={styles.multiImageGrid}>
                {storeImages.map((uri, idx) => (
                  <View key={`${uri}-${idx}`} style={styles.galleryItemWrap}>
                    <Image source={{ uri }} style={styles.galleryThumbImg} />
                    <View
                      style={[
                        styles.galleryRoleBadge,
                        idx === 0 ? styles.galleryRolePrimary : styles.galleryRoleSecondary,
                      ]}
                    >
                      <Text style={styles.galleryRoleText}>
                        {idx === 0 ? 'โลโก้/หน้าร้าน' : 'ภายในร้าน'}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.galleryRemoveBtn}
                      onPress={() => removeStoreImage(idx)}
                      activeOpacity={0.8}
                    >
                      <Icon name="close" size={14} color="#FFFFFF" />
                    </TouchableOpacity>
                  </View>
                ))}

                {storeImages.length < 5 && (
                  <TouchableOpacity
                    style={styles.galleryAddSlot}
                    onPress={pickImages}
                    activeOpacity={0.8}
                  >
                    <Icon name="camera-outline" size={24} color={colors.primary} />
                    <Text style={styles.galleryAddText}>
                      {storeImages.length === 0 ? 'แนบรูปร้าน *' : 'เพิ่มรูป'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            <FloatingInput
              label="ชื่อร้านค้า"
              icon="storefront-outline"
              required
              value={restaurantName}
              onChangeText={setRestaurantName}
            />

            <FloatingInput
              label="ชื่อ-นามสกุลจริงของเจ้าของร้าน"
              icon="person-outline"
              required
              value={ownerFullName}
              onChangeText={setOwnerFullName}
            />

            <FloatingInput
              label="เบอร์โทรศัพท์ติดต่อ"
              icon="call-outline"
              required
              value={ownerPhone}
              onChangeText={(txt) => setOwnerPhone(formatPhoneInput(txt))}
              keyboardType="phone-pad"
              maxLength={12}
            />

            <FloatingInput
              label="ที่อยู่ร้านค้า"
              icon="location-outline"
              required
              value={storeAddress}
              onChangeText={setStoreAddress}
              multiline
            />

            <TouchableOpacity
              style={styles.saveStoreBtn}
              onPress={handleSaveStore}
              disabled={submitting}
              activeOpacity={0.85}
            >
              {submitting ? (
                <ActivityIndicator color={colors.textOnPrimary} size="small" />
              ) : (
                <Text style={styles.saveStoreBtnText}>
                  {editingId ? 'บันทึกการแก้ไข' : 'ส่งคำขอเปิดร้านค้า (รออนุมัติ)'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* List รายการร้านค้า */}
        {loading ? (
          <ActivityIndicator color={colors.primary} style={{ marginVertical: 30 }} />
        ) : restaurants.length === 0 && !showForm ? (
          <View style={styles.noStoreBox}>
            <View style={styles.noStoreIconWrap}>
              <Icon name="storefront-outline" size={32} color={colors.textFaint} />
            </View>
            <Text style={styles.noStoreTitle}>ยังไม่มีร้านค้าในระบบ</Text>
            <Text style={styles.noStoreSubtitle}>สร้างร้านค้าของคุณเพื่อเริ่มใช้งานระบบ</Text>
            <TouchableOpacity style={styles.addFirstStoreBtn} onPress={openCreateForm} activeOpacity={0.85}>
              <Icon name="add" size={18} color={colors.textOnPrimary} />
              <Text style={styles.addFirstStoreBtnText}>สร้างร้านค้าแรก</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.storeListContainer}>
            {restaurants.map((item) => {
              const isSelected = selectedRestaurant?.id === item.id;
              const vInfo = parseStoreVerification(item);
              return (
                <View 
                  key={item.id} 
                  style={[styles.storeCard, isSelected && styles.selectedStoreCard]}
                >
                  <TouchableOpacity
                    style={styles.storeMainInfo}
                    onPress={() => handleEnterStore(item)}
                    activeOpacity={0.7}
                  >
                    {item.image_url ? (
                      <Image source={{ uri: item.image_url }} style={styles.storeAvatar} />
                    ) : (
                      <View style={styles.storeIconBox}>
                        <Icon name="storefront-outline" size={24} color={colors.primary} />
                      </View>
                    )}
                    
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                        <Text style={[styles.storeName, isSelected && styles.selectedStoreName]}>
                          {item.name}
                        </Text>
                        {item.status === 'pending' ? (
                          <View style={{ backgroundColor: colors.warningSoft, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12 }}>
                            <Text style={{ fontSize: 10, fontWeight: '700', color: colors.warning }}>รอแอดมินอนุมัติ</Text>
                          </View>
                        ) : item.status === 'suspended' ? (
                          <View style={{ backgroundColor: colors.dangerSoft, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12 }}>
                            <Text style={{ fontSize: 10, fontWeight: '700', color: colors.danger }}>ถูกระงับ</Text>
                          </View>
                        ) : (
                          <View style={{ backgroundColor: colors.primarySoft, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12 }}>
                            <Text style={{ fontSize: 10, fontWeight: '700', color: colors.primaryDeep }}>อนุมัติแล้ว • เปิดใช้งาน</Text>
                          </View>
                        )}
                      </View>
                      {vInfo.fullName || vInfo.phone ? (
                        <Text style={[styles.storeIdText, { marginTop: 2 }]} numberOfLines={1}>
                          ผู้ดูแล: {vInfo.fullName || '-'} ({vInfo.phone || '-'})
                        </Text>
                      ) : null}
                      {vInfo.address ? (
                        <Text style={styles.storeIdText} numberOfLines={1}>
                          ที่อยู่: {vInfo.address}
                        </Text>
                      ) : (
                        <Text style={styles.storeIdText}>ID: {item.id.substring(0, 8)}...</Text>
                      )}
                      {item.status === 'suspended' && item.suspend_reason ? (
                        <View
                          style={{
                            marginTop: 6,
                            backgroundColor: colors.dangerSoft,
                            borderWidth: 1,
                            borderColor: '#FECACA',
                            borderRadius: 8,
                            paddingHorizontal: 8,
                            paddingVertical: 5,
                            flexDirection: 'row',
                            alignItems: 'flex-start',
                            gap: 5,
                          }}
                        >
                          <Icon name="alert-circle-outline" size={14} color={colors.danger} />
                          <Text
                            style={{
                              flex: 1,
                              fontSize: 11.5,
                              color: colors.danger,
                              fontWeight: '600',
                              lineHeight: 16,
                            }}
                          >
                            เหตุผลที่ระงับ: {item.suspend_reason}
                          </Text>
                        </View>
                      ) : null}
                    </View>

                    <Icon
                      name={item.status === 'pending' ? 'time-outline' : item.status === 'suspended' ? 'ban-outline' : 'chevron-forward'}
                      size={20}
                      color={item.status === 'pending' ? colors.warning : item.status === 'suspended' ? colors.danger : colors.primary}
                    />
                  </TouchableOpacity>

                  <View style={styles.cardActions}>
                    <TouchableOpacity 
                      style={styles.actionBtnEdit} 
                      onPress={() => openEditForm(item)}
                      activeOpacity={0.7}
                    >
                      <Icon name="create-outline" size={14} color={colors.info} />
                      <Text style={styles.actionBtnEditText}>แก้ไข</Text>
                    </TouchableOpacity>

                    <TouchableOpacity 
                      style={styles.actionBtnDelete} 
                      onPress={() => handleDeleteStore(item)}
                      activeOpacity={0.7}
                    >
                      <Icon name="trash-outline" size={14} color={colors.danger} />
                      <Text style={styles.actionBtnDeleteText}>ลบ</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        )}

      </ScrollView>

      <OwnerAccountDrawer
        visible={accountDrawerVisible}
        onClose={() => setAccountDrawerVisible(false)}
        session={session}
        onLogout={handleLogout}
      />

      <SupportChatModal
        visible={supportChatVisible}
        onClose={() => setSupportChatVisible(false)}
        senderRole="owner"
        restaurantId={chatStore?.id || restaurants?.[0]?.id || null}
        storeName={chatStore?.name || restaurants?.[0]?.name || ''}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  container: {
    padding: spacing.xl,
    paddingBottom: 40,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xxl,
    paddingBottom: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  greetingText: {
    fontSize: fontSize.xl,
    fontWeight: '700',
    color: colors.text,
  },
  userEmail: {
    fontSize: fontSize.sm + 1,
    color: colors.textMuted,
    marginTop: 2,
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  logoutBtnText: {
    color: colors.danger,
    fontWeight: '600',
    fontSize: fontSize.sm,
    marginLeft: 4,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sectionTitle: {
    fontSize: fontSize.lg + 2,
    fontWeight: '700',
    color: colors.text,
    marginLeft: 8,
  },
  toggleAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primarySoft,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
  },
  actionText: {
    color: colors.primary,
    fontWeight: '700',
    fontSize: fontSize.md,
    marginLeft: 4,
  },
  formCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.lg,
    padding: spacing.lg,
    marginBottom: spacing.xl,
    ...shadow.card,
  },
  formTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  formTitle: {
    fontSize: fontSize.lg,
    fontWeight: '700',
    color: colors.primaryDeep,
    marginLeft: 6,
  },
  multiImageSection: {
    marginBottom: spacing.md,
  },
  multiImageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  multiImageTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  multiImageCount: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  multiImageHint: {
    fontSize: 11.5,
    color: colors.textMuted,
    marginBottom: 10,
  },
  multiImageGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  galleryItemWrap: {
    width: 88,
    height: 88,
    borderRadius: radius.md,
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
  },
  galleryThumbImg: {
    width: '100%',
    height: '100%',
  },
  galleryRoleBadge: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingVertical: 2,
    alignItems: 'center',
  },
  galleryRolePrimary: {
    backgroundColor: 'rgba(5, 150, 105, 0.88)',
  },
  galleryRoleSecondary: {
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
  },
  galleryRoleText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  galleryRemoveBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(220, 38, 38, 0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  galleryAddSlot: {
    width: 88,
    height: 88,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    borderWidth: 1.5,
    borderColor: colors.primaryBorder,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  galleryAddText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primaryDeep,
    textAlign: 'center',
  },
  input: {
    height: 46,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: fontSize.md,
    backgroundColor: colors.surface,
    color: colors.text,
    marginBottom: spacing.md,
  },
  saveStoreBtn: {
    backgroundColor: colors.primary,
    height: 46,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveStoreBtnText: {
    color: colors.textOnPrimary,
    fontWeight: '700',
    fontSize: fontSize.md,
  },
  storeListContainer: {
    marginBottom: spacing.xl,
  },
  storeCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    ...shadow.card,
  },
  selectedStoreCard: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  storeMainInfo: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  storeAvatar: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    marginRight: spacing.md,
  },
  storeIconBox: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: spacing.md,
  },
  storeName: {
    fontSize: fontSize.lg,
    fontWeight: '700',
    color: colors.text,
  },
  selectedStoreName: {
    color: colors.primaryDark,
  },
  storeIdText: {
    fontSize: fontSize.sm,
    color: colors.textFaint,
    marginTop: 2,
  },
  cardActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    marginTop: spacing.md,
    paddingTop: 10,
  },
  actionBtnEdit: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.infoSoft,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    marginRight: 8,
  },
  actionBtnEditText: {
    color: colors.info,
    fontSize: fontSize.sm,
    fontWeight: '700',
    marginLeft: 4,
  },
  actionBtnDelete: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.dangerSoft,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
  },
  actionBtnDeleteText: {
    color: colors.danger,
    fontSize: fontSize.sm,
    fontWeight: '700',
    marginLeft: 4,
  },
  noStoreBox: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.xxl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.xl,
    ...shadow.card,
  },
  noStoreIconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  noStoreTitle: {
    fontSize: fontSize.lg,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 6,
  },
  noStoreSubtitle: {
    fontSize: fontSize.sm + 1,
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: spacing.lg,
  },
  addFirstStoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    height: 44,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.md,
  },
  addFirstStoreBtnText: {
    color: colors.textOnPrimary,
    fontWeight: '700',
    fontSize: fontSize.md,
    marginLeft: 4,
  },
});
