// src/components/SupportChatModal.js
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  Modal,
  TextInput,
  ScrollView,
  ActivityIndicator,
  Platform,
  KeyboardAvoidingView,
  useWindowDimensions,
} from 'react-native';
import { supabase } from '../lib/supabase';
import Icon from '../theme/Icon';
import { colors, spacing, radius, fontSize, shadow } from '../theme';
import { showAppAlert } from './AppDialogHost';

const formatChatTime = (iso) => {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
};

export default function SupportChatModal({
  visible,
  onClose,
  senderRole = 'owner', // 'owner' | 'staff'
  restaurantId = null,
  staffToken = null,
  staffAccountId = null,
  storeName = '',
}) {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const isMobile = winWidth < 560;

  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [thread, setThread] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');

  const scrollRef = useRef(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadThread = useCallback(
    async (silent = false) => {
      if (!visible) return;
      try {
        if (!silent && isMountedRef.current) setLoading(true);
        const { data, error } = await supabase.rpc('get_or_create_support_thread', {
          p_sender_role: senderRole,
          p_restaurant_id: restaurantId || null,
          p_staff_token: staffToken || null,
          p_staff_account_id: staffAccountId || null,
        });
        if (error) throw error;
        if (!data?.ok) {
          if (!silent && isMountedRef.current) {
            showAppAlert('ไม่สามารถเปิดแชทได้', data?.error || 'กรุณาลองใหม่อีกครั้ง', {
              type: 'error',
            });
          }
          return;
        }
        if (isMountedRef.current) {
          setThread(data.thread || null);
          setMessages(Array.isArray(data.messages) ? data.messages : []);
        }
      } catch (err) {
        if (!silent && isMountedRef.current) {
          showAppAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถโหลดข้อความแชทได้', {
            type: 'error',
          });
        }
      } finally {
        if (!silent && isMountedRef.current) setLoading(false);
      }
    },
    [visible, senderRole, restaurantId, staffToken, staffAccountId]
  );

  useEffect(() => {
    if (!visible) {
      setDraft('');
      return;
    }
    loadThread(false);

    // Poll ทุก 4 วินาทีระหว่างเปิดหน้าต่างแชท (รองรับทั้ง Owner และ Staff ที่ใช้ anon)
    const timer = setInterval(() => {
      loadThread(true);
    }, 4000);

    return () => clearInterval(timer);
  }, [visible, loadThread]);

  // Realtime subscription เพิ่มความไวสำหรับฝั่ง Owner ที่ล็อกอินผ่าน Supabase Auth
  useEffect(() => {
    if (!visible || !thread?.id || senderRole !== 'owner') return;
    const ch = supabase
      .channel(`support-chat-${thread.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'support_chat_messages',
          filter: `thread_id=eq.${thread.id}`,
        },
        () => {
          loadThread(true);
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [visible, thread?.id, senderRole, loadThread]);

  useEffect(() => {
    if (visible && messages.length > 0) {
      setTimeout(() => {
        scrollRef.current?.scrollToEnd({ animated: true });
      }, 80);
    }
  }, [visible, messages.length]);

  const handleSend = async () => {
    const clean = draft.trim();
    if (!clean || sending) return;
    try {
      setSending(true);
      const { data, error } = await supabase.rpc('send_support_message', {
        p_sender_role: senderRole,
        p_body: clean,
        p_restaurant_id: restaurantId || null,
        p_staff_token: staffToken || null,
        p_staff_account_id: staffAccountId || null,
      });
      if (error) throw error;
      if (!data?.ok) {
        showAppAlert('ส่งข้อความไม่สำเร็จ', data?.error || 'กรุณาลองใหม่อีกครั้ง', {
          type: 'error',
        });
        return;
      }
      if (isMountedRef.current) {
        setDraft('');
        if (data.message) {
          setMessages((prev) => {
            if (prev.some((m) => m.id === data.message.id)) return prev;
            return [...prev, data.message];
          });
        } else {
          await loadThread(true);
        }
      }
    } catch (err) {
      if (isMountedRef.current) {
        showAppAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถส่งข้อความได้', {
          type: 'error',
        });
      }
    } finally {
      if (isMountedRef.current) setSending(false);
    }
  };

  if (!visible) return null;

  const displayStore = storeName || thread?.store_name || '';
  const roleLabel = senderRole === 'staff' ? 'พนักงาน' : 'เจ้าของร้าน';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          style={[
            styles.card,
            isMobile && {
              maxWidth: '100%',
              height: Math.min(winHeight * 0.86, 620),
              borderRadius: 18,
            },
          ]}
        >
          {/* Sticky Header */}
          <View style={styles.header}>
            <View style={styles.headerIconBox}>
              <Icon name="chatbubble-ellipses" size={20} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                แชทกับผู้ดูแลระบบ (Admin)
              </Text>
              <Text style={styles.headerSub} numberOfLines={1}>
                {roleLabel}
                {displayStore ? ` • ร้าน ${displayStore}` : ''}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={onClose}
              activeOpacity={0.75}
            >
              <Icon name="close" size={16} color={colors.textSecondary} />
              <Text style={styles.closeBtnText}>ปิด</Text>
            </TouchableOpacity>
          </View>

          {/* Message List */}
          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={styles.loadingText}>กำลังเปิดห้องแชท...</Text>
            </View>
          ) : (
            <ScrollView
              ref={scrollRef}
              style={styles.messagesScroll}
              contentContainerStyle={styles.messagesContent}
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
            >
              {messages.length === 0 ? (
                <View style={styles.emptyBox}>
                  <View style={styles.emptyIconCircle}>
                    <Icon name="chatbubbles-outline" size={32} color={colors.primary} />
                  </View>
                  <Text style={styles.emptyTitle}>เริ่มคุยกับผู้ดูแลระบบได้เลย</Text>
                  <Text style={styles.emptyDesc}>
                    พิมพ์สอบถามปัญหาการใช้งาน ขอปลดระงับร้าน หรือแจ้งเรื่องที่ต้องการให้ช่วยในช่องด้านล่าง แอดมินจะเห็นและตอบกลับในหน้านี้ทันทีครับ
                  </Text>
                </View>
              ) : (
                messages.map((msg) => {
                  const isMine = msg.sender_type !== 'admin';
                  return (
                    <View
                      key={msg.id}
                      style={[
                        styles.bubbleRow,
                        isMine ? styles.bubbleRowMine : styles.bubbleRowAdmin,
                      ]}
                    >
                      <View
                        style={[
                          styles.bubble,
                          isMine ? styles.bubbleMine : styles.bubbleAdmin,
                        ]}
                      >
                        {!isMine && (
                          <Text style={styles.adminSenderLabel}>ผู้ดูแลระบบ (Admin)</Text>
                        )}
                        <Text
                          style={[
                            styles.bubbleText,
                            isMine ? styles.bubbleTextMine : styles.bubbleTextAdmin,
                          ]}
                        >
                          {msg.body}
                        </Text>
                        <Text
                          style={[
                            styles.timeText,
                            isMine ? styles.timeTextMine : styles.timeTextAdmin,
                          ]}
                        >
                          {formatChatTime(msg.created_at)}
                        </Text>
                      </View>
                    </View>
                  );
                })
              )}
            </ScrollView>
          )}

          {/* Sticky Composer Footer */}
          <View style={styles.footer}>
            <TextInput
              style={styles.input}
              placeholder="พิมพ์ข้อความถึงแอดมิน..."
              placeholderTextColor={colors.textFaint}
              value={draft}
              onChangeText={setDraft}
              maxLength={1000}
              multiline
              editable={!sending && !loading}
              onSubmitEditing={Platform.OS === 'web' ? undefined : handleSend}
            />
            <TouchableOpacity
              style={[
                styles.sendBtn,
                (!draft.trim() || sending || loading) && styles.sendBtnDisabled,
              ]}
              onPress={handleSend}
              disabled={!draft.trim() || sending || loading}
              activeOpacity={0.85}
            >
              {sending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Icon name="send" size={16} color="#FFFFFF" />
                  <Text style={styles.sendBtnText}>ส่ง</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  card: {
    width: '100%',
    maxWidth: 500,
    height: 580,
    maxHeight: '88%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    overflow: 'hidden',
    ...shadow.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  headerSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 1,
  },
  closeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  closeBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  messagesScroll: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  messagesContent: {
    padding: 14,
    gap: 10,
    flexGrow: 1,
  },
  emptyBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 6,
    textAlign: 'center',
  },
  emptyDesc: {
    fontSize: 12.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  bubbleRow: {
    flexDirection: 'row',
    width: '100%',
  },
  bubbleRowMine: {
    justifyContent: 'flex-end',
  },
  bubbleRowAdmin: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '82%',
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 16,
  },
  bubbleMine: {
    backgroundColor: colors.primary,
    borderBottomRightRadius: 4,
  },
  bubbleAdmin: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: 4,
  },
  adminSenderLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primaryDark,
    marginBottom: 3,
  },
  bubbleText: {
    fontSize: 14,
    lineHeight: 20,
  },
  bubbleTextMine: {
    color: '#FFFFFF',
  },
  bubbleTextAdmin: {
    color: colors.text,
  },
  timeText: {
    fontSize: 10.5,
    marginTop: 4,
    alignSelf: 'flex-end',
  },
  timeTextMine: {
    color: 'rgba(255, 255, 255, 0.8)',
  },
  timeTextAdmin: {
    color: colors.textFaint,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    padding: 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 100,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.text,
    ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}),
  },
  sendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 42,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: colors.primary,
  },
  sendBtnDisabled: {
    opacity: 0.45,
  },
  sendBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
