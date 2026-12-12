// src/screens/EditStoreScreen.js
import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  SafeAreaView,
  StatusBar,
  ScrollView,
  ActivityIndicator,
  Platform,
  Image,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { supabase } from '../lib/supabase';
import Icon from '../theme/Icon';
import { colors, spacing, radius, fontSize, shadow } from '../theme';
import { showAppAlert } from '../components/AppDialogHost';
import FloatingInput from '../components/FloatingInput';

const MAX_STORE_PHOTOS = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

const formatPhoneDisplay = (raw) => {
  const d = String(raw || '').replace(/[^0-9]/g, '').slice(0, 10);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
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
    const e1 = chars.indexOf(clean[i]);
    const e2 = chars.indexOf(clean[i + 1]);
    const e3 = clean[i + 2] === '=' ? 0 : chars.indexOf(clean[i + 2]);
    const e4 = clean[i + 3] === '=' ? 0 : chars.indexOf(clean[i + 3]);
    bytes[p++] = (e1 << 2) | (e2 >> 4);
    if (clean[i + 2] !== '=') bytes[p++] = ((e2 & 15) << 4) | (e3 >> 2);
    if (clean[i + 3] !== '=') bytes[p++] = ((e3 & 3) << 6) | (e4 & 63);
  }
  return bytes.buffer;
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

export default function EditStoreScreen({ store, onBack, onStoreUpdated }) {
  const restaurantId = store?.restaurantId || store?.id;
  const initialMeta = parseStoreVerification(store);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState(store?.name || store?.restaurantName || '');
  const [ownerFullName, setOwnerFullName] = useState(initialMeta.fullName);
  const [phone, setPhone] = useState(formatPhoneDisplay(initialMeta.phone));
  const [address, setAddress] = useState(initialMeta.address);
  const [ownerEmailBase, setOwnerEmailBase] = useState(initialMeta.email);
  const [photos, setPhotos] = useState([]);

  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (restaurantId) {
      fetchStoreDetails();
    }
  }, [restaurantId]);

  const fetchStoreDetails = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('restaurants')
        .select('*')
        .eq('id', restaurantId)
        .maybeSingle();

      if (error) throw error;
      if (data && isMountedRef.current) {
        const meta = parseStoreVerification(data);
        setName(data.name || '');
        setOwnerFullName(meta.fullName);
        setPhone(formatPhoneDisplay(meta.phone));
        setAddress(meta.address);
        setOwnerEmailBase(meta.email);

        const existingPhotos = [];
        if (data.image_url) {
          existingPhotos.push(data.image_url);
        }
        if (Array.isArray(data.gallery_urls) && data.gallery_urls.length > 0) {
          data.gallery_urls.forEach((u) => {
            if (u && !existingPhotos.includes(u)) existingPhotos.push(u);
          });
        }
        setPhotos(existingPhotos.slice(0, MAX_STORE_PHOTOS));
      }
    } catch (err) {
      console.error('Fetch store details error:', err);
      showAppAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถโหลดข้อมูลร้านค้าได้');
    } finally {
      if (isMountedRef.current) setLoading(false);
    }
  };

  const handlePickPhotos = async () => {
    try {
      const slotsLeft = MAX_STORE_PHOTOS - photos.length;
      if (slotsLeft <= 0) {
        showAppAlert('ครบจำนวนแล้ว', `อัปโหลดรูปได้สูงสุด ${MAX_STORE_PHOTOS} รูป`);
        return;
      }

      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showAppAlert('คำเตือน', 'กรุณาอนุญาตการเข้าถึงคลังภาพเพื่อเลือกรูปร้านค้า');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsMultipleSelection: true,
        selectionLimit: slotsLeft,
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const added = [];
        for (const asset of result.assets.slice(0, slotsLeft)) {
          let sizeBytes = asset.fileSize || asset.file?.size || 0;
          if (!sizeBytes && Platform.OS === 'web' && asset.uri) {
            try {
              const resp = await fetch(asset.uri);
              const blob = await resp.blob();
              sizeBytes = blob.size || 0;
            } catch (e) {}
          }
          if (sizeBytes > MAX_IMAGE_BYTES) {
            showAppAlert('รูปภาพมีขนาดใหญ่เกินไป', 'กรุณาเลือกรูปขนาดไม่เกิน 10 MB ต่อรูป');
            continue;
          }
          added.push(asset.uri);
        }
        if (added.length > 0) {
          setPhotos((prev) => [...prev, ...added].slice(0, MAX_STORE_PHOTOS));
        }
      }
    } catch (err) {
      console.error('Pick store photos error:', err);
      showAppAlert('เกิดข้อผิดพลาด', 'ไม่สามารถเลือกรูปภาพได้');
    }
  };

  const uploadSinglePhoto = async (uri) => {
    if (uri.startsWith('http://') || uri.startsWith('https://')) {
      return uri;
    }

    const manipResult = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: 1000 } }],
      { compress: 0.82, format: ImageManipulator.SaveFormat.WEBP, base64: Platform.OS !== 'web' }
    );

    let payload;
    if (Platform.OS !== 'web' && manipResult.base64) {
      payload = base64ToArrayBuffer(manipResult.base64);
    } else {
      const resp = await fetch(manipResult.uri);
      payload = await resp.blob();
    }

    const payloadSize = payload?.byteLength ?? payload?.size ?? 0;
    if (payloadSize > MAX_IMAGE_BYTES) {
      throw new Error('ขนาดไฟล์รูปภาพต้องไม่เกิน 10 MB');
    }

    const fileName = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}.webp`;
    const filePath = `logos/${fileName}`;

    const { error } = await supabase.storage
      .from('restaurant-images')
      .upload(filePath, payload, {
        contentType: 'image/webp',
        upsert: true,
      });

    if (error) throw error;
    const { data } = supabase.storage.from('restaurant-images').getPublicUrl(filePath);
    return data.publicUrl;
  };

  const handleSave = async () => {
    if (saving) return;
    const cleanStoreName = name.trim();
    const cleanFullName = ownerFullName.trim();
    const cleanPhone = phone.replace(/[^0-9]/g, '');
    const cleanAddress = address.trim();

    if (!cleanStoreName) {
      showAppAlert('ข้อมูลไม่ครบถ้วน', 'กรุณากรอกชื่อร้านค้า');
      return;
    }
    if (!cleanFullName) {
      showAppAlert('ข้อมูลไม่ครบถ้วน', 'กรุณากรอกชื่อ-นามสกุลจริงของเจ้าของร้าน');
      return;
    }
    if (cleanPhone.length < 9 || cleanPhone.length > 10) {
      showAppAlert('เบอร์โทรศัพท์ไม่ถูกต้อง', 'กรุณากรอกเบอร์โทรศัพท์ติดต่อให้ครบถ้วน (9-10 หลัก)');
      return;
    }
    if (!cleanAddress) {
      showAppAlert('ข้อมูลไม่ครบถ้วน', 'กรุณากรอกที่อยู่ร้านค้า');
      return;
    }
    if (photos.length === 0) {
      showAppAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาอัปโหลดรูปโลโก้/หน้าร้านอย่างน้อย 1 รูป');
      return;
    }

    try {
      setSaving(true);
      const uploadedUrls = [];
      for (const uri of photos.slice(0, MAX_STORE_PHOTOS)) {
        const url = await uploadSinglePhoto(uri);
        if (url) uploadedUrls.push(url);
      }

      const uploadedImageUrl = uploadedUrls[0] || null;
      const galleryUrls = uploadedUrls.slice(1);
      const packedMeta = `${ownerEmailBase || ''} ||| ${cleanFullName} ||| ${cleanPhone} ||| ${cleanAddress}`;

      const updatePayload = {
        name: cleanStoreName,
        image_url: uploadedImageUrl,
        gallery_urls: galleryUrls,
        owner_full_name: cleanFullName,
        owner_phone: cleanPhone,
        store_address: cleanAddress,
        owner_email: packedMeta,
      };

      let { error } = await supabase
        .from('restaurants')
        .update(updatePayload)
        .eq('id', restaurantId);

      if (error) {
        const fallbackRes = await supabase
          .from('restaurants')
          .update({
            name: cleanStoreName,
            image_url: uploadedImageUrl,
            owner_email: packedMeta,
          })
          .eq('id', restaurantId);
        error = fallbackRes.error;
      }

      if (error) throw error;

      showAppAlert('บันทึกสำเร็จ', 'อัปเดตข้อมูลร้านค้าเรียบร้อยแล้ว', { type: 'success' });
      if (onStoreUpdated) {
        onStoreUpdated({ id: restaurantId, ...updatePayload });
      } else if (onBack) {
        onBack();
      }
    } catch (err) {
      console.error('Update store error:', err);
      showAppAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถบันทึกข้อมูลร้านค้าได้');
    } finally {
      if (isMountedRef.current) setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.surface} />

      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={onBack} activeOpacity={0.75}>
          <Icon name="chevron-back" size={18} color={colors.primaryDark} />
          <Text style={styles.backBtnText}>กลับแดชบอร์ด</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>แก้ไขข้อมูลร้านค้า</Text>
        <View style={{ width: 88 }} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContainer}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.card}>
          {loading ? (
            <ActivityIndicator size="large" color={colors.primary} style={{ marginVertical: 40 }} />
          ) : (
            <>
              <View style={styles.cardTitleRow}>
                <Icon name="create-outline" size={19} color={colors.primaryDark} />
                <Text style={styles.cardTitle}>แก้ไขข้อมูลร้านค้า</Text>
              </View>

              {/* รูปโลโก้/หน้าร้าน และรูปภายในร้าน (สูงสุด 5 รูป) */}
              <View style={styles.photoHeaderRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.photoLabel}>
                    รูปโลโก้/หน้าร้าน และรูปภายในร้าน <Text style={{ color: colors.danger }}>*</Text>
                  </Text>
                  <Text style={styles.photoHint}>
                    รูปแรกจะใช้เป็นรูปโลโก้หรือหน้าร้าน ส่วนรูปที่ 2-5 ใช้เป็นรูปบรรยากาศภายในร้าน (ไม่เกิน 10 MB/รูป)
                  </Text>
                </View>
                <View style={styles.photoCountPill}>
                  <Text style={styles.photoCountText}>
                    {photos.length}/{MAX_STORE_PHOTOS} รูป
                  </Text>
                </View>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginBottom: 18 }}
              >
                <View style={styles.photoRow}>
                  {photos.map((uri, idx) => (
                    <View key={`${uri}_${idx}`} style={styles.photoThumbWrap}>
                      <Image source={{ uri }} style={styles.photoThumb} />
                      <TouchableOpacity
                        style={styles.removePhotoBtn}
                        onPress={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Icon name="close" size={12} color="#FFFFFF" />
                      </TouchableOpacity>
                      <View
                        style={[
                          styles.photoTag,
                          idx === 0 ? styles.photoTagPrimary : styles.photoTagSub,
                        ]}
                      >
                        <Text style={styles.photoTagText}>
                          {idx === 0 ? 'โลโก้/หน้าร้าน' : 'ภายในร้าน'}
                        </Text>
                      </View>
                    </View>
                  ))}

                  {photos.length < MAX_STORE_PHOTOS && (
                    <TouchableOpacity
                      style={styles.addPhotoBox}
                      onPress={handlePickPhotos}
                      activeOpacity={0.8}
                    >
                      <Icon name="camera-outline" size={24} color={colors.primaryDark} />
                      <Text style={styles.addPhotoText}>เพิ่มรูป</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </ScrollView>

              <FloatingInput
                label="ชื่อร้านค้า"
                icon="storefront-outline"
                required
                value={name}
                onChangeText={setName}
                maxLength={80}
              />

              <FloatingInput
                label="ชื่อ-นามสกุลจริงของเจ้าของร้าน"
                icon="person-outline"
                required
                value={ownerFullName}
                onChangeText={setOwnerFullName}
                maxLength={80}
              />

              <FloatingInput
                label="เบอร์โทรศัพท์ติดต่อ"
                icon="call-outline"
                required
                value={phone}
                onChangeText={(txt) => setPhone(formatPhoneDisplay(txt))}
                keyboardType="phone-pad"
                maxLength={12}
              />

              <FloatingInput
                label="ที่อยู่ร้านค้า"
                icon="location-outline"
                required
                value={address}
                onChangeText={setAddress}
                multiline
                maxLength={240}
              />

              <TouchableOpacity
                style={[styles.saveBtn, saving && { opacity: 0.7 }]}
                onPress={handleSave}
                disabled={saving}
                activeOpacity={0.85}
              >
                {saving ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.saveBtnText}>บันทึกการแก้ไข</Text>
                )}
              </TouchableOpacity>
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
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
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  scrollContainer: {
    padding: 16,
    paddingBottom: 40,
    alignItems: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 760,
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    ...shadow.card,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  photoHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 10,
  },
  photoLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  photoHint: {
    fontSize: 11.5,
    color: colors.textMuted,
    marginTop: 2,
  },
  photoCountPill: {
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  photoCountText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  photoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 4,
  },
  photoThumbWrap: {
    width: 84,
    height: 84,
    borderRadius: 14,
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 1,
    borderColor: colors.border,
  },
  photoThumb: {
    width: '100%',
    height: '100%',
  },
  removePhotoBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoTag: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingVertical: 2,
    alignItems: 'center',
  },
  photoTagPrimary: {
    backgroundColor: colors.primary,
  },
  photoTagSub: {
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
  },
  photoTagText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  addPhotoBox: {
    width: 84,
    height: 84,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.primaryBorder,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  addPhotoText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  saveBtn: {
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
    ...shadow.sm,
  },
  saveBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
