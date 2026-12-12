// src/components/StoreOptionGroupsModal.js
import React, { useState, useEffect, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Platform,
  Switch,
  useWindowDimensions,
} from 'react-native';
import Icon from '../theme/Icon';
import { colors, radius, shadow } from '../theme';
import { supabase } from '../lib/supabase';
import { showAppAlert, showAppConfirm } from './AppDialogHost';

export const DEFAULT_STORE_OPTION_GROUPS = [
  {
    id: 'grp_ingredients',
    name: 'วัตถุดิบ',
    type: 'single',
    required: true,
    choices: [
      { id: 'ch_pork', name: 'หมู', price_delta: 0 },
      { id: 'ch_chicken', name: 'ไก่', price_delta: 0 },
      { id: 'ch_seafood', name: 'ทะเล', price_delta: 20 },
    ],
  },
  {
    id: 'grp_portion',
    name: 'ขนาด',
    type: 'single',
    required: true,
    choices: [
      { id: 'ch_reg', name: 'ธรรมดา', price_delta: 0 },
      { id: 'ch_spec', name: 'พิเศษ', price_delta: 10 },
    ],
  },
  {
    id: 'grp_dining',
    name: 'รูปแบบการทาน',
    type: 'single',
    required: true,
    choices: [
      { id: 'ch_dinein', name: 'ทานที่ร้าน', price_delta: 0 },
      { id: 'ch_takeaway', name: 'สั่งกลับบ้าน', price_delta: 0 },
    ],
  },
  {
    id: 'grp_drink_size',
    name: 'ขนาดแก้ว',
    type: 'single',
    required: true,
    choices: [
      { id: 'ch_m', name: 'M', price_delta: 0 },
      { id: 'ch_l', name: 'L', price_delta: 10 },
    ],
  },
];

const QUICK_TEMPLATES = [
  {
    label: 'ระดับความหวาน',
    name: 'ระดับความหวาน',
    type: 'single',
    required: true,
    choices: [
      { name: 'หวานปกติ 100%', price_delta: 0 },
      { name: 'หวานน้อย 50%', price_delta: 0 },
      { name: 'หวานน้อยมาก 25%', price_delta: 0 },
      { name: 'ไม่หวาน 0%', price_delta: 0 },
    ],
  },
  {
    label: 'ท็อปปิ้ง',
    name: 'ท็อปปิ้ง',
    type: 'multiple',
    required: false,
    choices: [
      { name: 'ไข่มุก', price_delta: 10 },
      { name: 'วิปครีม', price_delta: 15 },
      { name: 'เยลลี่', price_delta: 10 },
    ],
  },
  {
    label: 'ระดับความเผ็ด',
    name: 'ระดับความเผ็ด',
    type: 'single',
    required: true,
    choices: [
      { name: 'ไม่เผ็ด', price_delta: 0 },
      { name: 'เผ็ดน้อย', price_delta: 0 },
      { name: 'เผ็ดปกติ', price_delta: 0 },
      { name: 'เผ็ดมาก', price_delta: 0 },
    ],
  },
  {
    label: 'เพิ่มไข่',
    name: 'เพิ่มไข่',
    type: 'multiple',
    required: false,
    choices: [
      { name: 'ไข่ดาว', price_delta: 10 },
      { name: 'ไข่เจียว', price_delta: 15 },
      { name: 'ไข่ต้ม', price_delta: 10 },
    ],
  },
  {
    label: 'ประเภทเส้น',
    name: 'ประเภทเส้น',
    type: 'single',
    required: true,
    choices: [
      { name: 'เส้นเล็ก', price_delta: 0 },
      { name: 'เส้นใหญ่', price_delta: 0 },
      { name: 'เส้นหมี่', price_delta: 0 },
      { name: 'บะหมี่', price_delta: 0 },
    ],
  },
];

const MENU_CATEGORIES = ['อาหารจานหลัก', 'ทานเล่น', 'เครื่องดื่ม', 'ของหวาน', 'อื่น ๆ'];
const NO_OUTLINE = Platform.OS === 'web' ? { outlineStyle: 'none' } : {};

function makeId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

export function menuHasOptionGroup(menuItem, group) {
  const groups = Array.isArray(menuItem?.option_groups) ? menuItem.option_groups : [];
  return groups.some(
    (g) => g.id === group.id || (group.name && String(g.name || '').trim() === String(group.name).trim())
  );
}

export default function StoreOptionGroupsModal({
  visible,
  restaurantId,
  storeOptionGroups = DEFAULT_STORE_OPTION_GROUPS,
  menuItems = [],
  onClose,
  onSynced,
}) {
  const { width } = useWindowDimensions();
  const isTwoColGrid = width >= 540;

  // Main separation: 'groups' (สร้าง/แก้ไขกลุ่ม) vs 'assign' (เลือกใช้กับเมนู)
  const [mainTab, setMainTab] = useState('groups');
  const [groups, setGroups] = useState(storeOptionGroups);
  const [saving, setSaving] = useState(false);

  // Tab 1: Create / Edit Group Sub-modal
  const [editorVisible, setEditorVisible] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState(null);
  const [draftName, setDraftName] = useState('');
  const [draftType, setDraftType] = useState('single');
  const [draftRequired, setDraftRequired] = useState(true);
  const [draftChoices, setDraftChoices] = useState([]);

  // Tab 1: Multi-select Bulk Delete state
  const [selectDeleteMode, setSelectDeleteMode] = useState(false);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState(new Set());

  // Tab 2: Assign to Menus state
  const [assignGroupId, setAssignGroupId] = useState(null);
  const [assignedMenuIds, setAssignedMenuIds] = useState(new Set());
  const [filterCat, setFilterCat] = useState('ทั้งหมด');
  const [menuSearch, setMenuSearch] = useState('');

  useEffect(() => {
    if (visible) {
      const safe = Array.isArray(storeOptionGroups)
        ? storeOptionGroups
        : DEFAULT_STORE_OPTION_GROUPS;
      setGroups(safe);
      setMainTab('groups');
      setSelectDeleteMode(false);
      setSelectedDeleteIds(new Set());
      setAssignGroupId(safe[0]?.id || null);
      setFilterCat('ทั้งหมด');
      setMenuSearch('');
    }
  }, [visible, storeOptionGroups]);

  const activeAssignGroup = useMemo(
    () => groups.find((g) => g.id === assignGroupId) || groups[0] || null,
    [groups, assignGroupId]
  );

  // Sync assignedMenuIds when activeAssignGroup or menuItems changes
  useEffect(() => {
    if (!activeAssignGroup) {
      setAssignedMenuIds(new Set());
      return;
    }
    const initialSet = new Set();
    menuItems.forEach((m) => {
      if (menuHasOptionGroup(m, activeAssignGroup)) {
        initialSet.add(m.id);
      }
    });
    setAssignedMenuIds(initialSet);
  }, [activeAssignGroup, menuItems]);

  const hasUnsavedAssignments = useMemo(() => {
    if (!activeAssignGroup) return false;
    for (const m of menuItems) {
      if (menuHasOptionGroup(m, activeAssignGroup) !== assignedMenuIds.has(m.id)) {
        return true;
      }
    }
    return false;
  }, [activeAssignGroup, menuItems, assignedMenuIds]);

  const availableCategories = useMemo(() => {
    const present = new Set(menuItems.map((m) => m.category || 'อื่น ๆ'));
    const ordered = MENU_CATEGORIES.filter((c) => present.has(c));
    present.forEach((c) => {
      if (!ordered.includes(c)) ordered.push(c);
    });
    return ['ทั้งหมด', ...ordered];
  }, [menuItems]);

  const visibleMenus = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    return menuItems.filter((m) => {
      const matchCat = filterCat === 'ทั้งหมด' || (m.category || 'อื่น ๆ') === filterCat;
      const matchSearch = !q || String(m.name || '').toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [menuItems, filterCat, menuSearch]);

  const allVisibleSelected = useMemo(() => {
    if (visibleMenus.length === 0) return false;
    return visibleMenus.every((m) => assignedMenuIds.has(m.id));
  }, [visibleMenus, assignedMenuIds]);

  // Helper: summarize linked menus for Concept A card footer
  const getLinkedSummary = (grp) => {
    const matched = menuItems.filter((m) => menuHasOptionGroup(m, grp));
    if (matched.length === 0) {
      return { count: 0, text: 'ยังไม่ได้ผูกกับเมนู' };
    }
    const cats = [...new Set(matched.map((m) => m.category || 'ทั่วไป'))];
    const catHint = cats.length === 1 ? ` (หมวด${cats[0]})` : '';
    return { count: matched.length, text: `ใช้กับ ${matched.length} เมนู${catHint}` };
  };

  // --- Tab 1 Actions: Create / Edit / Delete Group ---
  const openGroupEditor = (grp = null, appendEmptyChoice = false) => {
    if (grp) {
      setEditingGroupId(grp.id);
      setDraftName(grp.name || '');
      setDraftType(grp.type === 'multiple' ? 'multiple' : 'single');
      setDraftRequired(Boolean(grp.required));
      const baseChoices = (grp.choices || []).map((c) => ({
        id: c.id || makeId('ch'),
        name: String(c.name || ''),
        price_delta: Number(c.price_delta) || 0,
      }));
      if (appendEmptyChoice || baseChoices.length === 0) {
        baseChoices.push({ id: makeId('ch'), name: '', price_delta: 0 });
      }
      setDraftChoices(baseChoices);
    } else {
      setEditingGroupId(null);
      setDraftName('');
      setDraftType('single');
      setDraftRequired(true);
      setDraftChoices([
        { id: makeId('ch'), name: '', price_delta: 0 },
        { id: makeId('ch'), name: '', price_delta: 0 },
      ]);
    }
    setEditorVisible(true);
  };

  const handleApplyTemplate = (tpl) => {
    setDraftName(tpl.name);
    setDraftType(tpl.type);
    setDraftRequired(tpl.required);
    setDraftChoices(
      tpl.choices.map((c) => ({
        id: makeId('ch'),
        name: c.name,
        price_delta: c.price_delta,
      }))
    );
  };

  const handleSaveGroupEditor = async () => {
    if (saving) return;
    const cleanName = draftName.trim();
    if (!cleanName) {
      showAppAlert('กรุณากรอกข้อมูล', 'กรุณาระบุชื่อกลุ่มตัวเลือกเสริม เช่น วัตถุดิบ, ระดับความหวาน');
      return;
    }

    const cleanChoices = draftChoices
      .map((c) => ({
        id: c.id || makeId('ch'),
        name: String(c.name || '').trim(),
        price_delta: Math.max(0, Number(c.price_delta) || 0),
      }))
      .filter((c) => c.name.length > 0);

    if (cleanChoices.length === 0) {
      showAppAlert('กรุณากรอกตัวเลือกย่อย', 'กรุณาเพิ่มตัวเลือกย่อยอย่างน้อย 1 รายการ');
      return;
    }

    const newGroupObj = {
      id: editingGroupId || makeId('grp'),
      name: cleanName,
      type: draftType === 'multiple' ? 'multiple' : 'single',
      required: Boolean(draftRequired),
      choices: cleanChoices,
    };

    const nextGroups = editingGroupId
      ? groups.map((g) => (g.id === editingGroupId ? newGroupObj : g))
      : [...groups, newGroupObj];

    try {
      setSaving(true);
      const { error: restErr } = await supabase
        .from('restaurants')
        .update({ store_option_groups: nextGroups })
        .eq('id', restaurantId);
      if (restErr) throw restErr;

      // หากเป็นการแก้ไขกลุ่มเดิม ให้อัปเดตทุกเมนูที่ผูกกลุ่มนี้อยู่โดยอัตโนมัติ
      if (editingGroupId) {
        const oldGroup = groups.find((g) => g.id === editingGroupId);
        const affectedMenus = menuItems.filter((m) => oldGroup && menuHasOptionGroup(m, oldGroup));
        for (const m of affectedMenus) {
          const updatedMenuGroups = (m.option_groups || []).map((mg) =>
            mg.id === editingGroupId ||
            (oldGroup?.name && String(mg.name || '').trim() === String(oldGroup.name).trim())
              ? newGroupObj
              : mg
          );
          await supabase
            .from('menu_items')
            .update({ option_groups: updatedMenuGroups })
            .eq('id', m.id);
        }
      }

      setGroups(nextGroups);
      setAssignGroupId(newGroupObj.id);
      setEditorVisible(false);
      if (onSynced) await onSynced(nextGroups);
      showAppAlert(
        'บันทึกสำเร็จ',
        editingGroupId
          ? `อัปเดตกลุ่ม "${newGroupObj.name}" เรียบร้อยแล้ว`
          : `สร้างกลุ่ม "${newGroupObj.name}" เรียบร้อยแล้ว`,
        { type: 'success' }
      );
    } catch (err) {
      console.error('Save central option group error:', err);
      showAppAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถบันทึกกลุ่มตัวเลือกเสริมได้');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteGroup = (grp) => {
    showAppConfirm(
      'ลบกลุ่มตัวเลือกเสริม',
      `ต้องการลบกลุ่ม "${grp.name}" ออกจากร้านและนำออกจากทุกเมนูที่ใช้กลุ่มนี้ใช่หรือไม่?`,
      async () => {
        try {
          setSaving(true);
          const nextGroups = groups.filter((g) => g.id !== grp.id);
          const { error: restErr } = await supabase
            .from('restaurants')
            .update({ store_option_groups: nextGroups })
            .eq('id', restaurantId);
          if (restErr) throw restErr;

          const affectedMenus = menuItems.filter((m) => menuHasOptionGroup(m, grp));
          for (const m of affectedMenus) {
            const filtered = (m.option_groups || []).filter(
              (mg) =>
                mg.id !== grp.id &&
                String(mg.name || '').trim() !== String(grp.name || '').trim()
            );
            await supabase
              .from('menu_items')
              .update({ option_groups: filtered })
              .eq('id', m.id);
          }

          setGroups(nextGroups);
          if (assignGroupId === grp.id) {
            setAssignGroupId(nextGroups[0]?.id || null);
          }
          if (onSynced) await onSynced(nextGroups);
        } catch (err) {
          console.error('Delete central option group error:', err);
          showAppAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถลบกลุ่มตัวเลือกเสริมได้');
        } finally {
          setSaving(false);
        }
      },
      { tone: 'danger', confirmLabel: 'ลบกลุ่มนี้' }
    );
  };

  // --- Tab 1 Multi-Select Bulk Delete ---
  const toggleSelectDeleteMode = () => {
    setSelectDeleteMode((prev) => {
      if (prev) setSelectedDeleteIds(new Set());
      return !prev;
    });
  };

  const toggleSelectDeleteGroup = (grpId) => {
    setSelectedDeleteIds((prev) => {
      const next = new Set(prev);
      if (next.has(grpId)) next.delete(grpId);
      else next.add(grpId);
      return next;
    });
  };

  const allGroupsSelectedForDelete =
    groups.length > 0 && groups.every((g) => selectedDeleteIds.has(g.id));

  const toggleSelectAllDeleteGroups = () => {
    if (groups.length === 0) return;
    if (allGroupsSelectedForDelete) {
      setSelectedDeleteIds(new Set());
    } else {
      setSelectedDeleteIds(new Set(groups.map((g) => g.id)));
    }
  };

  const handleBulkDeleteGroups = () => {
    const targets = groups.filter((g) => selectedDeleteIds.has(g.id));
    if (targets.length === 0 || saving) return;

    showAppConfirm(
      'ลบกลุ่มตัวเลือกเสริมที่เลือก',
      `ต้องการลบกลุ่มตัวเลือกที่เลือกทั้งหมด ${targets.length} กลุ่มออกจากร้านและนำออกจากทุกเมนูที่ใช้ใช่หรือไม่?`,
      async () => {
        try {
          setSaving(true);
          const targetIdSet = new Set(targets.map((g) => g.id));
          const targetNameSet = new Set(targets.map((g) => String(g.name || '').trim()));
          const nextGroups = groups.filter((g) => !targetIdSet.has(g.id));

          const { error: restErr } = await supabase
            .from('restaurants')
            .update({ store_option_groups: nextGroups })
            .eq('id', restaurantId);
          if (restErr) throw restErr;

          for (const m of menuItems) {
            const current = Array.isArray(m.option_groups) ? m.option_groups : [];
            const filtered = current.filter(
              (mg) =>
                !targetIdSet.has(mg.id) &&
                !targetNameSet.has(String(mg.name || '').trim())
            );
            if (filtered.length !== current.length) {
              await supabase
                .from('menu_items')
                .update({ option_groups: filtered })
                .eq('id', m.id);
            }
          }

          setGroups(nextGroups);
          setSelectedDeleteIds(new Set());
          setSelectDeleteMode(false);
          if (targetIdSet.has(assignGroupId)) {
            setAssignGroupId(nextGroups[0]?.id || null);
          }
          if (onSynced) await onSynced(nextGroups);
          showAppAlert(
            'ลบกลุ่มสำเร็จ',
            `ลบกลุ่มตัวเลือกเสริมที่เลือกจำนวน ${targets.length} กลุ่มเรียบร้อยแล้ว`,
            { type: 'success' }
          );
        } catch (err) {
          console.error('Bulk delete central option groups error:', err);
          showAppAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถลบกลุ่มตัวเลือกที่เลือกได้');
        } finally {
          setSaving(false);
        }
      },
      { tone: 'danger', confirmLabel: `ลบ ${targets.length} กลุ่ม` }
    );
  };

  // --- Tab 2 Actions: Assign Group to Menus ---
  const handleJumpToAssign = (grp) => {
    setAssignGroupId(grp.id);
    setFilterCat('ทั้งหมด');
    setMenuSearch('');
    setMainTab('assign');
  };

  const handleToggleSingleMenu = (menuId) => {
    setAssignedMenuIds((prev) => {
      const next = new Set(prev);
      if (next.has(menuId)) next.delete(menuId);
      else next.add(menuId);
      return next;
    });
  };

  const handleToggleAllVisible = () => {
    if (visibleMenus.length === 0) return;
    setAssignedMenuIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleMenus.forEach((m) => next.delete(m.id));
      } else {
        visibleMenus.forEach((m) => next.add(m.id));
      }
      return next;
    });
  };

  const handleSaveAssignments = async () => {
    if (saving || !activeAssignGroup) return;
    try {
      setSaving(true);
      let changedCount = 0;

      for (const m of menuItems) {
        const currentlyHas = menuHasOptionGroup(m, activeAssignGroup);
        const shouldHave = assignedMenuIds.has(m.id);
        if (currentlyHas === shouldHave) continue;

        const currentGroups = Array.isArray(m.option_groups) ? m.option_groups : [];
        let nextMenuGroups;
        if (shouldHave) {
          nextMenuGroups = [...currentGroups, activeAssignGroup];
        } else {
          nextMenuGroups = currentGroups.filter(
            (mg) =>
              mg.id !== activeAssignGroup.id &&
              String(mg.name || '').trim() !== String(activeAssignGroup.name || '').trim()
          );
        }

        const { error } = await supabase
          .from('menu_items')
          .update({ option_groups: nextMenuGroups })
          .eq('id', m.id);
        if (error) throw error;
        changedCount++;
      }

      if (onSynced) await onSynced(groups);
      showAppAlert(
        'บันทึกสำเร็จ',
        changedCount > 0
          ? `อัปเดตตัวเลือก "${activeAssignGroup.name}" ให้กับ ${changedCount} เมนูเรียบร้อยแล้ว`
          : `เมนูที่ใช้ตัวเลือก "${activeAssignGroup.name}" เป็นข้อมูลล่าสุดอยู่แล้ว`,
        { type: 'success' }
      );
    } catch (err) {
      console.error('Save assignments error:', err);
      showAppAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถบันทึกการเลือกใช้ได้');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => !saving && onClose?.()}
    >
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          {/* Top Header */}
          <View style={styles.header}>
            <TouchableOpacity
              style={styles.backBtn}
              onPress={() => !saving && onClose?.()}
              disabled={saving}
              activeOpacity={0.8}
            >
              <Icon name="chevron-back" size={17} color={colors.primaryDark} />
              <Text style={styles.backBtnText}>กลับ</Text>
            </TouchableOpacity>

            <Text style={styles.headerTitle} numberOfLines={1}>
              ตัวเลือกเสริมของร้าน
            </Text>

            {mainTab === 'groups' ? (
              <TouchableOpacity
                style={styles.createBtn}
                onPress={() => openGroupEditor(null)}
                disabled={saving}
                activeOpacity={0.85}
              >
                <Icon name="add" size={16} color="#FFFFFF" />
                <Text style={styles.createBtnText}>สร้างกลุ่ม</Text>
              </TouchableOpacity>
            ) : (
              <View style={{ width: 92 }} />
            )}
          </View>

          {/* 2 Separate Main Tabs: สร้าง/จัดการกลุ่ม vs เลือกใช้กับเมนู */}
          <View style={styles.mainTabWrap}>
            <View style={styles.mainTabBar}>
              <TouchableOpacity
                style={[styles.mainTabBtn, mainTab === 'groups' && styles.mainTabBtnActive]}
                onPress={() => setMainTab('groups')}
                activeOpacity={0.8}
              >
                <Icon
                  name="layers-outline"
                  size={16}
                  color={mainTab === 'groups' ? colors.primaryDark : colors.textMuted}
                />
                <Text
                  style={[
                    styles.mainTabText,
                    mainTab === 'groups' && styles.mainTabTextActive,
                  ]}
                >
                  กลุ่มตัวเลือก ({groups.length})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.mainTabBtn, mainTab === 'assign' && styles.mainTabBtnActive]}
                onPress={() => {
                  if (!assignGroupId && groups[0]?.id) setAssignGroupId(groups[0].id);
                  setMainTab('assign');
                }}
                activeOpacity={0.8}
              >
                <Icon
                  name="checkbox-outline"
                  size={16}
                  color={mainTab === 'assign' ? colors.primaryDark : colors.textMuted}
                />
                <Text
                  style={[
                    styles.mainTabText,
                    mainTab === 'assign' && styles.mainTabTextActive,
                  ]}
                >
                  เลือกใช้กับเมนู
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* TAB 1: Concept A Clean Vertical Card List (Create / Edit / Multi-Delete Groups) */}
          {mainTab === 'groups' ? (
            <View style={{ flex: 1 }}>
              {groups.length > 0 && (
                <View style={[styles.groupBulkBar, selectDeleteMode && styles.groupBulkBarActive]}>
                  {selectDeleteMode ? (
                    <>
                      <TouchableOpacity
                        style={styles.bulkSelectAllBtn}
                        onPress={toggleSelectAllDeleteGroups}
                        disabled={saving}
                        activeOpacity={0.8}
                      >
                        <Icon
                          name={allGroupsSelectedForDelete ? 'checkbox' : 'square-outline'}
                          size={18}
                          color={allGroupsSelectedForDelete ? colors.danger : colors.textSecondary}
                        />
                        <Text style={styles.bulkSelectAllText}>
                          เลือกทั้งหมด ({groups.length})
                        </Text>
                      </TouchableOpacity>

                      <View style={styles.bulkRightRow}>
                        <TouchableOpacity
                          style={styles.bulkCancelBtn}
                          onPress={toggleSelectDeleteMode}
                          disabled={saving}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.bulkCancelText}>ยกเลิก</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.bulkDeleteConfirmBtn,
                            (selectedDeleteIds.size === 0 || saving) && { opacity: 0.45 },
                          ]}
                          onPress={handleBulkDeleteGroups}
                          disabled={selectedDeleteIds.size === 0 || saving}
                          activeOpacity={0.85}
                        >
                          <Icon name="trash-outline" size={14} color="#FFFFFF" />
                          <Text style={styles.bulkDeleteConfirmText}>
                            ลบที่เลือก ({selectedDeleteIds.size})
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </>
                  ) : (
                    <>
                      <Text style={styles.bulkHintLabel}>
                        แตะที่กลุ่มเพื่อแก้ไข หรือเลือกหลายกลุ่มเพื่อลบพร้อมกัน
                      </Text>
                      <TouchableOpacity
                        style={styles.bulkEnterBtn}
                        onPress={toggleSelectDeleteMode}
                        disabled={saving}
                        activeOpacity={0.8}
                      >
                        <Icon name="checkbox-outline" size={15} color={colors.danger} />
                        <Text style={styles.bulkEnterBtnText}>เลือกลบหลายกลุ่ม</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              )}

              <ScrollView
                style={styles.body}
                contentContainerStyle={styles.groupsScrollContent}
                showsVerticalScrollIndicator={false}
              >
                {groups.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <View style={styles.emptyIconCircle}>
                      <Icon name="options-outline" size={28} color={colors.primary} />
                    </View>
                    <Text style={styles.emptyTitle}>ยังไม่มีกลุ่มตัวเลือกเสริม</Text>
                    <Text style={styles.emptyDesc}>
                      กดปุ่ม "+ สร้างกลุ่ม" ด้านบนเพื่อสร้างกลุ่มตัวเลือก เช่น วัตถุดิบ, ขนาดแก้ว, ความหวาน
                    </Text>
                  </View>
                ) : (
                  groups.map((grp) => {
                    const summary = getLinkedSummary(grp);
                    const isCheckedForDelete = selectedDeleteIds.has(grp.id);
                    return (
                      <View
                        key={grp.id}
                        style={[
                          styles.groupCard,
                          selectDeleteMode && isCheckedForDelete && styles.groupCardDeleteSelected,
                        ]}
                      >
                        {/* กดตรงไหนของการ์ดส่วนบน: โหมดปกติเข้าแก้ไข / โหมดเลือกลบคือติ๊กเลือก */}
                        <TouchableOpacity
                          style={styles.cardClickBody}
                          onPress={() => {
                            if (selectDeleteMode) {
                              toggleSelectDeleteGroup(grp.id);
                            } else {
                              openGroupEditor(grp);
                            }
                          }}
                          disabled={saving}
                          activeOpacity={0.75}
                        >
                          <View style={styles.cardTopRow}>
                            <View style={styles.cardTitleGroup}>
                              {selectDeleteMode && (
                                <Icon
                                  name={isCheckedForDelete ? 'checkbox' : 'square-outline'}
                                  size={20}
                                  color={isCheckedForDelete ? colors.danger : colors.borderStrong}
                                />
                              )}
                              <Text style={styles.groupName}>{grp.name}</Text>
                              <Text style={styles.typeChip}>
                                {grp.type === 'multiple' ? 'เลือกหลายอย่าง' : 'เลือก 1 อย่าง'}
                              </Text>
                              {grp.required ? <Text style={styles.reqChip}>บังคับ</Text> : null}
                            </View>

                            {!selectDeleteMode && (
                              <TouchableOpacity
                                style={styles.deleteIconBtn}
                                onPress={(e) => {
                                  e?.stopPropagation?.();
                                  handleDeleteGroup(grp);
                                }}
                                disabled={saving}
                                activeOpacity={0.8}
                              >
                                <Icon name="trash-outline" size={16} color={colors.danger} />
                              </TouchableOpacity>
                            )}
                          </View>

                          {/* Card Middle Row: Choices + Quick "+ เพิ่มตัวเลือก" */}
                          <View style={styles.choicesRow}>
                            {(grp.choices || []).map((ch, idx) => {
                              const delta = Number(ch.price_delta) || 0;
                              return (
                                <View key={ch.id || idx} style={styles.choiceChip}>
                                  <Text style={styles.choiceChipText}>
                                    {ch.name}
                                    {delta > 0 ? (
                                      <Text style={styles.choiceChipDelta}> +฿{delta}</Text>
                                    ) : null}
                                  </Text>
                                </View>
                              );
                            })}

                            {!selectDeleteMode && (
                              <TouchableOpacity
                                style={styles.addInlineChip}
                                onPress={(e) => {
                                  e?.stopPropagation?.();
                                  openGroupEditor(grp, true);
                                }}
                                disabled={saving}
                                activeOpacity={0.8}
                              >
                                <Icon name="add" size={13} color={colors.primaryDark} />
                                <Text style={styles.addInlineChipText}>เพิ่มตัวเลือก</Text>
                              </TouchableOpacity>
                            )}
                          </View>
                        </TouchableOpacity>

                        {/* Card Bottom Footer: Linked Status + Jump to Tab 2 */}
                        {!selectDeleteMode && (
                          <View style={styles.cardFooterRow}>
                            <View style={styles.footerStatusWrap}>
                              <Icon
                                name={summary.count > 0 ? 'checkmark-circle' : 'ellipse-outline'}
                                size={15}
                                color={summary.count > 0 ? colors.primary : colors.textFaint}
                              />
                              <Text
                                style={[
                                  styles.footerStatusText,
                                  summary.count > 0 && styles.footerStatusTextActive,
                                ]}
                                numberOfLines={1}
                              >
                                {summary.text}
                              </Text>
                            </View>

                            <TouchableOpacity
                              style={[
                                styles.footerAssignBtn,
                                summary.count === 0 && styles.footerAssignBtnSolid,
                              ]}
                              onPress={() => handleJumpToAssign(grp)}
                              disabled={saving}
                              activeOpacity={0.85}
                            >
                              <Text
                                style={[
                                  styles.footerAssignBtnText,
                                  summary.count === 0 && styles.footerAssignBtnTextSolid,
                                ]}
                              >
                                เลือกเมนูที่ใช้
                              </Text>
                              <Icon
                                name="chevron-forward"
                                size={14}
                                color={summary.count === 0 ? '#FFFFFF' : colors.primaryDark}
                              />
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    );
                  })
                )}
              </ScrollView>
            </View>
          ) : (
            /* TAB 2: Dedicated Assign-to-Menus View */
            <View style={{ flex: 1 }}>
              {groups.length === 0 ? (
                <View style={styles.emptyBox}>
                  <View style={styles.emptyIconCircle}>
                    <Icon name="layers-outline" size={28} color={colors.primary} />
                  </View>
                  <Text style={styles.emptyTitle}>ยังไม่มีกลุ่มตัวเลือกให้ผูก</Text>
                  <Text style={styles.emptyDesc}>
                    กรุณาสร้างกลุ่มตัวเลือกในแท็บ "กลุ่มตัวเลือก" ก่อนครับ
                  </Text>
                </View>
              ) : (
                <>
                  {/* Step 1: Pick which group to assign */}
                  <View style={styles.assignTopSection}>
                    <Text style={styles.assignStepLabel}>1. เลือกกลุ่มตัวเลือกที่ต้องการผูกกับเมนู</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      <View style={styles.groupPickerRow}>
                        {groups.map((grp) => {
                          const isCurrent = activeAssignGroup?.id === grp.id;
                          const cnt = isCurrent
                            ? assignedMenuIds.size
                            : menuItems.filter((m) => menuHasOptionGroup(m, grp)).length;
                          return (
                            <TouchableOpacity
                              key={grp.id}
                              style={[
                                styles.groupPickerPill,
                                isCurrent && styles.groupPickerPillActive,
                              ]}
                              onPress={() => setAssignGroupId(grp.id)}
                              activeOpacity={0.8}
                            >
                              <Text
                                style={[
                                  styles.groupPickerPillText,
                                  isCurrent && styles.groupPickerPillTextActive,
                                ]}
                              >
                                {grp.name} ({cnt})
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </ScrollView>

                    {activeAssignGroup ? (
                      <Text style={styles.assignGroupPreview} numberOfLines={1}>
                        ตัวเลือกในกลุ่ม:{' '}
                        {(activeAssignGroup.choices || [])
                          .map((c) => (Number(c.price_delta) > 0 ? `${c.name} +฿${c.price_delta}` : c.name))
                          .join(' · ')}
                      </Text>
                    ) : null}
                  </View>

                  {/* Step 2: Filter & Tick Menus */}
                  <View style={styles.assignControls}>
                    <Text style={styles.assignStepLabel}>
                      2. ติ๊กเลือกเมนูที่ต้องการใช้ "{activeAssignGroup?.name}"
                    </Text>

                    <View style={styles.searchBox}>
                      <Icon name="search-outline" size={16} color={colors.textFaint} />
                      <TextInput
                        style={styles.searchInput}
                        value={menuSearch}
                        onChangeText={setMenuSearch}
                        placeholder="ค้นหาชื่อเมนู..."
                        placeholderTextColor={colors.textFaint}
                      />
                      {menuSearch.length > 0 ? (
                        <TouchableOpacity
                          onPress={() => setMenuSearch('')}
                          style={styles.clearSearchBtn}
                        >
                          <Icon name="close-circle" size={16} color={colors.textFaint} />
                        </TouchableOpacity>
                      ) : null}
                    </View>

                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      <View style={styles.catFilterRow}>
                        {availableCategories.map((cat) => {
                          const active = filterCat === cat;
                          const countInCat =
                            cat === 'ทั้งหมด'
                              ? menuItems.length
                              : menuItems.filter((m) => (m.category || 'อื่น ๆ') === cat).length;
                          return (
                            <TouchableOpacity
                              key={cat}
                              style={[styles.catPill, active && styles.catPillActive]}
                              onPress={() => setFilterCat(cat)}
                              activeOpacity={0.8}
                            >
                              <Text style={[styles.catPillText, active && styles.catPillTextActive]}>
                                {cat} ({countInCat})
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </ScrollView>

                    <View style={styles.bulkActionBar}>
                      <Text style={styles.bulkCountText}>แสดง {visibleMenus.length} เมนู</Text>
                      <TouchableOpacity
                        style={styles.bulkToggleBtn}
                        onPress={handleToggleAllVisible}
                        disabled={visibleMenus.length === 0}
                        activeOpacity={0.8}
                      >
                        <Icon
                          name={allVisibleSelected ? 'close-circle-outline' : 'checkmark-done-outline'}
                          size={15}
                          color={colors.primaryDark}
                        />
                        <Text style={styles.bulkToggleText}>
                          {allVisibleSelected ? 'ยกเลิกทั้งหมดในหน้านี้' : 'เลือกทั้งหมดในหน้านี้'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  <ScrollView
                    style={{ flex: 1 }}
                    contentContainerStyle={styles.menuListContent}
                    showsVerticalScrollIndicator={false}
                  >
                    {menuItems.length === 0 ? (
                      <View style={styles.emptyBox}>
                        <Icon name="fast-food-outline" size={28} color={colors.textFaint} />
                        <Text style={styles.emptyTitle}>ยังไม่มีเมนูในร้าน</Text>
                        <Text style={styles.emptyDesc}>
                          เพิ่มเมนูอาหารในร้านก่อน แล้วค่อยกลับมาเลือกใช้ตัวเลือกเสริมครับ
                        </Text>
                      </View>
                    ) : visibleMenus.length === 0 ? (
                      <View style={styles.emptyBox}>
                        <Icon name="search-outline" size={24} color={colors.textFaint} />
                        <Text style={styles.emptyTitle}>ไม่พบเมนูที่ค้นหา</Text>
                      </View>
                    ) : (
                      <View style={styles.menuGrid}>
                        {visibleMenus.map((m) => {
                          const checked = assignedMenuIds.has(m.id);
                          return (
                            <TouchableOpacity
                              key={m.id}
                              style={[
                                styles.menuRowCard,
                                isTwoColGrid && styles.menuRowCardHalf,
                                checked && styles.menuRowCardChecked,
                              ]}
                              onPress={() => handleToggleSingleMenu(m.id)}
                              activeOpacity={0.75}
                            >
                              <Icon
                                name={checked ? 'checkbox' : 'square-outline'}
                                size={20}
                                color={checked ? colors.primary : colors.borderStrong}
                              />
                              <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={styles.menuRowName} numberOfLines={1}>
                                  {m.name}
                                </Text>
                                <Text style={styles.menuRowMeta} numberOfLines={1}>
                                  {m.category || 'ทั่วไป'} · ฿{Number(m.price || 0).toLocaleString()}
                                </Text>
                              </View>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    )}
                  </ScrollView>

                  {/* Sticky Footer */}
                  <View style={styles.stickyFooter}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.footerSummaryTitle}>
                        เลือกไว้ {assignedMenuIds.size} เมนู
                      </Text>
                      <Text style={styles.footerSummarySub}>
                        {hasUnsavedAssignments
                          ? 'มีการเปลี่ยนแปลง กดบันทึกเพื่อนำไปใช้'
                          : 'ข้อมูลตรงกับเมนูปัจจุบันแล้ว'}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={[
                        styles.primarySaveBtn,
                        !hasUnsavedAssignments && styles.primarySaveBtnMuted,
                        saving && { opacity: 0.7 },
                      ]}
                      onPress={handleSaveAssignments}
                      disabled={saving}
                      activeOpacity={0.85}
                    >
                      {saving ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <>
                          <Icon name="checkmark-circle-outline" size={17} color="#FFFFFF" />
                          <Text style={styles.primarySaveBtnText}>บันทึกการเลือกใช้</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </View>
          )}
        </View>

        {/* Sub-Modal: Create / Edit Option Group */}
        <Modal
          visible={editorVisible}
          transparent
          animationType="fade"
          onRequestClose={() => !saving && setEditorVisible(false)}
        >
          <View style={styles.overlay}>
            <View style={styles.editorCard}>
              <View style={styles.editorHeaderRow}>
                <Text style={styles.editorTitle}>
                  {editingGroupId ? 'แก้ไขกลุ่มตัวเลือกเสริม' : 'สร้างกลุ่มตัวเลือกเสริมใหม่'}
                </Text>
                <TouchableOpacity
                  style={styles.editorCloseBtn}
                  onPress={() => !saving && setEditorVisible(false)}
                  disabled={saving}
                >
                  <Icon name="close" size={18} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={{ maxHeight: 500 }}
                contentContainerStyle={styles.editorBody}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {/* Quick 1-Tap Templates when creating */}
                {!editingGroupId ? (
                  <View style={styles.templateBox}>
                    <Text style={styles.templateLabel}>
                      เลือกจากแบบสำเร็จรูป (แตะเพื่อเติมให้อัตโนมัติ):
                    </Text>
                    <View style={styles.templateChipsWrap}>
                      {QUICK_TEMPLATES.map((tpl) => (
                        <TouchableOpacity
                          key={tpl.label}
                          style={styles.templateChip}
                          onPress={() => handleApplyTemplate(tpl)}
                          activeOpacity={0.8}
                        >
                          <Icon name="sparkles-outline" size={13} color={colors.primaryDark} />
                          <Text style={styles.templateChipText}>{tpl.label}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                ) : null}

                <View style={styles.formSection}>
                  <Text style={styles.fieldLabel}>
                    ชื่อกลุ่มตัวเลือก <Text style={{ color: colors.danger }}>*</Text>
                  </Text>
                  <TextInput
                    style={styles.textInput}
                    value={draftName}
                    onChangeText={setDraftName}
                    placeholder="เช่น วัตถุดิบ, ขนาดแก้ว, ระดับความหวาน"
                    placeholderTextColor={colors.textFaint}
                  />
                </View>

                <View style={styles.formSection}>
                  <Text style={styles.fieldLabel}>รูปแบบการเลือก</Text>
                  <View style={styles.segmentRow}>
                    <TouchableOpacity
                      style={[
                        styles.segmentBtn,
                        draftType === 'single' && styles.segmentBtnActive,
                      ]}
                      onPress={() => setDraftType('single')}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.segmentBtnText,
                          draftType === 'single' && styles.segmentBtnTextActive,
                        ]}
                      >
                        เลือกได้ 1 อย่าง
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.segmentBtn,
                        draftType === 'multiple' && styles.segmentBtnActive,
                      ]}
                      onPress={() => setDraftType('multiple')}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.segmentBtnText,
                          draftType === 'multiple' && styles.segmentBtnTextActive,
                        ]}
                      >
                        เลือกได้หลายอย่าง
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.requiredSwitchRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.switchTitle}>บังคับให้ลูกค้าต้องเลือก</Text>
                      <Text style={styles.switchDesc}>
                        ลูกค้าต้องเลือกอย่างน้อย 1 ตัวเลือกก่อนกดสั่ง
                      </Text>
                    </View>
                    <Switch
                      value={draftRequired}
                      onValueChange={setDraftRequired}
                      trackColor={{ false: colors.border, true: colors.primaryBorder }}
                      thumbColor={draftRequired ? colors.primary : colors.textFaint}
                    />
                  </View>
                </View>

                <View style={styles.formSection}>
                  <View style={styles.choicesHeaderRow}>
                    <Text style={styles.fieldLabel}>ตัวเลือกย่อยและราคาบวกเพิ่ม</Text>
                    <Text style={styles.fieldHint}>ใส่ 0 หากไม่คิดเงินเพิ่ม</Text>
                  </View>

                  {draftChoices.map((ch, idx) => (
                    <View key={ch.id} style={styles.choiceEditRow}>
                      <Text style={styles.choiceIndex}>{idx + 1}.</Text>
                      <TextInput
                        style={styles.choiceEditName}
                        value={ch.name}
                        onChangeText={(txt) =>
                          setDraftChoices((prev) =>
                            prev.map((x) => (x.id === ch.id ? { ...x, name: txt } : x))
                          )
                        }
                        placeholder="ชื่อตัวเลือก เช่น หมู, ทะเล"
                        placeholderTextColor={colors.textFaint}
                      />
                      <View style={styles.deltaBox}>
                        <Text style={styles.deltaPrefix}>+฿</Text>
                        <TextInput
                          style={styles.deltaInput}
                          value={String(ch.price_delta ?? 0)}
                          onChangeText={(txt) => {
                            const clean = txt.replace(/[^0-9.]/g, '');
                            setDraftChoices((prev) =>
                              prev.map((x) =>
                                x.id === ch.id
                                  ? {
                                      ...x,
                                      price_delta:
                                        clean === '' ? 0 : Math.max(0, Number(clean) || 0),
                                    }
                                  : x
                              )
                            );
                          }}
                          keyboardType="numeric"
                          placeholder="0"
                        />
                      </View>
                      <TouchableOpacity
                        style={[
                          styles.removeChoiceBtn,
                          draftChoices.length <= 1 && { opacity: 0.35 },
                        ]}
                        disabled={draftChoices.length <= 1}
                        onPress={() =>
                          setDraftChoices((prev) => prev.filter((x) => x.id !== ch.id))
                        }
                      >
                        <Icon name="close" size={16} color={colors.danger} />
                      </TouchableOpacity>
                    </View>
                  ))}

                  <TouchableOpacity
                    style={styles.addChoiceBtn}
                    onPress={() =>
                      setDraftChoices((prev) => [
                        ...prev,
                        { id: makeId('ch'), name: '', price_delta: 0 },
                      ])
                    }
                    activeOpacity={0.8}
                  >
                    <Icon name="add-circle-outline" size={16} color={colors.primaryDark} />
                    <Text style={styles.addChoiceBtnText}>เพิ่มตัวเลือกย่อย</Text>
                  </TouchableOpacity>
                </View>
              </ScrollView>

              <View style={styles.editorFooter}>
                <TouchableOpacity
                  style={styles.cancelFooterBtn}
                  onPress={() => !saving && setEditorVisible(false)}
                  disabled={saving}
                >
                  <Text style={styles.cancelFooterBtnText}>ยกเลิก</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.primarySaveBtn, { flex: 1 }, saving && { opacity: 0.7 }]}
                  onPress={handleSaveGroupEditor}
                  disabled={saving}
                  activeOpacity={0.85}
                >
                  {saving ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primarySaveBtnText}>
                      {editingGroupId ? 'บันทึกการแก้ไข' : 'สร้างกลุ่มนี้'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 14,
  },
  sheet: {
    width: '100%',
    maxWidth: 680,
    height: '90%',
    maxHeight: 820,
    backgroundColor: colors.bg,
    borderRadius: radius.xl,
    overflow: 'hidden',
    ...shadow.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 10,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.sm,
    ...NO_OUTLINE,
  },
  backBtnText: {
    color: colors.primaryDark,
    fontWeight: '700',
    fontSize: 13,
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    ...NO_OUTLINE,
  },
  createBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },

  // 2 Separate Main Tabs
  mainTabWrap: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  mainTabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    padding: 4,
    gap: 4,
  },
  mainTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: radius.sm,
    ...NO_OUTLINE,
  },
  mainTabBtnActive: {
    backgroundColor: colors.surface,
    ...shadow.sm,
  },
  mainTabText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  mainTabTextActive: {
    color: colors.primaryDark,
  },

  // Tab 1: Concept A Clean Cards + Bulk Delete Bar
  groupBulkBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: colors.bg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  groupBulkBarActive: {
    backgroundColor: colors.dangerSoft,
    borderBottomColor: colors.dangerBorder,
  },
  bulkHintLabel: {
    fontSize: 12,
    color: colors.textMuted,
    fontWeight: '600',
    flex: 1,
  },
  bulkEnterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radius.pill,
    ...NO_OUTLINE,
  },
  bulkEnterBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.danger,
  },
  bulkSelectAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    ...NO_OUTLINE,
  },
  bulkSelectAllText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  bulkRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bulkCancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    ...NO_OUTLINE,
  },
  bulkCancelText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  bulkDeleteConfirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.danger,
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: radius.sm,
    ...NO_OUTLINE,
  },
  bulkDeleteConfirmText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  body: {
    flex: 1,
  },
  groupsScrollContent: {
    padding: 16,
    paddingBottom: 28,
    gap: 12,
  },
  groupCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.border,
    padding: 16,
    gap: 12,
    ...shadow.sm,
  },
  groupCardDeleteSelected: {
    borderColor: colors.danger,
    backgroundColor: colors.dangerSoft,
  },
  cardClickBody: {
    gap: 12,
    ...NO_OUTLINE,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardTitleGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
  },
  groupName: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  typeChip: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  reqChip: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.warning,
    backgroundColor: colors.warningSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  cardActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  editTextBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.infoSoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.sm,
    ...NO_OUTLINE,
  },
  editTextBtnLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.info,
  },
  deleteIconBtn: {
    width: 30,
    height: 30,
    borderRadius: radius.sm,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
    ...NO_OUTLINE,
  },
  choicesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 7,
  },
  choiceChip: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  choiceChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
  },
  choiceChipDelta: {
    color: colors.primaryDark,
    fontWeight: '800',
  },
  addInlineChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.primaryBorder,
    backgroundColor: colors.primarySoft,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
    ...NO_OUTLINE,
  },
  addInlineChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  cardFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 11,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  footerStatusWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  footerStatusText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
    flexShrink: 1,
  },
  footerStatusTextActive: {
    color: colors.textSecondary,
    fontWeight: '700',
  },
  footerAssignBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    backgroundColor: colors.primarySoft,
    ...NO_OUTLINE,
  },
  footerAssignBtnSolid: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  footerAssignBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  footerAssignBtnTextSolid: {
    color: '#FFFFFF',
  },

  // Tab 2: Dedicated Assign View
  assignTopSection: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 8,
  },
  assignStepLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textSecondary,
  },
  groupPickerRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  groupPickerPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1.5,
    borderColor: colors.border,
    ...NO_OUTLINE,
  },
  groupPickerPillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  groupPickerPillText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  groupPickerPillTextActive: {
    color: '#FFFFFF',
  },
  assignGroupPreview: {
    fontSize: 12,
    color: colors.textMuted,
  },
  assignControls: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 9,
    backgroundColor: colors.bg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    height: 40,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.text,
    minWidth: 0,
    ...NO_OUTLINE,
  },
  clearSearchBtn: {
    padding: 2,
    ...NO_OUTLINE,
  },
  catFilterRow: {
    flexDirection: 'row',
    gap: 7,
    paddingVertical: 2,
  },
  catPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    ...NO_OUTLINE,
  },
  catPillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  catPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  catPillTextActive: {
    color: '#FFFFFF',
  },
  bulkActionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bulkCountText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
  },
  bulkToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.sm,
    ...NO_OUTLINE,
  },
  bulkToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  menuListContent: {
    padding: 16,
    paddingBottom: 24,
  },
  menuGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
  },
  menuRowCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    ...NO_OUTLINE,
  },
  menuRowCardHalf: {
    width: '48.8%',
  },
  menuRowCardChecked: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  menuRowName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  menuRowMeta: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 2,
  },

  // Sticky Footer
  stickyFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  footerSummaryTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  footerSummarySub: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 1,
  },
  primarySaveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.primary,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: radius.md,
    ...NO_OUTLINE,
  },
  primarySaveBtnMuted: {
    backgroundColor: '#94A3B8',
  },
  primarySaveBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },

  // Editor Sub-Modal
  editorCard: {
    width: '100%',
    maxWidth: 500,
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    overflow: 'hidden',
    ...shadow.md,
  },
  editorHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  editorTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  editorCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    ...NO_OUTLINE,
  },
  editorBody: {
    padding: 18,
    gap: 16,
  },
  templateBox: {
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    padding: 12,
    gap: 8,
  },
  templateLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  templateChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  templateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    ...NO_OUTLINE,
  },
  templateChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  formSection: {
    gap: 8,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.text,
  },
  fieldHint: {
    fontSize: 11,
    color: colors.textMuted,
  },
  textInput: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 14,
    color: colors.text,
    ...NO_OUTLINE,
  },
  segmentRow: {
    flexDirection: 'row',
    gap: 8,
  },
  segmentBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    ...NO_OUTLINE,
  },
  segmentBtnActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  segmentBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  segmentBtnTextActive: {
    color: colors.primaryDark,
  },
  requiredSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 13,
    paddingVertical: 10,
    marginTop: 2,
  },
  switchTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  switchDesc: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 2,
  },
  choicesHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  choiceEditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  choiceIndex: {
    width: 20,
    fontSize: 12,
    fontWeight: '700',
    color: colors.textMuted,
    textAlign: 'center',
  },
  choiceEditName: {
    flex: 1,
    minWidth: 0,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 14,
    color: colors.text,
    ...NO_OUTLINE,
  },
  deltaBox: {
    flexDirection: 'row',
    alignItems: 'center',
    width: 90,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 8,
    height: 40,
    overflow: 'hidden',
  },
  deltaPrefix: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.primaryDark,
    marginRight: 4,
  },
  deltaInput: {
    flex: 1,
    minWidth: 0,
    width: '100%',
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
    paddingVertical: 0,
    ...NO_OUTLINE,
  },
  removeChoiceBtn: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
    ...NO_OUTLINE,
  },
  addChoiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.primaryBorder,
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    paddingVertical: 10,
    marginTop: 4,
    ...NO_OUTLINE,
  },
  addChoiceBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  editorFooter: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  cancelFooterBtn: {
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    ...NO_OUTLINE,
  },
  cancelFooterBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
  },

  // Empty States
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 44,
    paddingHorizontal: 20,
    gap: 8,
  },
  emptyIconCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  emptyDesc: {
    fontSize: 13,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 19,
  },
});
