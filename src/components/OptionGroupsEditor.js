// src/components/OptionGroupsEditor.js
import React from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Platform,
} from 'react-native';
import Icon from '../theme/Icon';
import { colors, radius } from '../theme';

export const DEFAULT_STORE_INGREDIENTS = [
  { name: 'หมู', price_delta: 0 },
  { name: 'ไก่', price_delta: 0 },
  { name: 'ทะเล', price_delta: 20 },
];

function newId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createPresetGroup(presetKey, storeIngredients = DEFAULT_STORE_INGREDIENTS) {
  if (presetKey === 'ingredients') {
    const list =
      Array.isArray(storeIngredients) && storeIngredients.length > 0
        ? storeIngredients
        : DEFAULT_STORE_INGREDIENTS;
    return {
      id: newId('grp'),
      name: 'วัตถุดิบ',
      type: 'single',
      required: true,
      choices: list.map((ing) => ({
        id: newId('ch'),
        name: String(ing.name || '').trim() || 'หมู',
        price_delta: Number(ing.price_delta) || 0,
      })),
    };
  }

  if (presetKey === 'portion') {
    return {
      id: newId('grp'),
      name: 'ขนาด',
      type: 'single',
      required: true,
      choices: [
        { id: newId('ch'), name: 'ธรรมดา', price_delta: 0 },
        { id: newId('ch'), name: 'พิเศษ', price_delta: 10 },
      ],
    };
  }

  if (presetKey === 'dining') {
    return {
      id: newId('grp'),
      name: 'รูปแบบการทาน',
      type: 'single',
      required: true,
      choices: [
        { id: newId('ch'), name: 'ทานที่ร้าน', price_delta: 0 },
        { id: newId('ch'), name: 'สั่งกลับบ้าน', price_delta: 0 },
      ],
    };
  }

  if (presetKey === 'drink_size') {
    return {
      id: newId('grp'),
      name: 'ขนาดแก้ว',
      type: 'single',
      required: true,
      choices: [
        { id: newId('ch'), name: 'M', price_delta: 0 },
        { id: newId('ch'), name: 'L', price_delta: 10 },
      ],
    };
  }

  return null;
}

export function normalizeDiningOptionGroups(existingGroups = []) {
  if (!Array.isArray(existingGroups)) return [];
  return existingGroups.map((g) => {
    if (!g || !Array.isArray(g.choices)) return g;
    const gName = String(g.name || '');
    const isDining =
      g.id === 'grp_dining' ||
      gName.includes('รูปแบบการทาน') ||
      g.choices.some((ch) => String(ch?.name || '').trim() === 'ทานนี่');
    if (!isDining) return g;
    return {
      ...g,
      choices: g.choices.map((ch) => {
        const n = String(ch?.name || '').trim();
        if (n === 'ทานนี่') return { ...ch, name: 'ทานที่ร้าน' };
        if (n === 'กลับบ้าน') return { ...ch, name: 'สั่งกลับบ้าน' };
        return ch;
      }),
    };
  });
}

export function applyDefaultCategoryOptionGroups(category, existingGroups = []) {
  const groups = normalizeDiningOptionGroups(existingGroups);
  const lowerNames = groups.map((g) => String(g?.name || '').toLowerCase());

  const hasPortion = lowerNames.some(
    (n) => n.includes('ขนาด') || n.includes('ธรรมดา') || n.includes('พิเศษ') || n.includes('size')
  );
  const hasDining = lowerNames.some(
    (n) => n.includes('ทานที่ร้าน') || n.includes('ทานนี่') || n.includes('กลับบ้าน') || n.includes('รูปแบบ')
  );

  if (category === 'อาหารจานหลัก') {
    if (!hasPortion) {
      groups.push(createPresetGroup('portion'));
    }
    if (!hasDining) {
      groups.push(createPresetGroup('dining'));
    }
  } else if (category === 'เครื่องดื่ม') {
    if (!hasPortion) {
      groups.push(createPresetGroup('drink_size'));
    }
  }

  return groups;
}

export default function OptionGroupsEditor({
  groups = [],
  onChange,
  storeIngredients = DEFAULT_STORE_INGREDIENTS,
  category = 'อาหารจานหลัก',
}) {
  const safeGroups = Array.isArray(groups) ? groups : [];

  const handleAddGroup = () => {
    onChange([
      ...safeGroups,
      {
        id: newId('grp'),
        name: '',
        type: 'single',
        required: true,
        choices: [{ id: newId('ch'), name: '', price_delta: 0 }],
      },
    ]);
  };

  const hasPresetGroup = (presetKey) => {
    const preset = createPresetGroup(presetKey, storeIngredients);
    if (!preset) return false;
    return safeGroups.some((g) => String(g.name || '').trim() === preset.name);
  };

  const handleTogglePreset = (presetKey) => {
    const preset = createPresetGroup(presetKey, storeIngredients);
    if (!preset) return;
    const alreadyExists = safeGroups.some(
      (g) => String(g.name || '').trim() === preset.name
    );
    if (alreadyExists) {
      // กดซ้ำเพื่อเอาออกได้ทันทีใน 1 คลิก
      onChange(
        safeGroups.filter((g) => String(g.name || '').trim() !== preset.name)
      );
      return;
    }
    onChange([...safeGroups, preset]);
  };

  const handleRemoveGroup = (grpId) => {
    onChange(safeGroups.filter((g) => g.id !== grpId));
  };

  const handleUpdateGroup = (grpId, patch) => {
    onChange(safeGroups.map((g) => (g.id === grpId ? { ...g, ...patch } : g)));
  };

  const handleAddChoice = (grpId) => {
    onChange(
      safeGroups.map((g) =>
        g.id === grpId
          ? {
              ...g,
              choices: [
                ...(g.choices || []),
                { id: newId('ch'), name: '', price_delta: 0 },
              ],
            }
          : g
      )
    );
  };

  const handleRemoveChoice = (grpId, chId) => {
    onChange(
      safeGroups.map((g) =>
        g.id === grpId
          ? { ...g, choices: (g.choices || []).filter((c) => c.id !== chId) }
          : g
      )
    );
  };

  const handleUpdateChoice = (grpId, chId, patch) => {
    onChange(
      safeGroups.map((g) =>
        g.id === grpId
          ? {
              ...g,
              choices: (g.choices || []).map((c) =>
                c.id === chId ? { ...c, ...patch } : c
              ),
            }
          : g
      )
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.sectionTitle}>ตัวเลือกเสริม ({safeGroups.length})</Text>
        <TouchableOpacity style={styles.addGroupBtn} onPress={handleAddGroup} activeOpacity={0.8}>
          <Icon name="add-circle-outline" size={16} color={colors.primary} />
          <Text style={styles.addGroupText}>สร้างกลุ่มเอง</Text>
        </TouchableOpacity>
      </View>

      {/* ปุ่มเทมเพลตลัด 1 คลิก (กดเพิ่ม / กดซ้ำเพื่อเอาออก) */}
      <View style={styles.presetSection}>
        <Text style={styles.presetLabel}>เลือก/เอาออกกลุ่มยอดนิยมใน 1 คลิก (กดซ้ำเพื่อเอาออก):</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={styles.presetRow}>
            {[
              { key: 'ingredients', label: 'วัตถุดิบของร้าน', icon: 'restaurant-outline' },
              ...(category === 'เครื่องดื่ม'
                ? [{ key: 'drink_size', label: 'ขนาดแก้ว (M / L)', icon: 'cafe-outline' }]
                : [{ key: 'portion', label: 'ธรรมดา / พิเศษ', icon: 'resize-outline' }]),
              { key: 'dining', label: 'ทานที่ร้าน / สั่งกลับบ้าน', icon: 'bag-handle-outline' },
              ...(category !== 'เครื่องดื่ม'
                ? [{ key: 'drink_size', label: 'ขนาดแก้ว (M / L)', icon: 'cafe-outline' }]
                : []),
            ].map((p) => {
              const active = hasPresetGroup(p.key);
              return (
                <TouchableOpacity
                  key={p.key}
                  style={[styles.presetPill, active && styles.presetPillActive]}
                  onPress={() => handleTogglePreset(p.key)}
                  activeOpacity={0.8}
                >
                  <Icon
                    name={active ? 'checkmark-circle' : p.icon}
                    size={14}
                    color={active ? '#FFFFFF' : colors.primaryDark}
                  />
                  <Text style={[styles.presetPillText, active && styles.presetPillTextActive]}>
                    {active ? p.label : `+ ${p.label}`}
                  </Text>
                  {active ? (
                    <Icon name="close-circle" size={14} color="#FFFFFF" />
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>
      </View>

      {safeGroups.length === 0 ? (
        <Text style={styles.emptyHint}>
          ยังไม่มีตัวเลือกเสริม — กดปุ่มเทมเพลตลัดด้านบนเพื่อเพิ่มใน 1 คลิก หรือกด "สร้างกลุ่มเอง"
        </Text>
      ) : (
        safeGroups.map((grp, idx) => (
          <View key={grp.id || idx} style={styles.groupCard}>
            {/* ส่วนที่ 1: ชื่อกลุ่มตัวเลือก */}
            <View style={styles.groupLabelRow}>
              <Text style={styles.fieldSectionLabel}>ชื่อกลุ่มตัวเลือก</Text>
              <TouchableOpacity
                onPress={() => handleRemoveGroup(grp.id)}
                style={styles.deleteGroupPill}
                activeOpacity={0.8}
              >
                <Icon name="trash-outline" size={13} color={colors.danger} />
                <Text style={styles.deleteGroupPillText}>ลบกลุ่ม</Text>
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.groupNameInput}
              value={grp.name}
              onChangeText={(text) => handleUpdateGroup(grp.id, { name: text })}
              placeholder="เช่น วัตถุดิบ, ขนาด, ระดับความหวาน"
              placeholderTextColor={colors.textFaint}
            />

            {/* ส่วนที่ 2: วิธีให้ลูกค้าเลือก */}
            <Text style={styles.subFieldLabel}>วิธีให้ลูกค้าเลือก</Text>
            <View style={styles.togglesRow}>
              <TouchableOpacity
                style={[styles.pillBtn, grp.type !== 'multiple' && styles.pillBtnActive]}
                onPress={() => handleUpdateGroup(grp.id, { type: 'single' })}
              >
                <Text
                  style={[styles.pillText, grp.type !== 'multiple' && styles.pillTextActive]}
                >
                  เลือกได้ 1 อย่าง
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.pillBtn, grp.type === 'multiple' && styles.pillBtnActive]}
                onPress={() => handleUpdateGroup(grp.id, { type: 'multiple' })}
              >
                <Text
                  style={[styles.pillText, grp.type === 'multiple' && styles.pillTextActive]}
                >
                  เลือกได้หลายอย่าง
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.pillBtn, grp.required && styles.pillBtnWarn]}
                onPress={() => handleUpdateGroup(grp.id, { required: !grp.required })}
              >
                <Text style={[styles.pillText, grp.required && styles.pillTextWarn]}>
                  {grp.required ? 'บังคับเลือก' : 'ไม่บังคับ'}
                </Text>
              </TouchableOpacity>
            </View>

            {/* ส่วนที่ 3: รายการตัวเลือกย่อย */}
            <View style={styles.choicesSectionDivider}>
              <View style={styles.choicesColHeader}>
                <Text style={styles.subFieldLabel}>
                  ตัวเลือกย่อย ({(grp.choices || []).length})
                </Text>
                <Text style={styles.priceColLabel}>ราคาบวกเพิ่ม</Text>
              </View>

              {(grp.choices || []).map((ch, cIdx) => (
                <View key={ch.id || cIdx} style={styles.choiceRow}>
                  <Text style={styles.choiceIdxText}>{cIdx + 1}.</Text>
                  <TextInput
                    style={styles.choiceNameInput}
                    value={ch.name}
                    onChangeText={(text) => handleUpdateChoice(grp.id, ch.id, { name: text })}
                    placeholder="ชื่อตัวเลือก เช่น ธรรมดา, พิเศษ"
                    placeholderTextColor={colors.textFaint}
                  />
                  <View style={styles.deltaBox}>
                    <Text style={styles.deltaPrefix}>+฿</Text>
                    <TextInput
                      style={styles.deltaInput}
                      value={String(ch.price_delta ?? 0)}
                      onChangeText={(text) => {
                        const clean = text.replace(/[^0-9.]/g, '');
                        handleUpdateChoice(grp.id, ch.id, {
                          price_delta: clean === '' ? 0 : Math.max(0, Number(clean) || 0),
                        });
                      }}
                      keyboardType="numeric"
                      placeholder="0"
                    />
                  </View>
                  <TouchableOpacity
                    onPress={() => handleRemoveChoice(grp.id, ch.id)}
                    style={styles.deleteChoiceBtn}
                  >
                    <Icon name="close-circle-outline" size={18} color={colors.danger} />
                  </TouchableOpacity>
                </View>
              ))}

              <TouchableOpacity
                style={styles.addChoiceBtn}
                onPress={() => handleAddChoice(grp.id)}
                activeOpacity={0.75}
              >
                <Icon name="add" size={14} color={colors.primary} />
                <Text style={styles.addChoiceText}>เพิ่มตัวเลือกย่อย</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: 12,
    marginBottom: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  addGroupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  addGroupText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  presetSection: {
    marginBottom: 10,
  },
  presetLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textMuted,
    marginBottom: 6,
  },
  presetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingBottom: 2,
  },
  presetPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  presetPillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  presetPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  presetPillTextActive: {
    color: '#FFFFFF',
  },
  emptyHint: {
    fontSize: 12,
    color: colors.textMuted,
    backgroundColor: colors.surfaceSubtle,
    padding: 10,
    borderRadius: 10,
  },
  groupCard: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: 10,
  },
  groupLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 5,
  },
  fieldSectionLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  subFieldLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 5,
  },
  deleteGroupPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  deleteGroupPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.danger,
  },
  groupNameInput: {
    width: '100%',
    minWidth: 0,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: colors.primaryBorder,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 10,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  choicesSectionDivider: {
    marginTop: 4,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  choicesColHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 28,
    marginBottom: 2,
  },
  priceColLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textMuted,
  },
  choiceIdxText: {
    width: 18,
    fontSize: 12,
    fontWeight: '700',
    color: colors.textMuted,
    textAlign: 'center',
  },
  togglesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  pillBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#FFFFFF',
  },
  pillBtnActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  pillBtnWarn: {
    borderColor: colors.warning,
    backgroundColor: colors.warningSoft,
  },
  pillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  pillTextActive: {
    color: colors.primaryDark,
  },
  pillTextWarn: {
    color: colors.warning,
  },
  choiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  choiceNameInput: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
    fontSize: 13,
    color: colors.textPrimary,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  deltaBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 8,
    width: 82,
    overflow: 'hidden',
  },
  deltaPrefix: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textMuted,
    marginRight: 2,
  },
  deltaInput: {
    flex: 1,
    minWidth: 0,
    width: '100%',
    paddingVertical: 6,
    fontSize: 13,
    color: colors.textPrimary,
    textAlign: 'right',
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  deleteChoiceBtn: {
    padding: 4,
  },
  addChoiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.primary,
    marginTop: 2,
  },
  addChoiceText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primaryDark,
  },
});
