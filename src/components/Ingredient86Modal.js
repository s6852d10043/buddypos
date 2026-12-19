// src/components/Ingredient86Modal.js
// ระบบปิดวัตถุดิบ / ตัวเลือกหมดชั่วคราวแบบใช้ร่วมกัน (ปิด 1 ที่ มีผลทุกเมนูที่ใช้วัตถุดิบเดียวกันทันที)
import React, { useMemo, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
  Platform,
} from 'react-native';
import Icon from '../theme/Icon';
import { colors, radius, shadow } from '../theme';

const NON_INGREDIENT_GROUP_PATTERNS = [/รูปแบบการทาน/, /ประเภทการทาน/, /dining/i];
const NON_INGREDIENT_CHOICE_NAMES = new Set(['ทานที่ร้าน', 'ทานนี่', 'สั่งกลับบ้าน', 'กลับบ้าน']);

export function normalizeIngredientName(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function isChoiceDisabled(choice, disabledIngredients = []) {
  if (!choice) return false;
  if (choice.is_available === false) return true;
  const key = normalizeIngredientName(choice.name || choice.label);
  if (!key) return false;
  if (!Array.isArray(disabledIngredients) || disabledIngredients.length === 0) return false;
  return disabledIngredients.some((d) => normalizeIngredientName(d) === key);
}

/**
 * ตรวจสอบว่าเมนูนี้มีตัวเลือกที่หมดชั่วคราวหรือไม่ และถูกปิดการสั่งทั้งหมดหรือไม่
 * (เช่น กลุ่มที่บังคับเลือกอย่าง "วัตถุดิบ" หมดทุกตัวเลือก -> สั่งเมนูนี้ไม่ได้ชั่วคราว)
 */
export function getMenuIngredientStatus(menuItem, disabledIngredients = []) {
  const groups = Array.isArray(menuItem?.option_groups) ? menuItem.option_groups : [];
  const disabledNamesSet = new Set();
  let blocked = false;
  let blockedGroupName = '';

  for (const grp of groups) {
    const choices = Array.isArray(grp?.choices) ? grp.choices : [];
    if (choices.length === 0) continue;
    let availCount = 0;
    for (const ch of choices) {
      if (isChoiceDisabled(ch, disabledIngredients)) {
        const nm = String(ch.name || ch.label || '').trim();
        if (nm) disabledNamesSet.add(nm);
      } else {
        availCount += 1;
      }
    }
    if (grp.required && availCount === 0) {
      blocked = true;
      if (!blockedGroupName) blockedGroupName = grp.name || 'ตัวเลือกหลัก';
    }
  }

  return {
    blocked,
    blockedGroupName,
    disabledNames: Array.from(disabledNamesSet),
  };
}

/**
 * รวบรวมวัตถุดิบ / ตัวเลือกที่ใช้ร่วมกันในร้าน (จาก store_option_groups + option_groups ของทุกเมนู)
 * พร้อมนับจำนวนเมนูที่ใช้ตัวเลือกนี้ร่วมกัน และจำนวนเมนูที่ชื่อมีคำนี้
 */
export function extractSharedIngredients(storeOptionGroups = [], allMenus = [], disabledIngredients = []) {
  const map = new Map(); // normalizedName -> entry

  const upsert = (rawName, groupName, isDisabledFlag) => {
    const clean = String(rawName || '').trim();
    if (!clean) return;
    if (NON_INGREDIENT_CHOICE_NAMES.has(clean)) return;
    const cleanGrp = String(groupName || 'วัตถุดิบ / ตัวเลือกเสริม').trim();
    if (NON_INGREDIENT_GROUP_PATTERNS.some((rx) => rx.test(cleanGrp))) return;

    const key = normalizeIngredientName(clean);
    if (!map.has(key)) {
      map.set(key, {
        key,
        name: clean,
        groupNames: new Set(cleanGrp ? [cleanGrp] : []),
        optionMenuIds: new Set(),
        namedMenuIds: new Set(),
        isDisabled: false,
      });
    }
    const entry = map.get(key);
    if (cleanGrp) entry.groupNames.add(cleanGrp);
    if (isDisabledFlag) entry.isDisabled = true;
  };

  // 1. จากกลุ่มตัวเลือกกลางของร้าน
  if (Array.isArray(storeOptionGroups)) {
    for (const grp of storeOptionGroups) {
      const choices = Array.isArray(grp?.choices) ? grp.choices : [];
      for (const ch of choices) {
        upsert(ch?.name || ch?.label, grp?.name, isChoiceDisabled(ch, disabledIngredients));
      }
    }
  }

  // 2. จากตัวเลือกเสริมในทุกเมนูอาหาร
  const menusList = Array.isArray(allMenus) ? allMenus : [];
  for (const menu of menusList) {
    const groups = Array.isArray(menu?.option_groups) ? menu.option_groups : [];
    for (const grp of groups) {
      const choices = Array.isArray(grp?.choices) ? grp.choices : [];
      for (const ch of choices) {
        const clean = String(ch?.name || ch?.label || '').trim();
        if (!clean || NON_INGREDIENT_CHOICE_NAMES.has(clean)) continue;
        const cleanGrp = String(grp?.name || 'วัตถุดิบ / ตัวเลือกเสริม').trim();
        if (NON_INGREDIENT_GROUP_PATTERNS.some((rx) => rx.test(cleanGrp))) continue;

        upsert(clean, cleanGrp, isChoiceDisabled(ch, disabledIngredients));
        const key = normalizeIngredientName(clean);
        const entry = map.get(key);
        if (entry && menu?.id) {
          entry.optionMenuIds.add(menu.id);
        }
      }
    }
  }

  // 3. รวมรายการที่ถูกปิดค้างไว้ใน disabled_ingredients (กันกรณีเพิ่งลบออกจากกลุ่มแต่ยังค้างปิดอยู่)
  if (Array.isArray(disabledIngredients)) {
    for (const rawName of disabledIngredients) {
      upsert(rawName, 'วัตถุดิบที่ปิดอยู่', true);
    }
  }

  // 4. นับเมนูที่ "ชื่อเมนู" มีคำของวัตถุดิบนี้ (เช่น ปิด "กุ้ง" -> เจอ "ข้าวผัดกุ้ง", "ต้มยำกุ้ง")
  for (const entry of map.values()) {
    for (const menu of menusList) {
      const mName = normalizeIngredientName(menu?.name);
      if (mName && entry.key.length >= 2 && mName.includes(entry.key) && menu?.id) {
        entry.namedMenuIds.add(menu.id);
      }
    }
    if (
      Array.isArray(disabledIngredients) &&
      disabledIngredients.some((d) => normalizeIngredientName(d) === entry.key)
    ) {
      entry.isDisabled = true;
    }
  }

  // จัดเรียง: เอา "วัตถุดิบ" ขึ้นก่อน, ตามด้วยจำนวนเมนูที่ใช้ร่วมกันมากสุด -> ชื่อ ก-ฮ
  return Array.from(map.values())
    .map((e) => ({
      key: e.key,
      name: e.name,
      groupLabel: Array.from(e.groupNames).join(', '),
      optionMenuCount: e.optionMenuIds.size,
      namedMenuCount: e.namedMenuIds.size,
      isDisabled: e.isDisabled,
      isIngredientGroup: Array.from(e.groupNames).some((g) => /วัตถุดิบ|เนื้อสัตว์|ท็อปปิ้ง|เส้น/.test(g)),
    }))
    .sort((a, b) => {
      if (a.isDisabled !== b.isDisabled) return a.isDisabled ? -1 : 1;
      if (a.isIngredientGroup !== b.isIngredientGroup) return a.isIngredientGroup ? -1 : 1;
      if (b.optionMenuCount !== a.optionMenuCount) return b.optionMenuCount - a.optionMenuCount;
      return a.name.localeCompare(b.name, 'th');
    });
}

/**
 * เนื้อหารายการสลับสถานะวัตถุดิบแบบใช้ซ้ำได้ (ใช้ได้ทั้งใน Ingredient86Modal ของเจ้าของร้าน และเป็นแท็บในหน้าต่างเมนูหมดของพนักงาน)
 */
export function SharedIngredientToggleList({
  storeOptionGroups = [],
  allMenus = [],
  disabledIngredients = [],
  togglingName = null,
  onToggleIngredient,
}) {
  const [searchText, setSearchText] = useState('');
  const [alsoToggleNamedMenus, setAlsoToggleNamedMenus] = useState(true);

  const items = useMemo(
    () => extractSharedIngredients(storeOptionGroups, allMenus, disabledIngredients),
    [storeOptionGroups, allMenus, disabledIngredients]
  );

  const filtered = useMemo(() => {
    const q = normalizeIngredientName(searchText);
    if (!q) return items;
    return items.filter(
      (it) =>
        it.key.includes(q) || normalizeIngredientName(it.groupLabel).includes(q)
    );
  }, [items, searchText]);

  const outCount = useMemo(() => items.filter((it) => it.isDisabled).length, [items]);

  return (
    <View style={{ flex: 1 }}>
      {/* คำอธิบายสำหรับผู้ใช้ครั้งแรก */}
      <View style={styles.helperBanner}>
        <Icon name="layers-outline" size={16} color={colors.primaryDark} />
        <Text style={styles.helperBannerText}>
          ปิดวัตถุดิบครั้งเดียว มีผลกับ <Text style={{ fontWeight: '800' }}>ทุกเมนูที่ใช้ตัวเลือกนี้ร่วมกัน</Text> ทันที (ลูกค้าจะกดเลือกไม่ได้)
        </Text>
      </View>

      {/* ตัวเลือกเสริม: ปิด/เปิดเมนูที่ชื่อมีวัตถุดิบนี้ด้วยอัตโนมัติ */}
      <TouchableOpacity
        style={[
          styles.syncNamedToggleRow,
          alsoToggleNamedMenus && styles.syncNamedToggleRowActive,
        ]}
        onPress={() => setAlsoToggleNamedMenus((prev) => !prev)}
        activeOpacity={0.8}
      >
        <Icon
          name={alsoToggleNamedMenus ? 'checkbox' : 'square-outline'}
          size={19}
          color={alsoToggleNamedMenus ? colors.primary : colors.textMuted}
        />
        <View style={{ flex: 1 }}>
          <Text style={styles.syncNamedToggleTitle}>
            ปิด/เปิดเมนูที่มีชื่อวัตถุดิบนี้ด้วยอัตโนมัติ
          </Text>
          <Text style={styles.syncNamedToggleSub}>
            เช่น ปิด "กุ้ง" → ปิดทั้งตัวเลือกกุ้งในทุกเมนู และปิดเมนู "ข้าวผัดกุ้ง" ด้วย
          </Text>
        </View>
      </TouchableOpacity>

      {/* ช่องค้นหาวัตถุดิบ + สรุปจำนวนที่ปิดอยู่ */}
      <View style={styles.searchRow}>
        <View style={styles.searchInputBox}>
          <Icon name="search-outline" size={16} color={colors.textFaint} />
          <TextInput
            value={searchText}
            onChangeText={setSearchText}
            placeholder="ค้นหาชื่อวัตถุดิบ เช่น กุ้ง, ทะเล, หมู..."
            placeholderTextColor={colors.textFaint}
            style={styles.searchInput}
          />
          {searchText.trim().length > 0 && (
            <TouchableOpacity onPress={() => setSearchText('')} style={{ padding: 2 }}>
              <Icon name="close-circle" size={16} color={colors.textFaint} />
            </TouchableOpacity>
          )}
        </View>
        {outCount > 0 && (
          <View style={styles.outCountPill}>
            <Text style={styles.outCountPillText}>หมดอยู่ {outCount}</Text>
          </View>
        )}
      </View>

      {/* รายการวัตถุดิบ */}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 16, gap: 8 }}
        showsVerticalScrollIndicator={true}
        keyboardShouldPersistTaps="handled"
      >
        {filtered.length === 0 ? (
          <View style={styles.emptyBox}>
            <Icon name="nutrition-outline" size={32} color={colors.textFaint} />
            <Text style={styles.emptyTitle}>
              {items.length === 0
                ? 'ยังไม่มีรายการวัตถุดิบ / ตัวเลือกเสริมในร้าน'
                : 'ไม่พบวัตถุดิบที่ค้นหา'}
            </Text>
            <Text style={styles.emptySub}>
              {items.length === 0
                ? 'สามารถเพิ่มกลุ่ม "วัตถุดิบ" (เช่น หมู, ไก่, ทะเล) ได้ในหน้าจัดการตัวเลือกเสริม'
                : 'ลองค้นหาด้วยคำอื่น'}
            </Text>
          </View>
        ) : (
          filtered.map((it) => {
            const isBusy = togglingName === it.name;
            const isOut = it.isDisabled;
            return (
              <View
                key={it.key}
                style={[styles.itemCard, isOut && styles.itemCardOut]}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={styles.itemTitleRow}>
                    <Text
                      style={[styles.itemName, isOut && styles.itemNameOut]}
                      numberOfLines={1}
                    >
                      {it.name}
                    </Text>
                    <View style={styles.groupPill}>
                      <Text style={styles.groupPillText} numberOfLines={1}>
                        {it.groupLabel}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.itemMeta}>
                    {it.optionMenuCount > 0
                      ? `ใช้ร่วมกันในตัวเลือก ${it.optionMenuCount} เมนู`
                      : 'ตัวเลือกกลางของร้าน'}
                    {it.namedMenuCount > 0 ? ` • ชื่อเมนูที่มีคำนี้ ${it.namedMenuCount} เมนู` : ''}
                  </Text>
                </View>

                <TouchableOpacity
                  disabled={Boolean(togglingName)}
                  onPress={() => onToggleIngredient?.(it.name, isOut, alsoToggleNamedMenus)}
                  style={[
                    styles.toggleBtn,
                    isOut ? styles.toggleBtnOut : styles.toggleBtnAvail,
                    Boolean(togglingName) && !isBusy && { opacity: 0.55 },
                  ]}
                  activeOpacity={0.82}
                >
                  {isBusy ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Icon
                        name={isOut ? 'ban-outline' : 'checkmark-circle-outline'}
                        size={14}
                        color="#FFFFFF"
                      />
                      <Text style={styles.toggleBtnText}>
                        {isOut ? 'หมดชั่วคราว' : 'มีวัตถุดิบ'}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

export default function Ingredient86Modal({
  visible,
  onClose,
  storeOptionGroups = [],
  allMenus = [],
  disabledIngredients = [],
  togglingName = null,
  onToggleIngredient,
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.modalTitle}>ปิดวัตถุดิบ / ตัวเลือกหมดชั่วคราว</Text>
              <Text style={styles.modalSub}>
                สลับสถานะวัตถุดิบที่ใช้ร่วมกันหลายเมนูในครั้งเดียว
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.75}>
              <Icon name="close" size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <View style={styles.modalBody}>
            <SharedIngredientToggleList
              storeOptionGroups={storeOptionGroups}
              allMenus={allMenus}
              disabledIngredients={disabledIngredients}
              togglingName={togglingName}
              onToggleIngredient={onToggleIngredient}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.52)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 14,
  },
  modalCard: {
    width: '100%',
    maxWidth: 500,
    height: '84%',
    maxHeight: 680,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    overflow: 'hidden',
    ...shadow.raised,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  modalSub: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBody: {
    flex: 1,
    paddingHorizontal: 14,
    paddingTop: 12,
  },
  helperBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 8,
  },
  helperBannerText: {
    flex: 1,
    fontSize: 12,
    color: colors.primaryDeep,
    lineHeight: 17,
  },
  syncNamedToggleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
  },
  syncNamedToggleRowActive: {
    backgroundColor: '#F0FDF4',
    borderColor: colors.primaryBorder,
  },
  syncNamedToggleTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text,
  },
  syncNamedToggleSub: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 1,
    lineHeight: 15,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  searchInputBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    height: 38,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    color: colors.text,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  outCountPill: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  outCountPillText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: colors.dangerDark,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 32,
    paddingHorizontal: 16,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textSecondary,
    marginTop: 8,
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 4,
    textAlign: 'center',
    lineHeight: 17,
  },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  itemCardOut: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerBorder,
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  itemName: {
    fontSize: 14.5,
    fontWeight: '800',
    color: colors.text,
  },
  itemNameOut: {
    color: colors.dangerDark,
    textDecorationLine: 'line-through',
  },
  groupPill: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: radius.pill,
    maxWidth: 140,
  },
  groupPillText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: colors.textMuted,
  },
  itemMeta: {
    fontSize: 11.5,
    color: colors.textMuted,
    marginTop: 3,
  },
  toggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    minWidth: 104,
  },
  toggleBtnAvail: {
    backgroundColor: colors.primary,
  },
  toggleBtnOut: {
    backgroundColor: colors.danger,
  },
  toggleBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
});
