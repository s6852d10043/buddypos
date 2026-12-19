// src/screens/MenuManagementScreen.js
import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  SafeAreaView,
  StatusBar,
  ScrollView,
  TextInput,
  Alert,
  Platform,
  ActivityIndicator,
  Modal,
  Image,
  Switch,
  useWindowDimensions,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import Icon from '../theme/Icon';
import { colors, spacing, radius, fontSize, shadow } from '../theme';
import { showAppAlert, showAppConfirm } from '../components/AppDialogHost';
import OptionGroupsEditor, {
  DEFAULT_STORE_INGREDIENTS,
  applyDefaultCategoryOptionGroups,
  createPresetGroup,
  normalizeDiningOptionGroups,
} from '../components/OptionGroupsEditor';
import StoreOptionGroupsModal, {
  DEFAULT_STORE_OPTION_GROUPS,
} from '../components/StoreOptionGroupsModal';
import Ingredient86Modal, { getMenuIngredientStatus } from '../components/Ingredient86Modal';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // จำกัดขนาดรูปไม่เกิน 10 MB
const CATEGORIES = ['ทั้งหมด', 'อาหารจานหลัก', 'ทานเล่น', 'เครื่องดื่ม', 'ของหวาน', 'อื่น ๆ'];

export default function MenuManagementScreen({ store, onBack }) {
  const { width: windowWidth } = useWindowDimensions();
  const isCompactMobile = windowWidth < 560;
  const cardWidth = windowWidth >= 1080 ? '23.8%' : windowWidth >= 740 ? '32%' : '48.2%';
  const restaurantId = store?.restaurantId || store?.id;
  const restaurantName = store?.restaurantName || store?.name || 'ร้านค้าของคุณ';

  const [menuItems, setMenuItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Filter & Search States
  const [selectedCategory, setSelectedCategory] = useState('ทั้งหมด');
  const [searchQuery, setSearchQuery] = useState('');

  // Multi-Select & Bulk Action States (Concept B)
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedMenuIds, setSelectedMenuIds] = useState(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  // Modal States
  const [modalVisible, setModalVisible] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [fullImageUri, setFullImageUri] = useState(null);

  // Form States
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [category, setCategory] = useState('อาหารจานหลัก');
  const [imageUrl, setImageUrl] = useState('');
  const [isAvailable, setIsAvailable] = useState(true);
  const [optionGroups, setOptionGroups] = useState([]);

  // AI Menu Scanner States
  const [aiQuota, setAiQuota] = useState({ limit: 10, used: 0, remaining: 10 });
  const [aiPickerModalVisible, setAiPickerModalVisible] = useState(false);
  const [aiSelectedImages, setAiSelectedImages] = useState([]);
  const [aiScanning, setAiScanning] = useState(false);
  const [aiReviewModalVisible, setAiReviewModalVisible] = useState(false);
  const [aiScannedItems, setAiScannedItems] = useState([]);
  const [aiSavingBulk, setAiSavingBulk] = useState(false);
  const [expandedReviewItemId, setExpandedReviewItemId] = useState(null);
  const [editingReviewGroupKey, setEditingReviewGroupKey] = useState(null);
  const [addingGroupForItemId, setAddingGroupForItemId] = useState(null);
  const [aiReviewCategory, setAiReviewCategory] = useState('ทั้งหมด');
  const [categoryPickerItemId, setCategoryPickerItemId] = useState(null);

  // Store Central Option Groups States (คลังตัวเลือกเสริมส่วนกลางของร้าน)
  const [storeOptionGroups, setStoreOptionGroups] = useState(DEFAULT_STORE_OPTION_GROUPS);
  const [optionGroupsModalVisible, setOptionGroupsModalVisible] = useState(false);

  // Shared Out-of-Stock Ingredients (ปิดวัตถุดิบหมดที่ใช้ร่วมกันหลายเมนู)
  const [disabledIngredients, setDisabledIngredients] = useState([]);
  const [ingredient86Visible, setIngredient86Visible] = useState(false);
  const [togglingIngredientName, setTogglingIngredientName] = useState(null);

  // Store Central Ingredients States (วัตถุดิบกลางของร้าน)
  const [storeIngredients, setStoreIngredients] = useState(DEFAULT_STORE_INGREDIENTS);
  const [ingredientsModalVisible, setIngredientsModalVisible] = useState(false);
  const [editingIngredients, setEditingIngredients] = useState(DEFAULT_STORE_INGREDIENTS);
  const [savingIngredients, setSavingIngredients] = useState(false);

  // Pre-save AI Menu Image Generation Prompt & Progress
  const [aiImageConfirmVisible, setAiImageConfirmVisible] = useState(false);
  const [aiImageProgress, setAiImageProgress] = useState({
    active: false,
    current: 0,
    total: 0,
    currentName: '',
  });

  // Synchronous locks & lifecycle guards
  const isMountedRef = useRef(true);
  const isSavingRef = useRef(false);
  const isDeletingRef = useRef(false);
  const togglingIdsRef = useRef(new Set());
  const aiDraftLoadedRef = useRef(false);
  const aiDraftStorageKey = restaurantId ? `buddypos_ai_scan_draft_${restaurantId}` : null;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // โหลดรายการที่ AI สแกนค้างไว้ (พักไว้ก่อน) จากเครื่อง เพื่อให้รีเฟรชหน้าแล้วไม่หาย
  useEffect(() => {
    let cancelled = false;
    aiDraftLoadedRef.current = false;
    if (!aiDraftStorageKey) return;

    (async () => {
      try {
        const raw = await AsyncStorage.getItem(aiDraftStorageKey);
        if (!cancelled && isMountedRef.current && raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setAiScannedItems(
              parsed.map((it) => ({
                ...it,
                option_groups: normalizeDiningOptionGroups(it.option_groups || []),
              }))
            );
          }
        }
      } catch (e) {
        console.warn('Load AI scan draft error:', e);
      } finally {
        if (!cancelled) aiDraftLoadedRef.current = true;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [aiDraftStorageKey]);

  // บันทึกรายการที่ AI สแกนค้างไว้ลงเครื่องอัตโนมัติทุกครั้งที่มีการแก้ไข หรือเคลียร์เมื่อบันทึก/ลบทิ้งแล้ว
  useEffect(() => {
    if (!aiDraftStorageKey || !aiDraftLoadedRef.current) return;
    (async () => {
      try {
        if (Array.isArray(aiScannedItems) && aiScannedItems.length > 0) {
          await AsyncStorage.setItem(aiDraftStorageKey, JSON.stringify(aiScannedItems));
        } else {
          await AsyncStorage.removeItem(aiDraftStorageKey);
        }
      } catch (e) {
        console.warn('Persist AI scan draft error:', e);
      }
    })();
  }, [aiScannedItems, aiDraftStorageKey]);

  useEffect(() => {
    if (restaurantId) {
      fetchMenuItems();
      fetchAiQuota();
      fetchStoreIngredients();
    }
  }, [restaurantId]);

  const fetchStoreIngredients = async () => {
    try {
      const { data, error } = await supabase
        .from('restaurants')
        .select('store_ingredients, store_option_groups, disabled_ingredients')
        .eq('id', restaurantId)
        .maybeSingle();
      if (!error && isMountedRef.current) {
        if (Array.isArray(data?.store_ingredients) && data.store_ingredients.length > 0) {
          setStoreIngredients(data.store_ingredients);
        }
        if (Array.isArray(data?.store_option_groups)) {
          setStoreOptionGroups(data.store_option_groups);
        }
        setDisabledIngredients(
          Array.isArray(data?.disabled_ingredients) ? data.disabled_ingredients : []
        );
      }
    } catch (err) {
      console.warn('Fetch store option groups error:', err);
    }
  };

  const handleToggleSharedIngredient = async (ingredientName, isCurrentlyDisabled, alsoToggleNamedMenus) => {
    if (togglingIngredientName || !ingredientName) return;
    const nextAvail = Boolean(isCurrentlyDisabled);
    try {
      setTogglingIngredientName(ingredientName);
      const { data, error } = await supabase.rpc('toggle_ingredient_availability', {
        p_restaurant_id: restaurantId,
        p_ingredient_name: ingredientName,
        p_is_available: nextAvail,
        p_staff_token: null,
        p_also_toggle_matching_menus: Boolean(alsoToggleNamedMenus),
      });
      if (error) throw error;
      if (!data || !data.ok) {
        throw new Error(data?.error || 'ไม่สามารถอัปเดตสถานะวัตถุดิบได้');
      }
      if (isMountedRef.current && Array.isArray(data.disabled_ingredients)) {
        setDisabledIngredients(data.disabled_ingredients);
      }
      await Promise.all([fetchMenuItems(), fetchStoreIngredients()]);
    } catch (err) {
      showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถอัปเดตสถานะวัตถุดิบได้');
    } finally {
      if (isMountedRef.current) setTogglingIngredientName(null);
    }
  };

  const openIngredientsModal = () => {
    setEditingIngredients(
      (storeIngredients || DEFAULT_STORE_INGREDIENTS).map((ing, idx) => ({
        tempId: `ing_${idx}_${Date.now()}`,
        name: String(ing.name || ''),
        price_delta: Number(ing.price_delta) || 0,
      }))
    );
    setIngredientsModalVisible(true);
  };

  const handleSaveStoreIngredients = async () => {
    if (savingIngredients) return;
    const cleaned = editingIngredients
      .map((ing) => ({
        name: String(ing.name || '').trim(),
        price_delta: Math.max(0, Number(ing.price_delta) || 0),
      }))
      .filter((ing) => ing.name.length > 0);

    if (cleaned.length === 0) {
      showNotice('กรุณากรอกข้อมูล', 'กรุณาระบุวัตถุดิบอย่างน้อย 1 รายการ (เช่น หมู, ไก่, ทะเล)');
      return;
    }

    try {
      setSavingIngredients(true);
      const { error } = await supabase
        .from('restaurants')
        .update({ store_ingredients: cleaned })
        .eq('id', restaurantId);
      if (error) throw error;
      if (isMountedRef.current) {
        setStoreIngredients(cleaned);
        setIngredientsModalVisible(false);
        showNotice('บันทึกสำเร็จ', 'อัปเดตวัตถุดิบกลางของร้านเรียบร้อยแล้ว สามารถกดดึงไปใช้กับเมนูใดก็ได้ใน 1 คลิก');
      }
    } catch (err) {
      console.error('Save store ingredients error:', err);
      showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถบันทึกวัตถุดิบกลางของร้านได้');
    } finally {
      if (isMountedRef.current) setSavingIngredients(false);
    }
  };

  const fetchAiQuota = async () => {
    try {
      const { data, error } = await supabase.rpc('get_ai_scan_quota', {
        p_restaurant_id: restaurantId,
      });
      if (!error && data && isMountedRef.current) {
        setAiQuota({
          limit: Number(data.limit) || 10,
          used: Number(data.used) || 0,
          remaining: Number(data.remaining ?? 10),
        });
      }
    } catch (err) {
      console.warn('Fetch AI quota error:', err);
    }
  };

  // -------------------------------------------------------------
  // Data Fetching & Operations
  // -------------------------------------------------------------
  const fetchMenuItems = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('menu_items')
        .select('*')
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      if (isMountedRef.current) {
        setMenuItems(data || []);
      }
    } catch (error) {
      console.error('Fetch Menu Error Details:', error);
      showNotice('เกิดข้อผิดพลาด', error.message || 'ไม่สามารถโหลดข้อมูลเมนูอาหารได้');
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  const showNotice = (title, message) => {
    showAppAlert(title, message);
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

  // -------------------------------------------------------------
  // Image Processing & Uploading (WebP Conversion)
  // -------------------------------------------------------------
  const uploadAndConvertImage = async (uri) => {
    try {
      // 1. ย่อขนาดและแปลงไฟล์เป็น Format WEBP (ความกว้างสูงสุด 800px, บีบอัด 80%)
      const manipResult = await ImageManipulator.manipulateAsync(
        uri,
        [{ resize: { width: 800 } }],
        { compress: 0.8, format: ImageManipulator.SaveFormat.WEBP, base64: Platform.OS !== 'web' }
      );

      // 2. แปลงเป็น ArrayBuffer (บนมือถือ) หรือ Blob (บนเว็บ) เพื่อส่งขึ้น Supabase Storage
      let uploadPayload;
      if (Platform.OS !== 'web' && manipResult.base64) {
        uploadPayload = base64ToArrayBuffer(manipResult.base64);
      } else {
        const response = await fetch(manipResult.uri);
        uploadPayload = await response.blob();
      }

      const payloadSize = uploadPayload?.byteLength ?? uploadPayload?.size ?? 0;
      if (payloadSize > MAX_IMAGE_BYTES) {
        throw new Error('ขนาดไฟล์รูปภาพต้องไม่เกิน 10 MB');
      }

      // 3. กำหนดชื่อไฟล์และ Path ปลายทาง
      const fileName = `menu_${Date.now()}_${Math.random().toString(36).substring(7)}.webp`;
      const filePath = `menus/${fileName}`;

      // 4. อัปโหลดเข้า Bucket ชื่อ 'menu-images'
      const { error } = await supabase.storage
        .from('menu-images')
        .upload(filePath, uploadPayload, {
          contentType: 'image/webp',
          upsert: true,
        });

      if (error) throw error;

      // 5. ขอ Public URL มาใช้บันทึกลง Database
      const { data: publicUrlData } = supabase.storage
        .from('menu-images')
        .getPublicUrl(filePath);

      return publicUrlData.publicUrl;
    } catch (err) {
      console.error('Image Upload & Convert Error:', err);
      throw err;
    }
  };

  // -------------------------------------------------------------
  // Form & Image Handling
  // -------------------------------------------------------------
  const cleanOptionGroups = (groups) => {
    if (!Array.isArray(groups)) return [];
    return groups
      .map((g) => {
        const gName = String(g?.name || '').trim();
        const choices = (Array.isArray(g?.choices) ? g.choices : [])
          .map((c) => {
            const cName = String(c?.name || '').trim();
            if (!cName) return null;
            return {
              id: c.id || `ch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: cName,
              price_delta: Number(c.price_delta) || 0,
            };
          })
          .filter(Boolean);
        if (!gName || choices.length === 0) return null;
        return {
          id: g.id || `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: gName,
          type: g.type === 'multiple' ? 'multiple' : 'single',
          required: Boolean(g.required),
          choices,
        };
      })
      .filter(Boolean);
  };

  const openModal = (item = null) => {
    if (item) {
      setEditingItem(item);
      setName(item.name || '');
      setPrice(item.price ? item.price.toString() : '');
      setCategory(item.category || 'อาหารจานหลัก');
      setImageUrl(item.image_url || '');
      setIsAvailable(item.is_available ?? true);
      setOptionGroups(Array.isArray(item.option_groups) ? item.option_groups : []);
    } else {
      setEditingItem(null);
      setName('');
      setPrice('');
      setCategory('อาหารจานหลัก');
      setImageUrl('');
      setIsAvailable(true);
      setOptionGroups([]);
    }
    setModalVisible(true);
  };

  const handlePickImage = async () => {
    try {
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permissionResult.granted) {
        showNotice('คำเตือน', 'กรุณาอนุญาตการเข้าถึงคลังภาพเพื่อเลือกรูปอาหาร');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const selectedAsset = result.assets[0];
        let sizeBytes = selectedAsset.fileSize || selectedAsset.file?.size || 0;
        if (!sizeBytes && Platform.OS === 'web' && selectedAsset.uri) {
          try {
            const resp = await fetch(selectedAsset.uri);
            const blob = await resp.blob();
            sizeBytes = blob.size || 0;
          } catch (e) {}
        }
        if (sizeBytes > MAX_IMAGE_BYTES) {
          showNotice('ไฟล์รูปขนาดใหญ่เกินไป', 'กรุณาเลือกรูปภาพที่มีขนาดไม่เกิน 10 MB');
          return;
        }
        setImageUrl(selectedAsset.uri);
      }
    } catch (err) {
      console.error('Pick Image Error:', err);
    }
  };

  const handleSaveItem = async () => {
    if (isSavingRef.current) return;

    if (!name.trim()) {
      showNotice('คำเตือน', 'กรุณากรอกชื่อเมนูอาหาร');
      return;
    }
    const parsedPrice = parseFloat(price);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0 || parsedPrice > 1000000) {
      showNotice('คำเตือน', 'กรุณาระบุราคาที่ถูกต้อง (ตั้งแต่ 0 ถึง 1,000,000 บาท)');
      return;
    }

    try {
      isSavingRef.current = true;
      setSubmitting(true);
      let finalImageUrl = imageUrl.trim() || null;

      // ตรวจสอบว่าเป็นรูปภาพ Local จากคลังภาพในเครื่องหรือไม่ (ถ้าใช่ ให้อัปโหลดและแปลงเป็น .webp)
      if (
        imageUrl &&
        !imageUrl.startsWith('http://') &&
        !imageUrl.startsWith('https://')
      ) {
        finalImageUrl = await uploadAndConvertImage(imageUrl);
      }

      const payload = {
        restaurant_id: restaurantId,
        name: name.trim(),
        price: parsedPrice,
        category: category,
        image_url: finalImageUrl,
        is_available: isAvailable,
        option_groups: cleanOptionGroups(optionGroups),
      };

      if (editingItem) {
        const { error } = await supabase
          .from('menu_items')
          .update(payload)
          .eq('id', editingItem.id);

        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('menu_items')
          .insert([payload]);

        if (error) throw error;
      }

      if (isMountedRef.current) {
        setModalVisible(false);
        fetchMenuItems();
      }
    } catch (error) {
      console.error('Save Menu Error:', error);
      showNotice('เกิดข้อผิดพลาด', error.message || 'ไม่สามารถบันทึกข้อมูลเมนูได้');
    } finally {
      isSavingRef.current = false;
      if (isMountedRef.current) {
        setSubmitting(false);
      }
    }
  };

  const handleDeleteItem = (item) => {
    if (isDeletingRef.current) return;

    const confirmAction = async () => {
      if (isDeletingRef.current) return;
      try {
        isDeletingRef.current = true;
        setLoading(true);
        const { error } = await supabase
          .from('menu_items')
          .delete()
          .eq('id', item.id);

        if (error) throw error;
        if (isMountedRef.current) {
          fetchMenuItems();
        }
      } catch (error) {
        console.error('Delete Menu Error:', error);
        showNotice('เกิดข้อผิดพลาด', error.message || 'ไม่สามารถลบรายการเมนูนี้ได้');
      } finally {
        isDeletingRef.current = false;
        if (isMountedRef.current) {
          setLoading(false);
        }
      }
    };

    showAppConfirm(
      'ยืนยันการลบ',
      `คุณต้องการลบเมนู "${item.name}" ใช่หรือไม่?`,
      confirmAction,
      { tone: 'danger', confirmLabel: 'ลบ' }
    );
  };

  const handleToggleStatus = async (item) => {
    if (togglingIdsRef.current.has(item.id)) return;
    togglingIdsRef.current.add(item.id);

    const newStatus = !(item.is_available ?? true);
    setMenuItems((prev) =>
      prev.map((m) => (m.id === item.id ? { ...m, is_available: newStatus } : m))
    );

    try {
      const { error } = await supabase
        .from('menu_items')
        .update({ is_available: newStatus })
        .eq('id', item.id);

      if (error) throw error;
    } catch (error) {
      console.error('Toggle Status Error:', error);
      if (isMountedRef.current) {
        fetchMenuItems();
      }
    } finally {
      togglingIdsRef.current.delete(item.id);
    }
  };

  const filteredMenuItems = menuItems.filter((item) => {
    const matchCategory = selectedCategory === 'ทั้งหมด' || item.category === selectedCategory;
    const matchSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchCategory && matchSearch;
  });

  // -------------------------------------------------------------
  // AI Menu Scanner Logic (1-3 photos, 10 scans/store/month)
  // -------------------------------------------------------------
  const openAiScannerModal = () => {
    if ((aiQuota?.remaining ?? 0) <= 0) {
      showNotice(
        'โควตาสแกน AI เดือนนี้หมดแล้ว',
        `ร้านค้าของคุณใช้สิทธิ์สแกนใบเมนูด้วย AI ครบ ${aiQuota.limit || 10} ครั้งในเดือนนี้แล้ว (รีเซ็ตใหม่ต้นเดือนหน้า)`
      );
      return;
    }
    setAiSelectedImages([]);
    setAiPickerModalVisible(true);
  };

  const handlePickAiImages = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showNotice('คำเตือน', 'กรุณาอนุญาตการเข้าถึงคลังภาพเพื่อเลือกรูปใบเมนู');
        return;
      }

      const slotsLeft = 3 - aiSelectedImages.length;
      if (slotsLeft <= 0) {
        showNotice('ครบจำนวนแล้ว', 'เลือกได้สูงสุด 3 รูปต่อการสแกน 1 ครั้ง');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsMultipleSelection: true,
        selectionLimit: slotsLeft,
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const picked = [];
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
            showNotice('รูปภาพมีขนาดใหญ่เกินไป', 'กรุณาเลือกรูปภาพขนาดไม่เกิน 10 MB');
            continue;
          }
          picked.push({ uri: asset.uri });
        }
        if (picked.length > 0) {
          setAiSelectedImages((prev) => [...prev, ...picked].slice(0, 3));
        }
      }
    } catch (err) {
      console.error('Pick AI menu images error:', err);
      showNotice('เกิดข้อผิดพลาด', 'ไม่สามารถเลือกรูปภาพได้');
    }
  };

  const handleTakeAiPhoto = async () => {
    try {
      if (aiSelectedImages.length >= 3) {
        showNotice('ครบจำนวนแล้ว', 'เลือกได้สูงสุด 3 รูปต่อการสแกน 1 ครั้ง');
        return;
      }
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        showNotice('คำเตือน', 'กรุณาอนุญาตการใช้งานกล้องเพื่อถ่ายภาพใบเมนู');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.85,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        setAiSelectedImages((prev) => [...prev, { uri: result.assets[0].uri }].slice(0, 3));
      }
    } catch (err) {
      console.error('Take AI photo error:', err);
      showNotice('เกิดข้อผิดพลาด', 'ไม่สามารถเปิดกล้องถ่ายภาพได้');
    }
  };

  const uriToCompressedBase64 = async (uri) => {
    const manipResult = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: 1200 } }],
      { compress: 0.82, format: ImageManipulator.SaveFormat.JPEG, base64: true }
    );
    if (manipResult.base64) {
      return manipResult.base64;
    }
    const resp = await fetch(manipResult.uri);
    const blob = await resp.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = String(reader.result || '');
        resolve(res.replace(/^data:[^;]+;base64,/, ''));
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  };

  const handleStartAiScan = async () => {
    if (aiScanning || aiSelectedImages.length === 0) return;
    try {
      setAiScanning(true);
      const preparedImages = [];
      for (const img of aiSelectedImages) {
        const b64 = await uriToCompressedBase64(img.uri);
        preparedImages.push({ base64: b64, mimeType: 'image/jpeg' });
      }

      const { data, error } = await supabase.functions.invoke('scan-menu-ai', {
        body: { restaurantId, images: preparedImages },
      });

      if (error) {
        let detailedMsg = error.message || 'ไม่สามารถเชื่อมต่อระบบ AI สแกนเมนูได้';
        try {
          if (error.context && typeof error.context.json === 'function') {
            const errBody = await error.context.json();
            if (errBody?.error || errBody?.message || errBody?.msg) {
              detailedMsg = errBody.error || errBody.message || errBody.msg;
            }
          }
        } catch (e) {}
        throw new Error(detailedMsg);
      }

      if (!data || !data.ok) {
        if (data?.quota && isMountedRef.current) {
          setAiQuota(data.quota);
        }
        throw new Error(data?.error || 'AI ไม่สามารถอ่านใบเมนูได้');
      }

      if (data.quota && isMountedRef.current) {
        setAiQuota(data.quota);
      }

      const existingNames = new Set(
        menuItems.map((m) => String(m.name || '').trim().toLowerCase())
      );

      const reviewed = (data.items || []).map((it, idx) => {
        const cat = it.category || 'อาหารจานหลัก';
        return {
          ...it,
          category: cat,
          option_groups: applyDefaultCategoryOptionGroups(cat, it.option_groups || []),
          tempId: it.tempId || `scan_${Date.now()}_${idx}`,
          priceText: String(it.price ?? 0),
          isDuplicate: existingNames.has(String(it.name || '').trim().toLowerCase()),
          selected: true,
        };
      });

      if (isMountedRef.current) {
        setAiPickerModalVisible(false);
        setAiScannedItems(reviewed);
        setExpandedReviewItemId(null);
        setAiReviewCategory('ทั้งหมด');
        setCategoryPickerItemId(null);
        setAiReviewModalVisible(true);
      }
    } catch (err) {
      console.error('AI Scan Error:', err);
      showNotice('สแกนใบเมนูไม่สำเร็จ', err.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      if (isMountedRef.current) {
        setAiScanning(false);
      }
    }
  };

  const handleUpdateScannedItem = (tempId, patch) => {
    setAiScannedItems((prev) =>
      prev.map((it) => (it.tempId === tempId ? { ...it, ...patch } : it))
    );
  };

  const handleSaveScannedMenus = () => {
    if (aiSavingBulk) return;
    const selected = aiScannedItems.filter((it) => it.selected && String(it.name || '').trim());
    if (selected.length === 0) {
      showNotice('ยังไม่ได้เลือกรายการ', 'กรุณาเลือกอย่างน้อย 1 เมนูเพื่อบันทึกลงระบบ');
      return;
    }

    const invalidPriceItem = selected.find((it) => {
      const p = Number(it.priceText);
      return Number.isNaN(p) || p < 0;
    });
    if (invalidPriceItem) {
      showNotice(
        'ราคาไม่ถูกต้อง',
        `กรุณาตรวจสอบราคาของ "${invalidPriceItem.name}" ให้เป็นตัวเลขที่ถูกต้อง`
      );
      return;
    }

    // สอบถามผู้ใช้ก่อนบันทึกว่าจะให้ AI สร้างรูปเมนูทั้งหมดหรือไม่
    setAiImageConfirmVisible(true);
  };

  const executeSaveScannedMenus = async (generateAiImages = false) => {
    if (aiSavingBulk) return;
    const selected = aiScannedItems.filter((it) => it.selected && String(it.name || '').trim());
    if (selected.length === 0) return;

    try {
      setAiSavingBulk(true);
      const imageUrls = new Array(selected.length).fill('');
      let generatedCount = 0;

      if (generateAiImages) {
        setAiImageProgress({
          active: true,
          current: 0,
          total: selected.length,
          currentName: selected[0]?.name || '',
        });

        let nextIdx = 0;
        let finished = 0;
        const worker = async () => {
          while (nextIdx < selected.length) {
            const idx = nextIdx++;
            const it = selected[idx];
            const cleanName = String(it.name || '').trim();
            if (isMountedRef.current) {
              setAiImageProgress((prev) => ({
                ...prev,
                currentName: cleanName,
              }));
            }
            try {
              const { data, error } = await supabase.functions.invoke('generate-menu-image', {
                body: {
                  restaurantId,
                  menuName: cleanName,
                  category: it.category || 'อาหารจานหลัก',
                },
              });
              if (!error && data?.ok && data?.imageUrl) {
                imageUrls[idx] = data.imageUrl;
                generatedCount++;
              }
            } catch (imgErr) {
              console.warn(`AI image generation skipped for "${cleanName}":`, imgErr);
            } finally {
              finished++;
              if (isMountedRef.current) {
                setAiImageProgress((prev) => ({
                  ...prev,
                  current: finished,
                }));
              }
              if (nextIdx < selected.length) {
                await new Promise((r) => setTimeout(r, 350));
              }
            }
          }
        };

        // ยิงทีละ 1 รายการพร้อมเว้นช่วงสั้นๆ เพื่อป้องกัน rate-limit และให้ภาพแม่นยำครบทุกเมนู
        await worker();
      }

      const rows = selected.map((it, idx) => ({
        restaurant_id: restaurantId,
        name: String(it.name).trim(),
        price: Number(it.priceText) || 0,
        category: it.category || 'อาหารจานหลัก',
        image_url: imageUrls[idx] || '',
        is_available: true,
        option_groups: cleanOptionGroups(it.option_groups || []),
      }));

      const { error } = await supabase.from('menu_items').insert(rows);
      if (error) throw error;

      // ซิงค์กลุ่มตัวเลือกเสริมที่ได้จาก AI เข้า "การจัดการตัวเลือกเสริมของร้าน" อัตโนมัติ (ไม่สร้างซ้ำ)
      const mergedStoreGroups = Array.isArray(storeOptionGroups)
        ? storeOptionGroups.map((g) => ({
            ...g,
            choices: Array.isArray(g.choices) ? [...g.choices] : [],
          }))
        : [];
      let storeGroupsChanged = false;

      for (const row of rows) {
        const itemGroups = Array.isArray(row.option_groups) ? row.option_groups : [];
        for (const grp of itemGroups) {
          const gName = String(grp?.name || '').trim();
          if (!gName || !Array.isArray(grp.choices) || grp.choices.length === 0) continue;

          const existingIdx = mergedStoreGroups.findIndex(
            (sg) => String(sg?.name || '').trim().toLowerCase() === gName.toLowerCase()
          );

          if (existingIdx === -1) {
            mergedStoreGroups.push({
              id: grp.id || `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: gName,
              type: grp.type === 'multiple' ? 'multiple' : 'single',
              required: Boolean(grp.required),
              choices: grp.choices.map((c) => ({
                id: c.id || `ch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name: String(c.name || '').trim(),
                price_delta: Number(c.price_delta) || 0,
              })),
            });
            storeGroupsChanged = true;
          } else {
            const target = mergedStoreGroups[existingIdx];
            const existingChoiceNames = new Set(
              (target.choices || []).map((c) => String(c?.name || '').trim().toLowerCase())
            );
            for (const c of grp.choices) {
              const cName = String(c?.name || '').trim();
              if (cName && !existingChoiceNames.has(cName.toLowerCase())) {
                target.choices.push({
                  id: c.id || `ch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  name: cName,
                  price_delta: Number(c.price_delta) || 0,
                });
                existingChoiceNames.add(cName.toLowerCase());
                storeGroupsChanged = true;
              }
            }
          }
        }
      }

      if (storeGroupsChanged) {
        const { error: syncGrpErr } = await supabase
          .from('restaurants')
          .update({ store_option_groups: mergedStoreGroups })
          .eq('id', restaurantId);
        if (!syncGrpErr && isMountedRef.current) {
          setStoreOptionGroups(mergedStoreGroups);
        }
      }

      if (isMountedRef.current) {
        setAiImageConfirmVisible(false);
        setAiImageProgress({ active: false, current: 0, total: 0, currentName: '' });
        setAiReviewModalVisible(false);
        setAiScannedItems([]);
        await fetchMenuItems();
        const detailMsg = generateAiImages
          ? `บันทึกเมนูอาหารใหม่ทั้งหมด ${rows.length} รายการเรียบร้อยแล้ว (สร้างรูปด้วย AI สำเร็จ ${generatedCount}/${rows.length} เมนู)`
          : `บันทึกเมนูอาหารใหม่ทั้งหมด ${rows.length} รายการเข้าระบบแล้ว`;
        showNotice('เพิ่มเมนูสำเร็จ', detailMsg);
      }
    } catch (err) {
      console.error('Bulk save scanned menus error:', err);
      showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถบันทึกเมนูที่สแกนได้');
    } finally {
      if (isMountedRef.current) {
        setAiSavingBulk(false);
        setAiImageProgress({ active: false, current: 0, total: 0, currentName: '' });
      }
    }
  };

  // -------------------------------------------------------------
  // Multi-Select & Bulk Actions (Concept B)
  // -------------------------------------------------------------
  const toggleMultiSelectMode = () => {
    setMultiSelectMode((prev) => {
      if (prev) setSelectedMenuIds(new Set());
      return !prev;
    });
  };

  const toggleSelectMenuId = (id) => {
    setSelectedMenuIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allFilteredSelected =
    filteredMenuItems.length > 0 && filteredMenuItems.every((m) => selectedMenuIds.has(m.id));

  const toggleSelectAllFiltered = () => {
    if (filteredMenuItems.length === 0) return;
    setSelectedMenuIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filteredMenuItems.forEach((m) => next.delete(m.id));
      } else {
        filteredMenuItems.forEach((m) => next.add(m.id));
      }
      return next;
    });
  };

  const handleBulkSetAvailability = async (nextAvailable) => {
    const ids = Array.from(selectedMenuIds);
    if (ids.length === 0 || bulkBusy) return;
    try {
      setBulkBusy(true);
      const { error } = await supabase
        .from('menu_items')
        .update({ is_available: nextAvailable })
        .in('id', ids)
        .eq('restaurant_id', restaurantId);
      if (error) throw error;

      if (isMountedRef.current) {
        setMenuItems((prev) =>
          prev.map((m) => (selectedMenuIds.has(m.id) ? { ...m, is_available: nextAvailable } : m))
        );
        showNotice(
          'อัปเดตสำเร็จ',
          `เปลี่ยนสถานะเป็น "${nextAvailable ? 'พร้อมขาย' : 'สินค้าหมด'}" จำนวน ${ids.length} เมนูแล้ว`
        );
      }
    } catch (err) {
      console.error('Bulk availability error:', err);
      showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถอัปเดตสถานะได้');
    } finally {
      if (isMountedRef.current) setBulkBusy(false);
    }
  };

  const handleBulkGenerateAiImages = async () => {
    const targetItems = menuItems.filter((m) => selectedMenuIds.has(m.id));
    if (targetItems.length === 0 || bulkBusy) return;

    try {
      setBulkBusy(true);
      setAiSavingBulk(true);
      setAiImageConfirmVisible(true);
      setAiImageProgress({
        active: true,
        current: 0,
        total: targetItems.length,
        currentName: targetItems[0]?.name || '',
      });

      let nextIdx = 0;
      let finished = 0;
      let generatedCount = 0;

      const worker = async () => {
        while (nextIdx < targetItems.length) {
          const idx = nextIdx++;
          const it = targetItems[idx];
          const cleanName = String(it.name || '').trim();
          if (isMountedRef.current) {
            setAiImageProgress((prev) => ({ ...prev, currentName: cleanName }));
          }
          try {
            const { data, error } = await supabase.functions.invoke('generate-menu-image', {
              body: {
                restaurantId,
                menuName: cleanName,
                category: it.category || 'อาหารจานหลัก',
              },
            });
            if (!error && data?.ok && data?.imageUrl) {
              await supabase
                .from('menu_items')
                .update({ image_url: data.imageUrl })
                .eq('id', it.id)
                .eq('restaurant_id', restaurantId);
              generatedCount++;
            }
          } catch (imgErr) {
            console.warn(`Bulk AI image error for "${cleanName}":`, imgErr);
          } finally {
            finished++;
            if (isMountedRef.current) {
              setAiImageProgress((prev) => ({ ...prev, current: finished }));
            }
            if (nextIdx < targetItems.length) {
              await new Promise((r) => setTimeout(r, 350));
            }
          }
        }
      };

      // ยิงทีละ 1 รายการพร้อมเว้นช่วงสั้นๆ เพื่อป้องกัน rate-limit และให้ภาพตรงเมนูครบทุกจาน
      await worker();

      if (isMountedRef.current) {
        setAiImageConfirmVisible(false);
        setAiImageProgress({ active: false, current: 0, total: 0, currentName: '' });
        await fetchMenuItems();
        showNotice(
          'สร้างรูปด้วย AI เสร็จสิ้น',
          `สร้างและบันทึกรูปภาพสำเร็จ ${generatedCount}/${targetItems.length} เมนู`
        );
      }
    } catch (err) {
      console.error('Bulk generate AI images error:', err);
      showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถสร้างรูปด้วย AI ได้');
    } finally {
      if (isMountedRef.current) {
        setBulkBusy(false);
        setAiSavingBulk(false);
        setAiImageConfirmVisible(false);
        setAiImageProgress({ active: false, current: 0, total: 0, currentName: '' });
      }
    }
  };

  const handleBulkDeleteSelected = () => {
    const ids = Array.from(selectedMenuIds);
    if (ids.length === 0 || bulkBusy) return;

    showAppConfirm(
      'ลบเมนูอาหารที่เลือก',
      `ต้องการลบเมนูที่เลือกทั้งหมด ${ids.length} รายการออกจากร้านอย่างถาวรใช่หรือไม่?`,
      async () => {
        try {
          setBulkBusy(true);
          const { error } = await supabase
            .from('menu_items')
            .delete()
            .in('id', ids)
            .eq('restaurant_id', restaurantId);
          if (error) throw error;

          if (isMountedRef.current) {
            setSelectedMenuIds(new Set());
            setMultiSelectMode(false);
            await fetchMenuItems();
            showNotice('ลบเมนูสำเร็จ', `ลบเมนูอาหารที่เลือกจำนวน ${ids.length} รายการเรียบร้อยแล้ว`);
          }
        } catch (err) {
          console.error('Bulk delete error:', err);
          showNotice('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถลบเมนูที่เลือกได้');
        } finally {
          if (isMountedRef.current) setBulkBusy(false);
        }
      },
      { tone: 'danger', confirmLabel: `ลบ ${ids.length} เมนู` }
    );
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.surface} />

      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={onBack} activeOpacity={0.7}>
          <Icon name="chevron-back" size={18} color={colors.primary} />
          <Text style={styles.backBtnText}>กลับแดชบอร์ด</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>{restaurantName}</Text>
        <View style={{ width: 80 }} />
      </View>

      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.sectionHeader}>
          <View style={styles.sectionHeaderTopRow}>
            <View style={styles.sectionTitleRow}>
              <Icon name="restaurant-outline" size={20} color={colors.primary} />
              <Text style={styles.sectionTitle}>จัดการเมนูอาหาร</Text>
            </View>
            <View style={styles.countPill}>
              <Text style={styles.countPillText}>{menuItems.length} เมนู</Text>
            </View>
          </View>
          <View style={styles.headerActionGroup}>
            <TouchableOpacity
              style={[
                styles.ingConfigBtn,
                disabledIngredients.length > 0 && {
                  backgroundColor: colors.dangerSoft,
                  borderColor: colors.dangerBorder,
                },
              ]}
              onPress={() => setIngredient86Visible(true)}
              activeOpacity={0.85}
            >
              <Icon
                name="ban-outline"
                size={16}
                color={disabledIngredients.length > 0 ? colors.danger : colors.warning}
              />
              <Text
                style={[
                  styles.ingConfigBtnText,
                  disabledIngredients.length > 0
                    ? { color: colors.dangerDark }
                    : { color: colors.warning },
                ]}
              >
                {disabledIngredients.length > 0
                  ? `วัตถุดิบหมด (${disabledIngredients.length})`
                  : 'วัตถุดิบหมด'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.ingConfigBtn}
              onPress={() => setOptionGroupsModalVisible(true)}
              activeOpacity={0.85}
            >
              <Icon name="options-outline" size={16} color={colors.textSecondary} />
              <Text style={styles.ingConfigBtnText}>ตัวเลือกเสริม</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.aiScanBtn}
              onPress={openAiScannerModal}
              activeOpacity={0.85}
            >
              <Icon name="sparkles-outline" size={16} color={colors.primaryDark} />
              <Text style={styles.aiScanBtnText}>
                สแกนเมนู AI ({aiQuota.remaining}/{aiQuota.limit})
              </Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.addBtn} onPress={() => openModal()} activeOpacity={0.85}>
              <Icon name="add" size={16} color={colors.textOnPrimary} />
              <Text style={styles.addBtnText}>เพิ่มเมนู</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* แถบรายการที่ AI สแกนค้างไว้ (เมื่อกด "พักไว้ก่อน") — แตะที่ตัวแถบหรือกดปุ่ม "เปิดตรวจต่อ" ก็เปิดดูได้ */}
        {aiScannedItems.length > 0 && !aiReviewModalVisible && (
          <TouchableOpacity
            style={styles.aiDraftBanner}
            onPress={() => setAiReviewModalVisible(true)}
            activeOpacity={0.85}
          >
            <View style={styles.aiDraftLeft}>
              <View style={styles.aiDraftIcon}>
                <Icon name="sparkles" size={16} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.aiDraftTitle}>
                  มีรายการที่ AI สแกนค้างไว้ {aiScannedItems.length} เมนู
                </Text>
                <Text style={styles.aiDraftSub}>
                  สามารถเทียบกับเมนูในร้านก่อน แล้วแตะแถบนี้เพื่อเปิดตรวจต่อได้ทันที
                </Text>
              </View>
            </View>
            <View style={styles.aiDraftActions}>
              <TouchableOpacity
                style={styles.aiDraftResumeBtn}
                onPress={(e) => {
                  e?.stopPropagation?.();
                  setAiReviewModalVisible(true);
                }}
                activeOpacity={0.85}
              >
                <Icon name="open-outline" size={14} color="#FFFFFF" />
                <Text style={styles.aiDraftResumeText}>เปิดตรวจต่อ</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.aiDraftDiscardBtn}
                onPress={(e) => {
                  e?.stopPropagation?.();
                  showAppConfirm(
                    'ลบรายการที่ AI สแกนค้างไว้',
                    `ต้องการลบทิ้งรายการที่ AI สแกนค้างไว้ทั้งหมด ${aiScannedItems.length} เมนูใช่หรือไม่?`,
                    () => {
                      setAiScannedItems([]);
                      setExpandedReviewItemId(null);
                    },
                    { tone: 'danger', confirmLabel: 'ลบทิ้ง' }
                  );
                }}
                activeOpacity={0.8}
              >
                <Icon name="trash-outline" size={14} color={colors.danger} />
                <Text style={styles.aiDraftDiscardText}>ลบทิ้ง</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        )}

        <View style={styles.searchBox}>
          <Icon name="search-outline" size={18} color={colors.textFaint} style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="ค้นหาชื่อเมนูอาหาร..."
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

        <View style={[styles.filterToolbarRow, isCompactMobile && styles.filterToolbarRowMobile]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={isCompactMobile ? { width: '100%' } : { flex: 1 }}
            contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', paddingRight: 4 }}
          >
            {CATEGORIES.map((cat) => (
              <TouchableOpacity
                key={cat}
                style={[
                  styles.categoryChip,
                  selectedCategory === cat && styles.categoryChipActive,
                ]}
                onPress={() => setSelectedCategory(cat)}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.categoryChipText,
                    selectedCategory === cat && styles.categoryChipTextActive,
                  ]}
                >
                  {cat}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {menuItems.length > 0 && (
            <TouchableOpacity
              style={[
                styles.multiSelectToggleBtn,
                multiSelectMode && styles.multiSelectToggleBtnActive,
                isCompactMobile && styles.multiSelectToggleBtnMobile,
              ]}
              onPress={toggleMultiSelectMode}
              activeOpacity={0.8}
            >
              <Icon
                name={multiSelectMode ? 'checkmark-circle' : 'checkbox-outline'}
                size={15}
                color={multiSelectMode ? colors.primaryDark : colors.textSecondary}
              />
              <Text
                style={[
                  styles.multiSelectToggleText,
                  multiSelectMode && styles.multiSelectToggleTextActive,
                ]}
              >
                {multiSelectMode ? 'โหมดเลือกหลายรายการ' : 'เลือกหลายรายการ'}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* แถบจัดการหลายรายการ (Concept B Soft-Mint Bulk Bar) */}
        {multiSelectMode && (
          <View style={styles.bulkBar}>
            <View style={styles.bulkBarLeft}>
              <TouchableOpacity
                style={styles.bulkSelectAllBtn}
                onPress={toggleSelectAllFiltered}
                activeOpacity={0.8}
              >
                <Icon
                  name={allFilteredSelected ? 'checkbox' : 'square-outline'}
                  size={18}
                  color={allFilteredSelected ? colors.primary : colors.textSecondary}
                />
                <Text style={styles.bulkSelectAllText}>
                  เลือกทั้งหมด ({filteredMenuItems.length})
                </Text>
              </TouchableOpacity>

              <View style={styles.bulkCountBadge}>
                <Text style={styles.bulkCountBadgeText}>
                  เลือกไว้ {selectedMenuIds.size} เมนู
                </Text>
              </View>
            </View>

            <View style={styles.bulkBarActions}>
              <TouchableOpacity
                style={[
                  styles.bulkActionChip,
                  (selectedMenuIds.size === 0 || bulkBusy) && { opacity: 0.45 },
                ]}
                onPress={() => handleBulkSetAvailability(true)}
                disabled={selectedMenuIds.size === 0 || bulkBusy}
                activeOpacity={0.8}
              >
                <Icon name="checkmark-circle-outline" size={14} color={colors.primaryDark} />
                <Text style={styles.bulkActionChipText}>เปิดขาย</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.bulkActionChip,
                  (selectedMenuIds.size === 0 || bulkBusy) && { opacity: 0.45 },
                ]}
                onPress={() => handleBulkSetAvailability(false)}
                disabled={selectedMenuIds.size === 0 || bulkBusy}
                activeOpacity={0.8}
              >
                <Icon name="pause-circle-outline" size={14} color={colors.textSecondary} />
                <Text style={styles.bulkActionChipText}>ปิดขาย</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.bulkActionAiBtn,
                  (selectedMenuIds.size === 0 || bulkBusy) && { opacity: 0.45 },
                ]}
                onPress={handleBulkGenerateAiImages}
                disabled={selectedMenuIds.size === 0 || bulkBusy}
                activeOpacity={0.8}
              >
                <Icon name="sparkles-outline" size={14} color={colors.primaryDark} />
                <Text style={styles.bulkActionAiText}>สร้างรูป AI</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.bulkDeleteBtn,
                  (selectedMenuIds.size === 0 || bulkBusy) && { opacity: 0.45 },
                ]}
                onPress={handleBulkDeleteSelected}
                disabled={selectedMenuIds.size === 0 || bulkBusy}
                activeOpacity={0.85}
              >
                <Icon name="trash-outline" size={14} color="#FFFFFF" />
                <Text style={styles.bulkDeleteBtnText}>
                  ลบที่เลือก ({selectedMenuIds.size})
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {loading ? (
          <ActivityIndicator color={colors.primary} size="large" style={{ marginVertical: 40 }} />
        ) : filteredMenuItems.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconWrap}>
              <Icon name="restaurant-outline" size={28} color={colors.textFaint} />
            </View>
            <Text style={styles.emptyText}>ไม่พบรายการเมนูอาหาร</Text>
            <TouchableOpacity style={styles.addBtnModal} onPress={() => openModal()}>
              <Icon name="add" size={16} color={colors.textOnPrimary} />
              <Text style={styles.addBtnModalText}>เพิ่มเมนูอาหารแรก</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.gridContainer}>
            {filteredMenuItems.map((item) => {
              const isSelected = selectedMenuIds.has(item.id);
              const hasImage = Boolean(item.image_url && String(item.image_url).trim());

              return (
                <TouchableOpacity
                  key={item.id}
                  style={[
                    styles.menuCard,
                    { width: cardWidth },
                    multiSelectMode && isSelected && styles.menuCardSelected,
                  ]}
                  activeOpacity={multiSelectMode ? 0.8 : 0.92}
                  onPress={() => {
                    if (multiSelectMode) {
                      toggleSelectMenuId(item.id);
                    } else {
                      openModal(item);
                    }
                  }}
                >
                  {/* รูปภาพเมนู หรือ Placeholder สะอาดตา (+ เพิ่มรูป) */}
                  <View style={styles.menuImgWrap}>
                    {hasImage ? (
                      <Image
                        source={{ uri: item.image_url }}
                        style={styles.menuImage}
                        resizeMode="cover"
                      />
                    ) : (
                      <View style={styles.menuPlaceholder}>
                        <Icon name="restaurant-outline" size={24} color={colors.textFaint} />
                        <View style={styles.addPhotoPill}>
                          <Icon name="add" size={11} color={colors.primaryDark} />
                          <Text style={styles.addPhotoPillText}>เพิ่มรูป</Text>
                        </View>
                      </View>
                    )}

                    {/* มุมซ้ายบน: Checkbox ในโหมดเลือกหลายรายการ */}
                    {multiSelectMode && (
                      <View
                        style={[
                          styles.cardCheckBadge,
                          isSelected && styles.cardCheckBadgeActive,
                        ]}
                      >
                        <Icon
                          name={isSelected ? 'checkmark' : 'add'}
                          size={14}
                          color={isSelected ? '#FFFFFF' : 'transparent'}
                        />
                      </View>
                    )}
                  </View>

                  <View style={styles.menuContent}>
                    <View style={styles.categoryBadge}>
                      <Text style={styles.categoryBadgeText} numberOfLines={1}>
                        {item.category || 'ทั่วไป'}
                      </Text>
                    </View>

                    <Text style={styles.menuName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.menuPrice}>฿{Number(item.price).toLocaleString()}</Text>

                    <View style={styles.statusRow}>
                      <View style={styles.statusIndicatorRow}>
                        <View
                          style={[
                            styles.statusDot,
                            {
                              backgroundColor: (item.is_available ?? true)
                                ? colors.primary
                                : colors.danger,
                            },
                          ]}
                        />
                        <Text
                          style={[
                            styles.statusLabel,
                            {
                              color: (item.is_available ?? true)
                                ? colors.primary
                                : colors.danger,
                            },
                          ]}
                        >
                          {(item.is_available ?? true) ? 'พร้อมขาย' : 'สินค้าหมด'}
                        </Text>
                      </View>
                      <Switch
                        value={item.is_available ?? true}
                        onValueChange={() => handleToggleStatus(item)}
                        disabled={multiSelectMode}
                        trackColor={{ false: colors.border, true: colors.primaryBorder }}
                        thumbColor={(item.is_available ?? true) ? colors.primary : colors.textFaint}
                      />
                    </View>

                    {!multiSelectMode && (
                      <View style={styles.cardActions}>
                        <TouchableOpacity
                          style={styles.actionBtnEdit}
                          onPress={(e) => {
                            e?.stopPropagation?.();
                            openModal(item);
                          }}
                        >
                          <Icon name="create-outline" size={14} color={colors.info} />
                          <Text style={styles.actionBtnEditText}>แก้ไข</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.actionBtnDelete}
                          onPress={(e) => {
                            e?.stopPropagation?.();
                            handleDeleteItem(item);
                          }}
                        >
                          <Icon name="trash-outline" size={14} color={colors.danger} />
                          <Text style={styles.actionBtnDeleteText}>ลบ</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </ScrollView>

      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !submitting && setModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.editModalSheet}>
            {/* 1. Sticky Header */}
            <View style={styles.editModalHeader}>
              <View style={styles.modalTitleRow}>
                <Icon
                  name={editingItem ? 'create-outline' : 'add-circle-outline'}
                  size={20}
                  color={colors.primary}
                />
                <Text style={styles.modalTitle}>
                  {editingItem ? 'แก้ไขเมนูอาหาร' : 'เพิ่มเมนูอาหารใหม่'}
                </Text>
              </View>
            </View>

            {/* 2. Scrollable Form Body (พร้อมแถบ Scrollbar ชัดเจน) */}
            <ScrollView
              style={styles.editModalBody}
              contentContainerStyle={styles.editModalBodyContent}
              showsVerticalScrollIndicator={true}
              persistentScrollbar={true}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.inputLabel}>รูปภาพเมนู (แตะที่รูปเพื่อดูภาพเต็ม)</Text>
              <View style={styles.imagePickerContainer}>
                {imageUrl ? (
                  <TouchableOpacity
                    style={styles.previewImageWrap}
                    onPress={() => setFullImageUri(imageUrl)}
                    activeOpacity={0.85}
                  >
                    <Image source={{ uri: imageUrl }} style={styles.previewImage} />
                    <View style={styles.previewZoomBadge}>
                      <Icon name="expand-outline" size={12} color="#FFFFFF" />
                    </View>
                  </TouchableOpacity>
                ) : (
                  <View style={styles.placeholderImage}>
                    <Icon name="image-outline" size={26} color={colors.textFaint} />
                    <Text style={{ fontSize: 10, color: colors.textFaint, marginTop: 2 }}>ไม่มีรูปภาพ</Text>
                  </View>
                )}
                <View style={styles.imageBtnGroup}>
                  <TouchableOpacity style={styles.pickImageBtn} onPress={handlePickImage}>
                    <Icon name="folder-open-outline" size={16} color={colors.textSecondary} />
                    <Text style={styles.pickImageBtnText}>เลือกรูปภาพ</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <Text style={styles.inputLabel}>URL รูปภาพ (กรณีใช้ลิงก์ภาพภายนอก)</Text>
              <TextInput
                style={styles.input}
                placeholder="https://example.com/image.jpg"
                placeholderTextColor={colors.textFaint}
                value={imageUrl}
                onChangeText={setImageUrl}
              />

              <Text style={styles.inputLabel}>ชื่อเมนูอาหาร *</Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น ข้าวผัดกระเพราไข่ดาว"
                placeholderTextColor={colors.textFaint}
                value={name}
                onChangeText={setName}
              />

              <Text style={styles.inputLabel}>ราคา (บาท) *</Text>
              <TextInput
                style={styles.input}
                placeholder="0.00"
                placeholderTextColor={colors.textFaint}
                keyboardType="numeric"
                value={price}
                onChangeText={setPrice}
              />

              <Text style={styles.inputLabel}>หมวดหมู่</Text>
              <View style={styles.categoryPickerRow}>
                {CATEGORIES.filter((c) => c !== 'ทั้งหมด').map((cat) => (
                  <TouchableOpacity
                    key={cat}
                    style={[
                      styles.categoryOption,
                      category === cat && styles.categoryOptionActive,
                    ]}
                    onPress={() => setCategory(cat)}
                  >
                    <Text
                      style={[
                        styles.categoryOptionText,
                        category === cat && styles.categoryOptionTextActive,
                      ]}
                    >
                      {cat}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={styles.switchRow}>
                <Text style={styles.inputLabel}>สถานะพร้อมขาย</Text>
                <Switch
                  value={isAvailable}
                  onValueChange={setIsAvailable}
                  trackColor={{ false: colors.border, true: colors.primaryBorder }}
                  thumbColor={isAvailable ? colors.primary : colors.textFaint}
                />
              </View>

              {/* เลือกตัวเลือกเสริมที่ใช้กับเมนูนี้ (ติ๊กเปิด/ปิดได้ทันที) */}
              <View style={styles.menuOptSelectSection}>
                <View style={styles.menuOptSelectHeader}>
                  <Text style={styles.inputLabel}>ตัวเลือกเสริมที่ใช้กับเมนูนี้</Text>
                  <TouchableOpacity
                    style={styles.manageGroupsLink}
                    onPress={() => {
                      setModalVisible(false);
                      setOptionGroupsModalVisible(true);
                    }}
                  >
                    <Icon name="settings-outline" size={13} color={colors.primaryDark} />
                    <Text style={styles.manageGroupsLinkText}>จัดการกลุ่ม</Text>
                  </TouchableOpacity>
                </View>

                {storeOptionGroups.map((grp) => {
                  const isAttached = optionGroups.some(
                    (og) =>
                      og.id === grp.id ||
                      String(og.name || '').trim() === String(grp.name || '').trim()
                  );
                  const summaryText = (grp.choices || [])
                    .map((c) => {
                      const d = Number(c.price_delta) || 0;
                      return d > 0 ? `${c.name} +฿${d}` : c.name;
                    })
                    .join(', ');

                  return (
                    <TouchableOpacity
                      key={grp.id}
                      style={[
                        styles.menuOptCheckCard,
                        isAttached && styles.menuOptCheckCardActive,
                      ]}
                      activeOpacity={0.8}
                      onPress={() => {
                        if (isAttached) {
                          setOptionGroups((prev) =>
                            prev.filter(
                              (og) =>
                                og.id !== grp.id &&
                                String(og.name || '').trim() !== String(grp.name || '').trim()
                            )
                          );
                        } else {
                          setOptionGroups((prev) => [...prev, grp]);
                        }
                      }}
                    >
                      <Icon
                        name={isAttached ? 'checkbox' : 'square-outline'}
                        size={22}
                        color={isAttached ? colors.primary : colors.textMuted}
                      />
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.menuOptCheckTitle,
                            isAttached && styles.menuOptCheckTitleActive,
                          ]}
                        >
                          {grp.name}
                        </Text>
                        <Text style={styles.menuOptCheckSub} numberOfLines={2}>
                          {summaryText}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>

            {/* 3. Sticky Footer (ปุ่มยกเลิก / บันทึกข้อมูล ตรึงติดขอบล่างตลอดเวลา) */}
            <View style={styles.editModalFooter}>
              <TouchableOpacity
                style={styles.editModalCancelBtn}
                onPress={() => setModalVisible(false)}
                disabled={submitting}
                activeOpacity={0.8}
              >
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.saveBtn, { flex: 1, alignItems: 'center' }]}
                onPress={handleSaveItem}
                disabled={submitting}
                activeOpacity={0.85}
              >
                {submitting ? (
                  <ActivityIndicator color={colors.textOnPrimary} size="small" />
                ) : (
                  <Text style={styles.saveBtnText}>บันทึกข้อมูล</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* โมดอลดูรูปภาพเมนูขนาดเต็มจอ */}
      <Modal
        visible={Boolean(fullImageUri)}
        transparent
        animationType="fade"
        onRequestClose={() => setFullImageUri(null)}
      >
        <TouchableOpacity
          style={styles.fullImgOverlay}
          activeOpacity={1}
          onPress={() => setFullImageUri(null)}
        >
          <TouchableOpacity
            style={styles.fullImgCloseBtn}
            onPress={() => setFullImageUri(null)}
            activeOpacity={0.85}
          >
            <Icon name="close" size={20} color="#FFFFFF" />
            <Text style={styles.fullImgCloseText}>ปิด</Text>
          </TouchableOpacity>

          {fullImageUri ? (
            <Image
              source={{ uri: fullImageUri }}
              style={styles.fullImgView}
              resizeMode="contain"
            />
          ) : null}

          <Text style={styles.fullImgHint}>แตะพื้นที่ว่างเพื่อปิด</Text>
        </TouchableOpacity>
      </Modal>

      {/* โมดอลเลือกรูปใบเมนู 1-3 รูปสำหรับ AI Scan */}
      <Modal
        visible={aiPickerModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !aiScanning && setAiPickerModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>สแกนใบเมนูด้วย AI</Text>
            <Text style={styles.aiSubDesc}>
              เลือกรูปใบเมนูได้ 1–3 รูปต่อครั้ง (โควตาคงเหลือ {aiQuota.remaining}/{aiQuota.limit} ครั้งในเดือนนี้)
            </Text>

            <View style={styles.aiPickBtnRow}>
              <TouchableOpacity
                style={[
                  styles.aiSourceBtn,
                  Platform.OS === 'web' && { outlineStyle: 'none' },
                  (aiScanning || aiSelectedImages.length >= 3) && { opacity: 0.55 },
                ]}
                onPress={handlePickAiImages}
                disabled={aiScanning || aiSelectedImages.length >= 3}
                activeOpacity={0.8}
              >
                <Icon name="cloud-upload-outline" size={18} color={colors.primaryDark} />
                <Text style={styles.aiSourceBtnText}>
                  อัปโหลดรูปใบเมนู ({aiSelectedImages.length}/3 รูป)
                </Text>
              </TouchableOpacity>
            </View>

            {aiSelectedImages.length === 0 ? (
              <View style={styles.aiEmptyDropBox}>
                <Icon name="document-text-outline" size={32} color={colors.textFaint} />
                <Text style={styles.aiEmptyDropText}>ยังไม่ได้เลือกรูปใบเมนู</Text>
              </View>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 10 }}>
                {aiSelectedImages.map((img, idx) => (
                  <View key={`${img.uri}_${idx}`} style={styles.aiThumbWrap}>
                    <Image source={{ uri: img.uri }} style={styles.aiThumbImg} />
                    {!aiScanning && (
                      <TouchableOpacity
                        style={styles.aiThumbRemoveBtn}
                        onPress={() =>
                          setAiSelectedImages((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <Icon name="close" size={13} color="#FFFFFF" />
                      </TouchableOpacity>
                    )}
                  </View>
                ))}
              </ScrollView>
            )}

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setAiPickerModalVisible(false)}
                disabled={aiScanning}
              >
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.saveBtn,
                  (aiSelectedImages.length === 0 || aiScanning) && { opacity: 0.6 },
                ]}
                onPress={handleStartAiScan}
                disabled={aiSelectedImages.length === 0 || aiScanning}
              >
                {aiScanning ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <ActivityIndicator color={colors.textOnPrimary} size="small" />
                    <Text style={styles.saveBtnText}>AI กำลังอ่านเมนู...</Text>
                  </View>
                ) : (
                  <Text style={styles.saveBtnText}>
                    เริ่มสแกน ({aiSelectedImages.length} รูป)
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* โมดอลตรวจสอบและแก้ไขเมนูที่ AI สแกนได้ก่อนบันทึก */}
      <Modal
        visible={aiReviewModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !aiSavingBulk && setAiReviewModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.reviewModalCard}>
            {/* ส่วนหัว */}
            <View style={styles.reviewHeaderRow}>
              <View style={styles.reviewHeaderLeft}>
                <View style={styles.reviewHeaderIcon}>
                  <Icon name="sparkles" size={18} color="#FFFFFF" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.reviewHeaderTitle}>ตรวจสอบรายการที่ AI สแกนได้</Text>
                  <Text style={styles.reviewHeaderSub}>
                    พบทั้งหมด {aiScannedItems.length} เมนู • เลือกไว้{' '}
                    {aiScannedItems.filter((i) => i.selected).length} เมนู
                  </Text>
                </View>
              </View>
            </View>

            {/* ข้อแนะนำ: ข้อมูลจาก AI อาจไม่ครบ 100% */}
            <View style={styles.aiAccuracyBanner}>
              <Icon name="alert-circle-outline" size={16} color={colors.warning} />
              <Text style={styles.aiAccuracyText}>
                ข้อมูลจาก AI อาจไม่ครบ 100% กรุณาตรวจสอบชื่อเมนู ราคา และตัวเลือกเสริมเทียบกับใบเมนูจริงก่อนบันทึก
              </Text>
            </View>

            {/* แถบกรองหมวดหมู่ด้านบน */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.reviewCatTabsScroll}
              contentContainerStyle={styles.reviewCatTabsContent}
            >
              {CATEGORIES.map((cat) => {
                const count =
                  cat === 'ทั้งหมด'
                    ? aiScannedItems.length
                    : aiScannedItems.filter((i) => i.category === cat).length;
                if (cat !== 'ทั้งหมด' && count === 0) return null;
                const active = aiReviewCategory === cat;
                return (
                  <TouchableOpacity
                    key={cat}
                    style={[styles.reviewCatTab, active && styles.reviewCatTabActive]}
                    onPress={() => setAiReviewCategory(cat)}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[styles.reviewCatTabText, active && styles.reviewCatTabTextActive]}
                    >
                      {cat} ({count})
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* แถบติ๊กเลือกทั้งหมด (แยกชัดเจนจากปุ่มปิด/พัก) */}
            <View style={styles.reviewSelectAllRow}>
              <TouchableOpacity
                style={styles.reviewSelectAllCheckBtn}
                onPress={() => {
                  const allSelected = aiScannedItems.every((i) => i.selected);
                  setAiScannedItems((prev) =>
                    prev.map((i) => ({ ...i, selected: !allSelected }))
                  );
                }}
                activeOpacity={0.8}
              >
                <Icon
                  name={
                    aiScannedItems.length > 0 && aiScannedItems.every((i) => i.selected)
                      ? 'checkbox'
                      : 'square-outline'
                  }
                  size={18}
                  color={
                    aiScannedItems.length > 0 && aiScannedItems.every((i) => i.selected)
                      ? colors.primary
                      : colors.textMuted
                  }
                />
                <Text style={styles.reviewSelectAllCheckText}>
                  เลือกทั้งหมด ({aiScannedItems.filter((i) => i.selected).length}/
                  {aiScannedItems.length} เมนู)
                </Text>
              </TouchableOpacity>
            </View>

            {/* รายการการ์ดเมนู (แสดงตัวเลือกเสริมทั้งหมดทันที) */}
            <ScrollView
              showsVerticalScrollIndicator={false}
              style={styles.reviewListScroll}
              contentContainerStyle={{ paddingBottom: 8 }}
            >
              {aiScannedItems
                .filter((it) => aiReviewCategory === 'ทั้งหมด' || it.category === aiReviewCategory)
                .map((it) => {
                  const isExpanded = expandedReviewItemId === it.tempId;
                  const isPickingCat = categoryPickerItemId === it.tempId;
                  const optGroups = Array.isArray(it.option_groups) ? it.option_groups : [];
                  const zeroPrice = Number(it.priceText) <= 0;

                  return (
                    <View
                      key={it.tempId}
                      style={[
                        styles.reviewCard,
                        it.selected && styles.reviewCardSelected,
                        !it.selected && { opacity: 0.55 },
                      ]}
                    >
                      {/* แถวบน: Checkbox + ชื่อเมนู + ราคา ฿ + ป้ายหมวดหมู่ */}
                      <View style={styles.reviewTopBar}>
                        <TouchableOpacity
                          style={styles.reviewCheckBtn}
                          onPress={() =>
                            handleUpdateScannedItem(it.tempId, { selected: !it.selected })
                          }
                        >
                          <Icon
                            name={it.selected ? 'checkbox' : 'square-outline'}
                            size={22}
                            color={it.selected ? colors.primary : colors.textMuted}
                          />
                        </TouchableOpacity>

                        <TextInput
                          style={styles.reviewNameInput}
                          value={it.name}
                          onChangeText={(txt) =>
                            handleUpdateScannedItem(it.tempId, { name: txt })
                          }
                          placeholder="ชื่อเมนู"
                          placeholderTextColor={colors.textFaint}
                        />

                        <View style={styles.reviewPriceWrap}>
                          <Text style={styles.reviewPricePrefix}>฿</Text>
                          <TextInput
                            style={styles.reviewPriceInput}
                            value={it.priceText}
                            onChangeText={(txt) =>
                              handleUpdateScannedItem(it.tempId, {
                                priceText: txt.replace(/[^0-9.]/g, ''),
                              })
                            }
                            keyboardType="numeric"
                            placeholder="0"
                            placeholderTextColor={colors.textFaint}
                          />
                        </View>

                        <TouchableOpacity
                          style={styles.reviewCatBadge}
                          onPress={() =>
                            setCategoryPickerItemId(isPickingCat ? null : it.tempId)
                          }
                          activeOpacity={0.8}
                        >
                          <Text style={styles.reviewCatPrefix}>ประเภทเมนู:</Text>
                          <Text style={styles.reviewCatBadgeText} numberOfLines={1}>
                            {it.category || 'อาหารจานหลัก'}
                          </Text>
                          <Icon name="chevron-down" size={13} color={colors.textSecondary} />
                        </TouchableOpacity>
                      </View>

                      {/* แถบเปลี่ยนหมวดหมู่ (แสดงเมื่อแตะป้ายหมวดหมู่) */}
                      {isPickingCat && (
                        <View style={styles.inlineCatPickerRow}>
                          {CATEGORIES.filter((c) => c !== 'ทั้งหมด').map((cat) => (
                            <TouchableOpacity
                              key={cat}
                              style={[
                                styles.reviewCatPill,
                                it.category === cat && styles.reviewCatPillActive,
                              ]}
                              onPress={() => {
                                handleUpdateScannedItem(it.tempId, { category: cat });
                                setCategoryPickerItemId(null);
                              }}
                            >
                              <Text
                                style={[
                                  styles.reviewCatText,
                                  it.category === cat && styles.reviewCatTextActive,
                                ]}
                              >
                                {cat}
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      )}

                      {/* ป้ายเตือนเมนูซ้ำ / ไม่มีราคา */}
                      {(it.isDuplicate || zeroPrice) && (
                        <View style={styles.reviewWarnRow}>
                          {it.isDuplicate && (
                            <Text style={styles.warnBadgeOrange}>อาจซ้ำกับเมนูเดิมในร้าน</Text>
                          )}
                          {zeroPrice && (
                            <Text style={styles.warnBadgeYellow}>ไม่มีราคา / โปรดตรวจสอบ</Text>
                          )}
                        </View>
                      )}

                      {/* กล่องตัวเลือกเสริม — แตะที่การ์ดกลุ่มไหนก็เปลี่ยนเป็นช่องแก้ไขตรงที่เดิมทันที (Inline Editing) */}
                      <View style={styles.reviewOptPreviewBox}>
                        <View style={styles.reviewOptMobileTopBar}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                            <Text style={styles.reviewOptMobileTitle}>
                              ตัวเลือกเสริม ({optGroups.length})
                            </Text>
                            {optGroups.length > 0 && (
                              <Text style={styles.reviewTapEditHint}>• แตะการ์ดเพื่อแก้</Text>
                            )}
                          </View>

                          <TouchableOpacity
                            style={[
                              styles.reviewAddGroupHeaderBtn,
                              addingGroupForItemId === it.tempId &&
                                styles.reviewAddGroupHeaderBtnActive,
                            ]}
                            onPress={() =>
                              setAddingGroupForItemId((prev) =>
                                prev === it.tempId ? null : it.tempId
                              )
                            }
                            activeOpacity={0.8}
                          >
                            <Icon
                              name={addingGroupForItemId === it.tempId ? 'close' : 'add'}
                              size={14}
                              color={
                                addingGroupForItemId === it.tempId
                                  ? '#FFFFFF'
                                  : colors.primaryDark
                              }
                            />
                            <Text
                              style={[
                                styles.reviewAddGroupHeaderText,
                                addingGroupForItemId === it.tempId && { color: '#FFFFFF' },
                              ]}
                            >
                              {addingGroupForItemId === it.tempId ? 'ปิดแถบเพิ่ม' : 'เพิ่มกลุ่ม'}
                            </Text>
                          </TouchableOpacity>
                        </View>

                        {/* แถบเพิ่มกลุ่มตัวเลือก (1-คลิกยอดนิยม หรือ สร้างกลุ่มเอง) */}
                        {addingGroupForItemId === it.tempId && (
                          <View style={styles.inlineAddGroupPanel}>
                            <Text style={styles.inlineAddGroupLabel}>
                              แตะเพื่อเพิ่มกลุ่มยอดนิยม หรือสร้างกลุ่มใหม่:
                            </Text>
                            <View style={styles.inlineAddGroupWrap}>
                              {[
                                { key: 'ingredients', label: 'วัตถุดิบของร้าน', icon: 'restaurant-outline' },
                                ...(it.category === 'เครื่องดื่ม'
                                  ? [{ key: 'drink_size', label: 'ขนาดแก้ว (M / L)', icon: 'cafe-outline' }]
                                  : [{ key: 'portion', label: 'ธรรมดา / พิเศษ', icon: 'resize-outline' }]),
                                { key: 'dining', label: 'ทานที่ร้าน / สั่งกลับบ้าน', icon: 'bag-handle-outline' },
                                ...(it.category !== 'เครื่องดื่ม'
                                  ? [{ key: 'drink_size', label: 'ขนาดแก้ว (M / L)', icon: 'cafe-outline' }]
                                  : []),
                              ].map((p) => {
                                const preset = createPresetGroup(p.key, storeIngredients);
                                const alreadyAdded =
                                  preset &&
                                  optGroups.some(
                                    (g) => String(g.name || '').trim() === preset.name
                                  );
                                return (
                                  <TouchableOpacity
                                    key={p.key}
                                    style={[
                                      styles.inlinePresetChip,
                                      alreadyAdded && styles.inlinePresetChipActive,
                                    ]}
                                    onPress={() => {
                                      if (!preset) return;
                                      const nextGroups = alreadyAdded
                                        ? optGroups.filter(
                                            (g) => String(g.name || '').trim() !== preset.name
                                          )
                                        : [...optGroups, preset];
                                      handleUpdateScannedItem(it.tempId, {
                                        option_groups: nextGroups,
                                      });
                                    }}
                                    activeOpacity={0.8}
                                  >
                                    <Icon
                                      name={alreadyAdded ? 'checkmark-circle' : p.icon}
                                      size={13}
                                      color={alreadyAdded ? '#FFFFFF' : colors.primaryDark}
                                    />
                                    <Text
                                      style={[
                                        styles.inlinePresetChipText,
                                        alreadyAdded && { color: '#FFFFFF' },
                                      ]}
                                    >
                                      {alreadyAdded ? p.label : `+ ${p.label}`}
                                    </Text>
                                    {alreadyAdded && (
                                      <Icon name="close-circle" size={13} color="#FFFFFF" />
                                    )}
                                  </TouchableOpacity>
                                );
                              })}

                              <TouchableOpacity
                                style={styles.inlineCustomGroupBtn}
                                onPress={() => {
                                  const newGrpId = `grp_${Date.now()}_${Math.random()
                                    .toString(36)
                                    .slice(2, 6)}`;
                                  const newGrp = {
                                    id: newGrpId,
                                    name: '',
                                    type: 'single',
                                    required: true,
                                    choices: [
                                      {
                                        id: `ch_${Date.now()}_${Math.random()
                                          .toString(36)
                                          .slice(2, 6)}`,
                                        name: '',
                                        price_delta: 0,
                                      },
                                    ],
                                  };
                                  handleUpdateScannedItem(it.tempId, {
                                    option_groups: [...optGroups, newGrp],
                                  });
                                  setAddingGroupForItemId(null);
                                  setEditingReviewGroupKey(`${it.tempId}::${newGrpId}`);
                                }}
                                activeOpacity={0.8}
                              >
                                <Icon name="add-circle-outline" size={14} color={colors.info} />
                                <Text style={styles.inlineCustomGroupText}>สร้างกลุ่มเอง</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        )}

                        {optGroups.length === 0 ? (
                          <Text style={styles.reviewOptEmptyText}>
                            ยังไม่มีตัวเลือกเสริม — กดปุ่ม "+ เพิ่มกลุ่ม" ด้านขวาบนเพื่อเพิ่มได้เลย
                          </Text>
                        ) : (
                          <View style={{ gap: 8 }}>
                            {optGroups.map((grp, gIdx) => {
                              const gKey = `${it.tempId}::${grp.id || gIdx}`;
                              const isEditingThis = editingReviewGroupKey === gKey;

                              const updateThisGroup = (patch) => {
                                const nextGroups = optGroups.map((g, idx) =>
                                  idx === gIdx ? { ...g, ...patch } : g
                                );
                                handleUpdateScannedItem(it.tempId, {
                                  option_groups: nextGroups,
                                });
                              };

                              if (isEditingThis) {
                                const grpChoices = Array.isArray(grp.choices) ? grp.choices : [];
                                return (
                                  <View key={grp.id || gIdx} style={styles.inlineEditCard}>
                                    {/* แถวบน: ชื่อกลุ่มตัวเลือก + ปุ่มเสร็จสิ้น */}
                                    <View style={styles.inlineEditTopRow}>
                                      <Text style={styles.inlineEditSectionLabel}>
                                        ชื่อกลุ่มตัวเลือก
                                      </Text>
                                      <TouchableOpacity
                                        style={styles.inlineDoneBtn}
                                        onPress={() => setEditingReviewGroupKey(null)}
                                        activeOpacity={0.85}
                                      >
                                        <Icon name="checkmark" size={14} color="#FFFFFF" />
                                        <Text style={styles.inlineDoneBtnText}>เสร็จสิ้น</Text>
                                      </TouchableOpacity>
                                    </View>

                                    <TextInput
                                      style={styles.inlineGroupNameInput}
                                      value={grp.name}
                                      onChangeText={(txt) => updateThisGroup({ name: txt })}
                                      placeholder="เช่น ขนาด, วัตถุดิบ, ระดับความหวาน"
                                      placeholderTextColor={colors.textFaint}
                                    />

                                    {/* วิธีให้ลูกค้าเลือก */}
                                    <Text style={styles.inlineSubLabel}>วิธีให้ลูกค้าเลือก</Text>
                                    <View style={styles.inlinePillsWrap}>
                                      <TouchableOpacity
                                        style={[
                                          styles.inlineRulePill,
                                          grp.type !== 'multiple' && styles.inlineRulePillActive,
                                        ]}
                                        onPress={() => updateThisGroup({ type: 'single' })}
                                      >
                                        <Text
                                          style={[
                                            styles.inlineRulePillText,
                                            grp.type !== 'multiple' &&
                                              styles.inlineRulePillTextActive,
                                          ]}
                                        >
                                          เลือกได้ 1 อย่าง
                                        </Text>
                                      </TouchableOpacity>

                                      <TouchableOpacity
                                        style={[
                                          styles.inlineRulePill,
                                          grp.type === 'multiple' && styles.inlineRulePillActive,
                                        ]}
                                        onPress={() => updateThisGroup({ type: 'multiple' })}
                                      >
                                        <Text
                                          style={[
                                            styles.inlineRulePillText,
                                            grp.type === 'multiple' &&
                                              styles.inlineRulePillTextActive,
                                          ]}
                                        >
                                          เลือกได้หลายอย่าง
                                        </Text>
                                      </TouchableOpacity>

                                      <TouchableOpacity
                                        style={[
                                          styles.inlineRulePill,
                                          grp.required && styles.inlineRulePillWarn,
                                        ]}
                                        onPress={() =>
                                          updateThisGroup({ required: !grp.required })
                                        }
                                      >
                                        <Text
                                          style={[
                                            styles.inlineRulePillText,
                                            grp.required && styles.inlineRulePillTextWarn,
                                          ]}
                                        >
                                          {grp.required ? 'บังคับเลือก' : 'ไม่บังคับ'}
                                        </Text>
                                      </TouchableOpacity>
                                    </View>

                                    {/* ตัวเลือกย่อย & ราคาบวกเพิ่ม */}
                                    <View style={styles.inlineChoicesDivider}>
                                      <View style={styles.inlineChoicesHeader}>
                                        <Text style={styles.inlineSubLabel}>
                                          ตัวเลือกย่อย ({grpChoices.length})
                                        </Text>
                                        <Text style={styles.inlinePriceColLabel}>ราคาบวกเพิ่ม</Text>
                                      </View>

                                      {grpChoices.map((ch, cIdx) => (
                                        <View key={ch.id || cIdx} style={styles.inlineChoiceRow}>
                                          <Text style={styles.inlineChoiceIdx}>{cIdx + 1}.</Text>
                                          <TextInput
                                            style={styles.inlineChoiceNameInput}
                                            value={ch.name}
                                            onChangeText={(txt) =>
                                              updateThisGroup({
                                                choices: grpChoices.map((c, ci) =>
                                                  ci === cIdx ? { ...c, name: txt } : c
                                                ),
                                              })
                                            }
                                            placeholder="ชื่อตัวเลือก เช่น ธรรมดา, พิเศษ"
                                            placeholderTextColor={colors.textFaint}
                                          />
                                          <View style={styles.inlineDeltaBox}>
                                            <Text style={styles.inlineDeltaPrefix}>+฿</Text>
                                            <TextInput
                                              style={styles.inlineDeltaInput}
                                              value={String(ch.price_delta ?? 0)}
                                              onChangeText={(txt) => {
                                                const clean = txt.replace(/[^0-9.]/g, '');
                                                updateThisGroup({
                                                  choices: grpChoices.map((c, ci) =>
                                                    ci === cIdx
                                                      ? {
                                                          ...c,
                                                          price_delta:
                                                            clean === ''
                                                              ? 0
                                                              : Math.max(0, Number(clean) || 0),
                                                        }
                                                      : c
                                                  ),
                                                });
                                              }}
                                              keyboardType="numeric"
                                              placeholder="0"
                                            />
                                          </View>
                                          <TouchableOpacity
                                            style={styles.inlineRemoveChoiceBtn}
                                            onPress={() =>
                                              updateThisGroup({
                                                choices: grpChoices.filter((_, ci) => ci !== cIdx),
                                              })
                                            }
                                          >
                                            <Icon
                                              name="close-circle-outline"
                                              size={18}
                                              color={colors.danger}
                                            />
                                          </TouchableOpacity>
                                        </View>
                                      ))}

                                      <TouchableOpacity
                                        style={styles.inlineAddChoiceBtn}
                                        onPress={() =>
                                          updateThisGroup({
                                            choices: [
                                              ...grpChoices,
                                              {
                                                id: `ch_${Date.now()}_${Math.random()
                                                  .toString(36)
                                                  .slice(2, 6)}`,
                                                name: '',
                                                price_delta: 0,
                                              },
                                            ],
                                          })
                                        }
                                        activeOpacity={0.8}
                                      >
                                        <Icon name="add" size={14} color={colors.primaryDark} />
                                        <Text style={styles.inlineAddChoiceText}>
                                          เพิ่มตัวเลือกย่อย
                                        </Text>
                                      </TouchableOpacity>
                                    </View>
                                  </View>
                                );
                              }

                              return (
                                <TouchableOpacity
                                  key={grp.id || gIdx}
                                  style={styles.reviewOptMobileGroupBlock}
                                  onPress={() => setEditingReviewGroupKey(gKey)}
                                  activeOpacity={0.8}
                                >
                                  <View style={styles.reviewOptMobileGroupHeader}>
                                    <Text style={styles.reviewOptGroupName}>
                                      {grp.name || '(ยังไม่ตั้งชื่อกลุ่ม)'}
                                    </Text>
                                    <TouchableOpacity
                                      style={styles.reviewRemoveGroupBtn}
                                      onPress={(e) => {
                                        e?.stopPropagation?.();
                                        const nextGroups = optGroups.filter(
                                          (_, idx) => idx !== gIdx
                                        );
                                        handleUpdateScannedItem(it.tempId, {
                                          option_groups: nextGroups,
                                        });
                                      }}
                                      activeOpacity={0.75}
                                    >
                                      <Icon
                                        name="close-circle-outline"
                                        size={12}
                                        color={colors.danger}
                                      />
                                      <Text style={styles.reviewRemoveGroupText}>เอาออก</Text>
                                    </TouchableOpacity>
                                  </View>

                                  <View style={styles.reviewOptChipWrap}>
                                    {(grp.choices || []).map((ch, cIdx) => {
                                      const delta = Number(ch.price_delta) || 0;
                                      return (
                                        <View
                                          key={ch.id || cIdx}
                                          style={styles.reviewOptChoiceChip}
                                        >
                                          <Text style={styles.reviewOptChoiceText}>
                                            {ch.name}
                                            {delta > 0 ? (
                                              <Text style={styles.reviewOptChoiceDelta}>
                                                {' '}
                                                +฿{delta}
                                              </Text>
                                            ) : null}
                                          </Text>
                                        </View>
                                      );
                                    })}
                                  </View>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        )}
                      </View>
                    </View>
                  );
                })}
            </ScrollView>

            {/* แถบปุ่มด้านล่าง: ปุ่มเดียว "พักไว้ก่อน" + "บันทึก X เมนูเข้าระบบ" */}
            <View style={styles.reviewFooter}>
              <View style={[styles.reviewFooterBtns, { width: '100%' }]}>
                <TouchableOpacity
                  style={styles.reviewPauseBtn}
                  onPress={() => setAiReviewModalVisible(false)}
                  disabled={aiSavingBulk}
                  activeOpacity={0.8}
                >
                  <Icon name="pause-circle-outline" size={17} color={colors.textSecondary} />
                  <Text style={styles.reviewPauseBtnText}>พักไว้ก่อน</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.saveBtn, { flex: 1, alignItems: 'center' }]}
                  onPress={handleSaveScannedMenus}
                  disabled={aiSavingBulk}
                >
                  {aiSavingBulk ? (
                    <ActivityIndicator color={colors.textOnPrimary} size="small" />
                  ) : (
                    <Text style={styles.saveBtnText}>
                      บันทึก {aiScannedItems.filter((i) => i.selected).length} เมนูเข้าระบบ
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </View>
      </Modal>

      {/* โมดอลสอบถามก่อนบันทึกเมนูว่าจะให้ AI สร้างรูปเมนูทั้งหมดหรือไม่ */}
      <Modal
        visible={aiImageConfirmVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !aiSavingBulk && setAiImageConfirmVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.aiConfirmCard}>
            <View style={styles.aiConfirmIconCircle}>
              <Icon
                name={aiImageProgress.active ? 'color-wand-outline' : 'sparkles'}
                size={26}
                color={colors.primary}
              />
            </View>

            {aiImageProgress.active ? (
              <>
                <Text style={styles.aiConfirmTitle}>กำลังสร้างรูปเมนูด้วย AI...</Text>
                <Text style={styles.aiConfirmDesc}>
                  สร้างรูปแล้ว {aiImageProgress.current} / {aiImageProgress.total} เมนู
                  {aiImageProgress.currentName ? `\nกำลังทำ: "${aiImageProgress.currentName}"` : ''}
                </Text>

                <View style={styles.aiProgressTrack}>
                  <View
                    style={[
                      styles.aiProgressFill,
                      {
                        width: `${
                          aiImageProgress.total > 0
                            ? Math.min(
                                100,
                                Math.round((aiImageProgress.current / aiImageProgress.total) * 100)
                              )
                            : 0
                        }%`,
                      },
                    ]}
                  />
                </View>

                <View style={styles.aiProgressSpinnerRow}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={styles.aiProgressHint}>
                    กรุณารอสักครู่ ระบบกำลังสร้างและบันทึกรูปอาหารให้อัตโนมัติ
                  </Text>
                </View>
              </>
            ) : (
              <>
                <Text style={styles.aiConfirmTitle}>สร้างรูปเมนูด้วย AI ทั้งหมดหรือไม่?</Text>
                <Text style={styles.aiConfirmDesc}>
                  คุณกำลังจะบันทึก{' '}
                  <Text style={{ fontWeight: '800', color: colors.textPrimary }}>
                    {aiScannedItems.filter((i) => i.selected && String(i.name || '').trim()).length}{' '}
                    เมนู
                  </Text>{' '}
                  เข้าระบบ ต้องการให้ AI สร้างรูปอาหาร/เครื่องดื่มอัตโนมัติให้ครบทุกเมนูเลยหรือไม่?
                </Text>

                <View style={styles.aiConfirmBtnStack}>
                  <TouchableOpacity
                    style={[styles.aiConfirmPrimaryBtn, aiSavingBulk && { opacity: 0.7 }]}
                    onPress={() => executeSaveScannedMenus(true)}
                    disabled={aiSavingBulk}
                    activeOpacity={0.85}
                  >
                    <Icon name="sparkles" size={16} color="#FFFFFF" />
                    <Text style={styles.aiConfirmPrimaryText}>
                      สร้างรูปด้วย AI ทั้งหมด (
                      {
                        aiScannedItems.filter((i) => i.selected && String(i.name || '').trim())
                          .length
                      }{' '}
                      เมนู)
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.aiConfirmSecondaryBtn, aiSavingBulk && { opacity: 0.7 }]}
                    onPress={() => executeSaveScannedMenus(false)}
                    disabled={aiSavingBulk}
                    activeOpacity={0.8}
                  >
                    <Icon name="checkmark-outline" size={16} color={colors.textPrimary} />
                    <Text style={styles.aiConfirmSecondaryText}>บันทึกเลยโดยไม่สร้างรูป</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.aiConfirmCancelBtn}
                    onPress={() => setAiImageConfirmVisible(false)}
                    disabled={aiSavingBulk}
                    activeOpacity={0.75}
                  >
                    <Text style={styles.aiConfirmCancelText}>ยกเลิก</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* โมดอลตั้งค่าวัตถุดิบกลางของร้าน (ดึงไปใช้ซ้ำใน 1 คลิก) */}
      <Modal
        visible={ingredientsModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !savingIngredients && setIngredientsModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>ตั้งค่าวัตถุดิบกลางของร้าน</Text>
            <Text style={styles.aiSubDesc}>
              กำหนดวัตถุดิบที่ใช้บ่อยในร้าน (เช่น หมู, ไก่, ทะเล, เนื้อ) เพื่อกดดึงไปใส่ในเมนูใดก็ได้ใน 1 คลิก
            </Text>

            <ScrollView style={{ maxHeight: 320 }} showsVerticalScrollIndicator={false}>
              {editingIngredients.map((ing) => (
                <View key={ing.tempId} style={styles.ingRow}>
                  <TextInput
                    style={styles.reviewNameInput}
                    value={ing.name}
                    onChangeText={(txt) =>
                      setEditingIngredients((prev) =>
                        prev.map((x) => (x.tempId === ing.tempId ? { ...x, name: txt } : x))
                      )
                    }
                    placeholder="ชื่อวัตถุดิบ เช่น หมู, ไก่, ทะเล"
                    placeholderTextColor={colors.textFaint}
                  />
                  <View style={styles.reviewPriceWrap}>
                    <Text style={styles.reviewPricePrefix}>+฿</Text>
                    <TextInput
                      style={styles.reviewPriceInput}
                      value={String(ing.price_delta ?? 0)}
                      onChangeText={(txt) => {
                        const clean = txt.replace(/[^0-9.]/g, '');
                        setEditingIngredients((prev) =>
                          prev.map((x) =>
                            x.tempId === ing.tempId
                              ? { ...x, price_delta: clean === '' ? 0 : Math.max(0, Number(clean) || 0) }
                              : x
                          )
                        );
                      }}
                      keyboardType="numeric"
                      placeholder="0"
                    />
                  </View>
                  <TouchableOpacity
                    onPress={() =>
                      setEditingIngredients((prev) => prev.filter((x) => x.tempId !== ing.tempId))
                    }
                    style={{ padding: 6 }}
                  >
                    <Icon name="trash-outline" size={18} color={colors.danger} />
                  </TouchableOpacity>
                </View>
              ))}

              <TouchableOpacity
                style={styles.ingAddBtn}
                onPress={() =>
                  setEditingIngredients((prev) => [
                    ...prev,
                    { tempId: `ing_${Date.now()}_${Math.random()}`, name: '', price_delta: 0 },
                  ])
                }
              >
                <Icon name="add" size={16} color={colors.primaryDark} />
                <Text style={styles.ingAddBtnText}>เพิ่มวัตถุดิบ</Text>
              </TouchableOpacity>
            </ScrollView>

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setIngredientsModalVisible(false)}
                disabled={savingIngredients}
              >
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.saveBtn}
                onPress={handleSaveStoreIngredients}
                disabled={savingIngredients}
              >
                {savingIngredients ? (
                  <ActivityIndicator color={colors.textOnPrimary} size="small" />
                ) : (
                  <Text style={styles.saveBtnText}>บันทึกวัตถุดิบ</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* โมดอลปิดวัตถุดิบ / ตัวเลือกหมดชั่วคราวแบบใช้ร่วมกันหลายเมนู */}
      <Ingredient86Modal
        visible={ingredient86Visible}
        onClose={() => setIngredient86Visible(false)}
        storeOptionGroups={storeOptionGroups}
        allMenus={menuItems}
        disabledIngredients={disabledIngredients}
        togglingName={togglingIngredientName}
        onToggleIngredient={handleToggleSharedIngredient}
      />

      {/* โมดอลจัดการตัวเลือกเสริมส่วนกลางของร้าน (เพิ่ม/ลบ และเลือกใช้กับหมวดหมู่หรือเมนู) */}
      <StoreOptionGroupsModal
        visible={optionGroupsModalVisible}
        restaurantId={restaurantId}
        storeOptionGroups={storeOptionGroups}
        menuItems={menuItems}
        onClose={() => setOptionGroupsModalVisible(false)}
        onSynced={async (nextGroups) => {
          setStoreOptionGroups(nextGroups);
          await fetchMenuItems();
        }}
      />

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
    borderBottomColor: colors.border,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: 10,
    backgroundColor: colors.primarySoft,
    borderRadius: radius.sm,
  },
  backBtnText: { color: colors.primary, fontWeight: '600', fontSize: fontSize.md, marginLeft: 2 },
  headerTitle: { fontSize: fontSize.lg, fontWeight: '700', color: colors.text, maxWidth: '50%' },
  container: { padding: spacing.xl },

  sectionHeader: {
    flexDirection: 'column',
    gap: 10,
    marginBottom: spacing.lg,
  },
  sectionHeaderTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    width: '100%',
  },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center' },
  sectionTitle: { fontSize: fontSize.lg + 2, fontWeight: '700', color: colors.text, marginLeft: 6 },
  countPill: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  countPillText: { fontSize: fontSize.xs, fontWeight: '700', color: colors.textSecondary },
  subTitle: { fontSize: fontSize.sm, color: colors.textMuted, marginTop: 2 },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: radius.sm,
  },
  addBtnText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: fontSize.sm + 1, marginLeft: 4 },

  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    height: 44,
    marginBottom: spacing.md,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: fontSize.md,
    color: colors.text,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },

  filterToolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: spacing.md,
  },
  filterToolbarRowMobile: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 8,
  },
  categoryBar: { flexDirection: 'row', marginBottom: spacing.lg },
  categoryChip: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 8,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  categoryChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  categoryChipText: { fontSize: fontSize.sm + 1, color: colors.textSecondary, fontWeight: '600' },
  categoryChipTextActive: { color: colors.textOnPrimary },

  multiSelectToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  multiSelectToggleBtnActive: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primary,
  },
  multiSelectToggleBtnMobile: {
    width: '100%',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: radius.md,
  },
  multiSelectToggleText: {
    fontSize: fontSize.sm,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  multiSelectToggleTextActive: {
    color: colors.primaryDark,
  },

  bulkBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: spacing.lg,
  },
  bulkBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  bulkSelectAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  bulkSelectAllText: {
    fontSize: fontSize.sm + 1,
    fontWeight: '700',
    color: colors.text,
  },
  bulkCountBadge: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  bulkCountBadgeText: {
    fontSize: fontSize.xs + 1,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  bulkBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
    maxWidth: '100%',
  },
  bulkActionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.sm,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  bulkActionChipText: {
    fontSize: fontSize.xs + 1,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  bulkActionAiBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.sm,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  bulkActionAiText: {
    fontSize: fontSize.xs + 1,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  bulkDeleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.danger,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.sm,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  bulkDeleteBtnText: {
    fontSize: fontSize.xs + 1,
    fontWeight: '800',
    color: '#FFFFFF',
  },

  gridContainer: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  menuCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    overflow: 'hidden',
    ...shadow.card,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  menuCardSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  menuImgWrap: {
    position: 'relative',
    width: '100%',
    height: 112,
    backgroundColor: colors.surfaceSubtle,
  },
  menuImage: { width: '100%', height: '100%', backgroundColor: colors.surfaceMuted },
  menuPlaceholder: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceSubtle,
    gap: 6,
  },
  addPhotoPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  addPhotoPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  cardCheckBadge: {
    position: 'absolute',
    top: 8,
    left: 8,
    width: 24,
    height: 24,
    borderRadius: 7,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardCheckBadgeActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  menuContent: { padding: 10 },
  categoryBadge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.primarySoft,
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
    marginBottom: 4,
  },
  categoryBadgeText: { fontSize: 10, color: colors.primary, fontWeight: '700' },
  menuName: { fontSize: fontSize.md, fontWeight: '700', color: colors.text, marginBottom: 2 },
  menuPrice: { fontSize: fontSize.md + 1, fontWeight: '700', color: colors.primary, marginBottom: 8 },

  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  statusIndicatorRow: { flexDirection: 'row', alignItems: 'center' },
  statusDot: { width: 7, height: 7, borderRadius: 4, marginRight: 5 },
  statusLabel: { fontSize: fontSize.xs, fontWeight: '700' },

  cardActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 8,
  },
  actionBtnEdit: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
  actionBtnEditText: { color: colors.info, fontSize: fontSize.sm, fontWeight: '600', marginLeft: 4 },
  actionBtnDelete: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
  actionBtnDeleteText: { color: colors.danger, fontSize: fontSize.sm, fontWeight: '600', marginLeft: 4 },

  emptyCard: {
    backgroundColor: colors.surface,
    padding: 30,
    borderRadius: radius.md,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.card,
  },
  emptyIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  emptyText: { fontSize: fontSize.md, color: colors.textMuted, marginBottom: spacing.md },
  addBtnModal: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: radius.sm,
  },
  addBtnModalText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: fontSize.sm + 1, marginLeft: 4 },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(17, 24, 39, 0.5)', justifyContent: 'center', alignItems: 'center', padding: spacing.xl },
  modalContent: { width: '100%', maxWidth: 440, maxHeight: '85%', backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.xl },
  modalTitleRow: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.lg },
  modalTitle: { fontSize: fontSize.lg + 2, fontWeight: '700', color: colors.text, marginLeft: 6 },

  inputLabel: { fontSize: fontSize.sm + 1, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
  input: {
    height: 44,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    fontSize: fontSize.md,
    color: colors.text,
    marginBottom: 14,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },

  imagePickerContainer: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  previewImage: { width: 70, height: 70, borderRadius: radius.sm, backgroundColor: colors.surfaceMuted },
  placeholderImage: {
    width: 70,
    height: 70,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  imageBtnGroup: { flex: 1 },
  pickImageBtn: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  pickImageBtnText: { color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '700', marginLeft: 6 },

  categoryPickerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 },
  categoryOption: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
  categoryOptionActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  categoryOptionText: { fontSize: fontSize.sm, color: colors.textSecondary },
  categoryOptionTextActive: { color: colors.primary, fontWeight: '700' },

  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.lg },
  modalButtons: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 10, gap: 8 },
  cancelBtn: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: radius.sm },
  cancelBtnText: { color: colors.textMuted, fontWeight: '700' },
  saveBtn: { backgroundColor: colors.primary, paddingVertical: 10, paddingHorizontal: 20, borderRadius: radius.sm },
  saveBtnText: { color: colors.textOnPrimary, fontWeight: '700' },

  headerActionGroup: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  aiScanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radius.sm,
  },
  aiScanBtnText: { fontSize: fontSize.sm, fontWeight: '700', color: colors.primaryDark },
  aiSubDesc: { fontSize: fontSize.sm, color: colors.textSecondary, marginBottom: 12 },
  aiPickBtnRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  aiSourceBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.sm,
    paddingVertical: 10,
  },
  aiSourceBtnText: { fontSize: fontSize.sm, fontWeight: '700', color: colors.primaryDark },
  aiEmptyDropBox: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingVertical: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
    backgroundColor: colors.surfaceSubtle,
  },
  aiEmptyDropText: { fontSize: fontSize.sm, color: colors.textMuted, marginTop: 6 },
  aiThumbWrap: { position: 'relative', marginRight: 10 },
  aiThumbImg: { width: 96, height: 120, borderRadius: radius.sm, backgroundColor: colors.surfaceMuted },
  aiThumbRemoveBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(15,23,42,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewModalCard: {
    width: '94%',
    maxWidth: 680,
    maxHeight: '90%',
    backgroundColor: '#FFFFFF',
    borderRadius: radius.xl,
    overflow: 'hidden',
    ...shadow.raised,
  },
  reviewHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    gap: 10,
  },
  reviewHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 10,
  },
  reviewHeaderIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewHeaderTitle: {
    fontSize: 16.5,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  reviewHeaderSub: {
    fontSize: 12.5,
    color: colors.textSecondary,
    marginTop: 2,
  },
  reviewHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  reviewSelectAllBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.primarySoft,
  },
  reviewCloseIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewCatTabsScroll: {
    flexGrow: 0,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    backgroundColor: colors.surfaceSubtle,
  },
  reviewCatTabsContent: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  reviewCatTab: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
  },
  reviewCatTabActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  reviewCatTabText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  reviewCatTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  reviewListScroll: {
    flex: 1,
    paddingHorizontal: 14,
    paddingTop: 12,
    backgroundColor: '#EEF2F6',
  },
  reviewToggleAllText: { fontSize: 12.5, fontWeight: '700', color: colors.primaryDark },
  reviewCard: {
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
    backgroundColor: '#FFFFFF',
    ...shadow.sm,
  },
  reviewCardSelected: {
    borderColor: colors.primary,
  },
  reviewTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  reviewCheckBtn: {
    padding: 2,
  },
  reviewNameInput: {
    flex: 1,
    minWidth: 120,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    backgroundColor: '#FFFFFF',
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  reviewPriceWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 8,
    width: 84,
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
  },
  reviewPricePrefix: { fontSize: 13, fontWeight: '700', color: colors.textMuted, marginRight: 2 },
  reviewPriceInput: {
    flex: 1,
    minWidth: 0,
    width: '100%',
    paddingVertical: 7,
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'right',
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  reviewCatBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  reviewCatPrefix: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textMuted,
  },
  reviewCatBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  inlineCatPickerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  reviewOptPreviewBox: {
    marginTop: 10,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    padding: 10,
  },
  reviewOptEmptyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  reviewOptEmptyText: {
    fontSize: 12,
    color: colors.textMuted,
    fontWeight: '500',
  },
  reviewAddOptPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  reviewAddOptPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  reviewOptPreviewHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  reviewOptGroupLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  reviewOptGroupName: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textPrimary,
    marginRight: 2,
  },
  reviewOptChipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    flex: 1,
  },
  reviewOptChoiceChip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  reviewOptChoiceText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  reviewOptChoiceDelta: {
    color: colors.primaryDark,
    fontWeight: '700',
  },
  reviewRemoveGroupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 999,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  reviewRemoveGroupText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.danger,
  },
  reviewOptMobileTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 6,
  },
  reviewOptMobileTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textSecondary,
  },
  reviewOptMobileGroupBlock: {
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 9,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  reviewOptMobileGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  reviewEditOptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  reviewEditOptBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  reviewEditorDivider: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  reviewFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    backgroundColor: '#FFFFFF',
  },
  reviewFooterHint: {
    flex: 1,
    minWidth: 180,
    fontSize: 11.5,
    color: colors.textMuted,
  },
  reviewFooterBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  reviewWarnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  warnBadgeOrange: {
    fontSize: 11,
    fontWeight: '700',
    color: '#C2410C',
    backgroundColor: '#FFEDD5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  warnBadgeYellow: {
    fontSize: 11,
    fontWeight: '700',
    color: '#A16207',
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  reviewCatPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 6,
    backgroundColor: colors.surfaceSubtle,
  },
  reviewCatPillActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  reviewCatText: { fontSize: 11.5, color: colors.textSecondary },
  reviewCatTextActive: { color: colors.primaryDark, fontWeight: '700' },
  reviewOptToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 8,
    paddingVertical: 4,
  },
  reviewOptToggleText: { fontSize: 12, fontWeight: '700', color: colors.primaryDark },
  ingConfigBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radius.sm,
  },
  ingConfigBtnText: { fontSize: fontSize.sm, fontWeight: '700', color: colors.textSecondary },
  ingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  ingAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.primary,
    borderRadius: 10,
    paddingVertical: 9,
    marginTop: 4,
    marginBottom: 8,
  },
  ingAddBtnText: { fontSize: 13, fontWeight: '700', color: colors.primaryDark },

  /* การ์ดติ๊กเลือกตัวเลือกเสริมในหน้าแก้ไขเมนูอาหาร */
  menuOptSelectSection: {
    marginTop: 4,
    marginBottom: 14,
  },
  menuOptSelectHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  manageGroupsLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: colors.primarySoft,
  },
  manageGroupsLinkText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  menuOptCheckCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 11,
    marginBottom: 8,
  },
  menuOptCheckCardActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  menuOptCheckTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  menuOptCheckTitleActive: {
    color: colors.primaryDeep,
  },
  menuOptCheckSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  aiConfirmCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 22,
    alignItems: 'center',
    ...shadow.md,
  },
  aiConfirmIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  aiConfirmTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.textPrimary,
    textAlign: 'center',
    marginBottom: 6,
  },
  aiConfirmDesc: {
    fontSize: 13.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 18,
  },
  aiConfirmBtnStack: {
    width: '100%',
    gap: 9,
  },
  aiConfirmPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: colors.primary,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  aiConfirmPrimaryText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  aiConfirmSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 12,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  aiConfirmSecondaryText: {
    color: colors.textPrimary,
    fontSize: 13.5,
    fontWeight: '700',
  },
  aiConfirmCancelBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  aiConfirmCancelText: {
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '700',
  },
  aiProgressTrack: {
    width: '100%',
    height: 10,
    borderRadius: 999,
    backgroundColor: colors.surfaceSubtle,
    overflow: 'hidden',
    marginBottom: 12,
  },
  aiProgressFill: {
    height: '100%',
    backgroundColor: colors.primary,
    borderRadius: 999,
  },
  aiProgressSpinnerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  aiProgressHint: {
    fontSize: 12,
    color: colors.textMuted,
    flexShrink: 1,
  },
  aiDraftBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    backgroundColor: colors.primarySoft,
    borderWidth: 1.5,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: spacing.md,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  aiDraftLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 200,
  },
  aiDraftIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiDraftTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: colors.primaryDeep,
  },
  aiDraftSub: {
    fontSize: 11.5,
    color: colors.textSecondary,
    marginTop: 1,
  },
  aiDraftActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  aiDraftResumeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primary,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: radius.sm,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  aiDraftResumeText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  aiDraftDiscardBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: radius.sm,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  aiDraftDiscardText: {
    color: colors.danger,
    fontSize: 12.5,
    fontWeight: '700',
  },
  aiAccuracyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.warningSoft,
    borderBottomWidth: 1,
    borderBottomColor: colors.warningBorder,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  aiAccuracyText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: colors.warning,
    lineHeight: 17,
  },
  reviewSelectAllRow: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
    backgroundColor: colors.bg,
  },
  reviewSelectAllCheckBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    alignSelf: 'flex-start',
    paddingVertical: 4,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  reviewSelectAllCheckText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  reviewPauseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: radius.sm,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  reviewPauseBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  reviewTapEditHint: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textMuted,
  },
  reviewAddGroupHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  reviewAddGroupHeaderBtnActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  reviewAddGroupHeaderText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  inlineAddGroupPanel: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
    gap: 7,
  },
  inlineAddGroupLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  inlineAddGroupWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  inlinePresetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  inlinePresetChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  inlinePresetChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  inlineCustomGroupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.infoSoft,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  inlineCustomGroupText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.info,
  },
  inlineEditCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: colors.primary,
    borderRadius: 11,
    padding: 11,
    gap: 7,
  },
  inlineEditTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  inlineEditSectionLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  inlineDoneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primary,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  inlineDoneBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  inlineGroupNameInput: {
    width: '100%',
    minWidth: 0,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1.5,
    borderColor: colors.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textPrimary,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  inlineSubLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  inlinePillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  inlineRulePill: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#FFFFFF',
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  inlineRulePillActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  inlineRulePillWarn: {
    borderColor: colors.warning,
    backgroundColor: colors.warningSoft,
  },
  inlineRulePillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  inlineRulePillTextActive: {
    color: colors.primaryDark,
    fontWeight: '700',
  },
  inlineRulePillTextWarn: {
    color: colors.warning,
    fontWeight: '700',
  },
  inlineChoicesDivider: {
    marginTop: 2,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: 6,
  },
  inlineChoicesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 26,
  },
  inlinePriceColLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textMuted,
  },
  inlineChoiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inlineChoiceIdx: {
    width: 18,
    fontSize: 12,
    fontWeight: '700',
    color: colors.textMuted,
    textAlign: 'center',
  },
  inlineChoiceNameInput: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
    fontSize: 13,
    color: colors.textPrimary,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  inlineDeltaBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 7,
    width: 78,
    overflow: 'hidden',
  },
  inlineDeltaPrefix: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textMuted,
    marginRight: 2,
  },
  inlineDeltaInput: {
    flex: 1,
    minWidth: 0,
    width: '100%',
    paddingVertical: 6,
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'right',
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  inlineRemoveChoiceBtn: {
    padding: 3,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  inlineAddChoiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
    marginTop: 2,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  inlineAddChoiceText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  editModalSheet: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '90%',
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    overflow: 'hidden',
    ...shadow.md,
  },
  editModalHeader: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  editModalBody: {
    flexShrink: 1,
  },
  editModalBodyContent: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 20,
  },
  editModalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  editModalCancelBtn: {
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  previewImageWrap: {
    position: 'relative',
    borderRadius: radius.sm,
    overflow: 'hidden',
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  previewZoomBadge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: 22,
    height: 22,
    borderRadius: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.68)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullImgOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.9)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  fullImgCloseBtn: {
    position: 'absolute',
    top: Platform.OS === 'android' ? (StatusBar.currentHeight || 28) + 18 : Platform.OS === 'ios' ? 56 : 44,
    right: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    zIndex: 10,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  fullImgCloseText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  fullImgView: {
    width: '100%',
    height: '72%',
    maxWidth: 720,
    borderRadius: 14,
  },
  fullImgHint: {
    marginTop: 14,
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 12.5,
    fontWeight: '600',
  },
});
