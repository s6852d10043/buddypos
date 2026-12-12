// src/components/MenuOptionPickerModal.js
import React, { useState, useEffect, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Image,
} from 'react-native';
import Icon from '../theme/Icon';
import { colors, radius, shadow } from '../theme';
import { showAppAlert } from './AppDialogHost';

export function buildOptionsKey(menuId, selectedOptions = []) {
  if (!selectedOptions || selectedOptions.length === 0) {
    return String(menuId);
  }
  const ids = selectedOptions
    .map((o) => `${o.groupId || o.groupName}:${o.choiceId || o.choiceName}`)
    .sort()
    .join('|');
  return `${menuId}__${ids}`;
}

export function formatMenuDisplayName(baseName, selectedOptions = []) {
  if (!selectedOptions || selectedOptions.length === 0) return baseName;
  const labels = selectedOptions.map((o) => o.choiceName).filter(Boolean);
  return labels.length > 0 ? `${baseName} (${labels.join(', ')})` : baseName;
}

export default function MenuOptionPickerModal({
  visible,
  menuItem,
  onClose,
  onConfirm,
  maxQuantity = null,
}) {
  const optionGroups = useMemo(
    () => (Array.isArray(menuItem?.option_groups) ? menuItem.option_groups : []),
    [menuItem]
  );

  // map: { [groupId]: string[] (array of choice ids) }
  const [selections, setSelections] = useState({});
  const [quantity, setQuantity] = useState(1);

  useEffect(() => {
    if (!visible || !menuItem) return;
    const init = {};
    optionGroups.forEach((grp) => {
      const choices = Array.isArray(grp.choices) ? grp.choices : [];
      if (grp.type !== 'multiple' && grp.required && choices.length > 0) {
        init[grp.id] = [choices[0].id];
      } else {
        init[grp.id] = [];
      }
    });
    setSelections(init);
    setQuantity(1);
  }, [visible, menuItem, optionGroups]);

  const selectedOptions = useMemo(() => {
    const list = [];
    optionGroups.forEach((grp) => {
      const pickedIds = selections[grp.id] || [];
      const choices = Array.isArray(grp.choices) ? grp.choices : [];
      choices.forEach((ch) => {
        if (pickedIds.includes(ch.id)) {
          list.push({
            groupId: grp.id,
            groupName: grp.name,
            choiceId: ch.id,
            choiceName: ch.name,
            priceDelta: Math.max(0, Number(ch.price_delta) || 0),
          });
        }
      });
    });
    return list;
  }, [optionGroups, selections]);

  const safeMaxQty =
    typeof maxQuantity === 'number' && Number.isFinite(maxQuantity) && maxQuantity > 0
      ? Math.floor(maxQuantity)
      : null;
  const isAtMaxQty = safeMaxQty !== null && quantity >= safeMaxQty;
  const isAtMinQty = quantity <= 1;

  const basePrice = Math.max(0, Number(menuItem?.price) || 0);
  const extraPrice = selectedOptions.reduce(
    (sum, o) => sum + Math.max(0, Number(o.priceDelta) || 0),
    0
  );
  const unitPrice = Math.max(0, basePrice + extraPrice);
  const safeQuantity = safeMaxQty !== null
    ? Math.min(safeMaxQty, Math.max(1, quantity))
    : Math.max(1, quantity);
  const totalPrice = unitPrice * safeQuantity;

  const toggleChoice = (grp, choiceId) => {
    setSelections((prev) => {
      const current = prev[grp.id] || [];
      if (grp.type === 'multiple') {
        const exists = current.includes(choiceId);
        return {
          ...prev,
          [grp.id]: exists ? current.filter((id) => id !== choiceId) : [...current, choiceId],
        };
      }
      if (!grp.required && current.includes(choiceId)) {
        return { ...prev, [grp.id]: [] };
      }
      return { ...prev, [grp.id]: [choiceId] };
    });
  };

  const handleConfirm = () => {
    for (const grp of optionGroups) {
      if (grp.required && (!selections[grp.id] || selections[grp.id].length === 0)) {
        showAppAlert('กรุณาเลือกตัวเลือก', `กรุณาเลือก "${grp.name}" ก่อนเพิ่มลงรายการ`);
        return;
      }
    }
    onConfirm?.({
      menuItem,
      quantity: safeQuantity,
      selectedOptions,
      unitPrice,
      displayName: formatMenuDisplayName(menuItem?.name || '', selectedOptions),
      optionsKey: buildOptionsKey(menuItem?.id, selectedOptions),
    });
  };

  if (!menuItem) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              {menuItem.image_url ? (
                <Image source={{ uri: menuItem.image_url }} style={styles.thumb} />
              ) : (
                <View style={styles.thumbPlaceholder}>
                  <Icon name="restaurant-outline" size={22} color={colors.primary} />
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={styles.title} numberOfLines={2}>
                  {menuItem.name}
                </Text>
                <Text style={styles.basePrice}>ราคาเริ่มต้น ฿{basePrice.toLocaleString()}</Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
              <Icon name="close" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {/* Option Groups (Pill / Card Layout — 3-second Ordering) */}
          <ScrollView style={styles.body} contentContainerStyle={{ paddingBottom: 14 }}>
            {optionGroups.map((grp) => {
              const picked = selections[grp.id] || [];
              const isMulti = grp.type === 'multiple';
              const choices = Array.isArray(grp.choices) ? grp.choices : [];
              const isTwoOptionSplit = !isMulti && choices.length === 2;

              return (
                <View key={grp.id} style={styles.groupBox}>
                  <View style={styles.groupHeader}>
                    <Text style={styles.groupTitle}>{grp.name}</Text>
                    <View style={styles.badgeRow}>
                      <Text style={styles.typeBadge}>
                        {isMulti ? 'เลือกได้หลายอย่าง' : 'เลือกได้ 1 อย่าง'}
                      </Text>
                      {grp.required ? <Text style={styles.reqBadge}>จำเป็น</Text> : null}
                    </View>
                  </View>

                  <View style={styles.pillGrid}>
                    {choices.map((ch) => {
                      const active = picked.includes(ch.id);
                      const delta = Math.max(0, Number(ch.price_delta) || 0);
                      return (
                        <TouchableOpacity
                          key={ch.id}
                          style={[
                            styles.pillCard,
                            isTwoOptionSplit && styles.pillCardHalf,
                            active && styles.pillCardActive,
                          ]}
                          onPress={() => toggleChoice(grp, ch.id)}
                          activeOpacity={0.8}
                        >
                          <View style={styles.pillInner}>
                            {active ? (
                              <Icon name="checkmark-circle" size={16} color="#FFFFFF" />
                            ) : isMulti ? (
                              <Icon name="add-circle-outline" size={16} color={colors.textMuted} />
                            ) : null}
                            <Text
                              style={[styles.pillName, active && styles.pillNameActive]}
                              numberOfLines={1}
                            >
                              {ch.name}
                            </Text>
                            {delta > 0 ? (
                              <Text style={[styles.pillDelta, active && styles.pillDeltaActive]}>
                                +฿{delta}
                              </Text>
                            ) : null}
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              );
            })}
          </ScrollView>

          {/* Footer */}
          <View style={styles.footer}>
            <View style={styles.qtyRow}>
              <TouchableOpacity
                style={[styles.qtyBtn, isAtMinQty && styles.qtyBtnDisabled]}
                disabled={isAtMinQty}
                onPress={() => setQuantity((q) => Math.max(1, q - 1))}
              >
                <Icon name="remove" size={18} color={isAtMinQty ? colors.textFaint : colors.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.qtyText}>{safeQuantity}</Text>
              <TouchableOpacity
                style={[styles.qtyBtn, isAtMaxQty && styles.qtyBtnDisabled]}
                disabled={isAtMaxQty}
                onPress={() =>
                  setQuantity((q) => (safeMaxQty !== null ? Math.min(safeMaxQty, q + 1) : q + 1))
                }
              >
                <Icon name="add" size={18} color={isAtMaxQty ? colors.textFaint : colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity style={styles.confirmBtn} onPress={handleConfirm} activeOpacity={0.85}>
              <Text style={styles.confirmBtnText}>
                เพิ่มลงรายการ • ฿{totalPrice.toLocaleString()}
              </Text>
            </TouchableOpacity>
          </View>
          {isAtMaxQty && (
            <View style={styles.maxQtyBanner}>
              <Icon name="information-circle-outline" size={14} color={colors.warning} />
              <Text style={styles.maxQtyBannerText}>
                สั่งได้สูงสุด {safeMaxQty} รายการต่อเมนูนี้
              </Text>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  card: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '86%',
    backgroundColor: '#FFFFFF',
    borderRadius: radius.xl,
    overflow: 'hidden',
    ...shadow.raised,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 12,
  },
  thumb: {
    width: 52,
    height: 52,
    borderRadius: 12,
  },
  thumbPlaceholder: {
    width: 52,
    height: 52,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    fontSize: 16.5,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  basePrice: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
    borderRadius: 20,
    backgroundColor: colors.surfaceSubtle,
    marginLeft: 8,
  },
  body: {
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  groupBox: {
    marginBottom: 18,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  groupTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  typeBadge: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  reqBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.warning,
    backgroundColor: colors.warningSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  pillGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pillCard: {
    minWidth: '30%',
    flexGrow: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillCardHalf: {
    minWidth: '46%',
  },
  pillCardActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
    ...shadow.sm,
  },
  pillInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  pillName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  pillNameActive: {
    color: '#FFFFFF',
  },
  pillDelta: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  pillDeltaActive: {
    color: '#ECFDF5',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    backgroundColor: '#FFFFFF',
  },
  qtyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  qtyBtn: {
    width: 34,
    height: 34,
    justifyContent: 'center',
    alignItems: 'center',
  },
  qtyBtnDisabled: {
    opacity: 0.45,
  },
  maxQtyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: '#FFFBEB',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderTopWidth: 1,
    borderTopColor: '#FDE68A',
  },
  maxQtyBannerText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B45309',
  },
  qtyText: {
    fontSize: 15.5,
    fontWeight: '700',
    color: colors.textPrimary,
    minWidth: 28,
    textAlign: 'center',
  },
  confirmBtn: {
    flex: 1,
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.sm,
  },
  confirmBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
