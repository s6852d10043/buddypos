// src/components/AppDialogHost.js
import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
  TextInput,
  Platform,
} from 'react-native';
import Icon from '../theme/Icon';
import { colors, shadow } from '../theme';

let activeListener = null;

const resolveTone = (title = '', explicitType) => {
  if (explicitType) return explicitType;
  const t = String(title);
  if (
    t.includes('สำเร็จ') &&
    !t.includes('ไม่สำเร็จ') &&
    !t.includes('ผิดพลาด')
  ) {
    return 'success';
  }
  if (
    t.includes('ผิดพลาด') ||
    t.includes('ไม่สำเร็จ') ||
    t.includes('ไม่ถูกต้อง') ||
    t.includes('ไม่สามารถ') ||
    t.includes('ไม่ตรงกัน') ||
    t.includes('สั้นเกินไป') ||
    t.includes('ถูกระงับ') ||
    t.includes('Error')
  ) {
    return 'error';
  }
  if (
    t.includes('คำเตือน') ||
    t.includes('รอการอนุมัติ') ||
    t.includes('ซ้ำ') ||
    t.includes('กรุณา') ||
    t.includes('ระงับ') ||
    t.includes('เปลี่ยนใหม่')
  ) {
    return 'warning';
  }
  return 'info';
};

export function showAppAlert(title, message, options = {}) {
  const payload = {
    mode: 'alert',
    title: title || 'แจ้งเตือน',
    message: message || '',
    tone: resolveTone(title, options.type),
    confirmLabel: options.confirmLabel || 'ตกลง',
    onConfirm: options.onPress || options.onConfirm || null,
  };
  if (activeListener) {
    activeListener(payload);
  }
}

export function showAppConfirm(title, message, onConfirm, options = {}) {
  const isDeleteAction =
    options.requireDeleteWord ??
    (String(title || '').includes('ลบ') || String(options.confirmLabel || '').includes('ลบ'));
  const isDanger = options.tone === 'danger' || isDeleteAction;
  const payload = {
    mode: 'confirm',
    title: title || 'ยืนยันการทำรายการ',
    message: message || '',
    tone: options.tone || (isDanger ? 'danger' : 'warning'),
    confirmLabel: options.confirmLabel || (isDanger ? 'ยืนยันการลบ' : 'ยืนยัน'),
    cancelLabel: options.cancelLabel || 'ยกเลิก',
    confirmColor: options.confirmColor || null,
    confirmIcon: options.confirmIcon || null,
    requireDeleteWord: Boolean(isDeleteAction),
    onConfirm: onConfirm || null,
  };
  if (activeListener) {
    activeListener(payload);
  }
}

export default function AppDialogHost() {
  const [dialog, setDialog] = useState(null);
  const [processing, setProcessing] = useState(false);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');

  useEffect(() => {
    activeListener = (nextDialog) => {
      setProcessing(false);
      setDeleteConfirmInput('');
      setDialog(nextDialog);
    };
    return () => {
      activeListener = null;
    };
  }, []);

  if (!dialog) return null;

  const isConfirm = dialog.mode === 'confirm';
  const tone = dialog.tone || 'info';

  const iconBg =
    tone === 'success'
      ? colors.successSoft
      : tone === 'error' || tone === 'danger'
      ? colors.dangerSoft
      : tone === 'warning'
      ? colors.warningSoft
      : colors.infoSoft;

  const iconColor =
    tone === 'success'
      ? colors.success
      : tone === 'error' || tone === 'danger'
      ? colors.danger
      : tone === 'warning'
      ? '#D97706'
      : colors.info;

  const iconName =
    tone === 'success'
      ? 'checkmark-circle'
      : tone === 'danger'
      ? 'trash-outline'
      : tone === 'error'
      ? 'close-circle'
      : tone === 'warning'
      ? 'alert-circle'
      : 'information-circle';

  const confirmBg =
    dialog.confirmColor ||
    (tone === 'danger'
      ? colors.danger
      : tone === 'warning'
      ? '#D97706'
      : colors.primary);

  const needsDeleteWord = Boolean(isConfirm && dialog.requireDeleteWord);
  const isDeleteWordValid =
    !needsDeleteWord || deleteConfirmInput.trim().toLowerCase() === 'delete';

  const handleClose = () => {
    if (processing) return;
    setDeleteConfirmInput('');
    setDialog(null);
  };

  const handleConfirm = async () => {
    if (processing || !isDeleteWordValid) return;
    const cb = dialog.onConfirm;
    if (!cb) {
      setDeleteConfirmInput('');
      setDialog(null);
      return;
    }
    setProcessing(true);
    try {
      setDeleteConfirmInput('');
      setDialog(null);
      await cb();
    } finally {
      setProcessing(false);
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={handleClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={[styles.iconCircle, { backgroundColor: iconBg }]}>
            <Icon name={iconName} size={28} color={iconColor} />
          </View>

          <Text style={styles.title}>{dialog.title}</Text>
          {dialog.message ? (
            <Text style={styles.message}>{dialog.message}</Text>
          ) : null}

          {needsDeleteWord ? (
            <View style={styles.deleteInputWrap}>
              <Text style={styles.deleteInputLabel}>
                พิมพ์คำว่า <Text style={styles.deleteWordHighlight}>delete</Text> เพื่อยืนยันการลบ
              </Text>
              <TextInput
                style={[
                  styles.deleteInput,
                  isDeleteWordValid && styles.deleteInputMatched,
                ]}
                value={deleteConfirmInput}
                onChangeText={setDeleteConfirmInput}
                placeholder="พิมพ์ delete"
                placeholderTextColor={colors.textFaint}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>
          ) : null}

          {isConfirm ? (
            <View style={styles.actionRow}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={handleClose}
                disabled={processing}
                activeOpacity={0.85}
              >
                <Text style={styles.cancelBtnText}>{dialog.cancelLabel}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.confirmBtn,
                  { backgroundColor: confirmBg },
                  (!isDeleteWordValid || processing) && { opacity: 0.45 },
                ]}
                onPress={handleConfirm}
                disabled={processing || !isDeleteWordValid}
                activeOpacity={0.85}
              >
                {processing ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    {dialog.confirmIcon ? (
                      <Icon name={dialog.confirmIcon} size={16} color="#FFFFFF" />
                    ) : null}
                    <Text style={styles.confirmBtnText} numberOfLines={1}>
                      {dialog.confirmLabel}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.singleBtn, { backgroundColor: colors.primary }]}
              onPress={handleConfirm}
              activeOpacity={0.85}
            >
              <Text style={styles.confirmBtnText}>{dialog.confirmLabel}</Text>
            </TouchableOpacity>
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
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 370,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.raised,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
    marginBottom: 6,
  },
  message: {
    fontSize: 13.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 4,
  },
  deleteInputWrap: {
    width: '100%',
    marginTop: 12,
    marginBottom: 4,
  },
  deleteInputLabel: {
    fontSize: 12.5,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 6,
  },
  deleteWordHighlight: {
    fontWeight: '800',
    color: colors.danger,
  },
  deleteInput: {
    width: '100%',
    borderWidth: 1.5,
    borderColor: '#FECDD3',
    backgroundColor: '#FFF1F2',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  deleteInputMatched: {
    borderColor: colors.danger,
    backgroundColor: '#FFFFFF',
  },
  actionRow: {
    width: '100%',
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
  },
  cancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  confirmBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  confirmBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  singleBtn: {
    width: '100%',
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 18,
  },
});
