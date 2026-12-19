// src/screens/SalesReportScreen.js
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  SafeAreaView,
  StatusBar,
  ScrollView,
  ActivityIndicator,
  Modal,
} from 'react-native';
import { supabase } from '../lib/supabase';
import Icon from '../theme/Icon';
import { colors, spacing, radius, fontSize, shadow } from '../theme';
import { showAppAlert } from '../components/AppDialogHost';

const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];
const THAI_MONTHS_FULL = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];
const THAI_WEEKDAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัส', 'ศุกร์', 'เสาร์'];
const THAI_WEEKDAYS_SHORT = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

// แปลงเวลาใด ๆ เป็นคีย์วันที่ YYYY-MM-DD ตามเวลาประเทศไทย (UTC+7 ตัดยอดทุก 00:00 น.)
function toBangkokDateKey(input) {
  const dt = input ? new Date(input) : new Date();
  if (Number.isNaN(dt.getTime())) return getTodayBangkokKey();
  const bkkMs = dt.getTime() + 7 * 60 * 60 * 1000;
  const bkk = new Date(bkkMs);
  const y = bkk.getUTCFullYear();
  const m = String(bkk.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bkk.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getTodayBangkokKey() {
  const now = new Date();
  const bkk = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const y = bkk.getUTCFullYear();
  const m = String(bkk.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bkk.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

function formatThaiDate(dateKey, withWeekday = true) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const be = y + 543;
  const base = `${d} ${THAI_MONTHS_SHORT[m - 1]} ${be}`;
  return withWeekday ? `${THAI_WEEKDAYS[dt.getUTCDay()]} ${base}` : base;
}

function summarizeDayOrders(ordersForDay = [], archivedRow = null) {
  let revenue = archivedRow ? Number(archivedRow.total_revenue) || 0 : 0;
  let cash = archivedRow ? Number(archivedRow.cash_revenue) || 0 : 0;
  let qr = archivedRow ? Number(archivedRow.promptpay_revenue) || 0 : 0;
  let totalItems = archivedRow ? Number(archivedRow.item_count) || 0 : 0;
  const archivedBills = archivedRow ? Number(archivedRow.order_count) || 0 : 0;
  const menuMap = new Map();

  for (const ord of ordersForDay) {
    const amt = Number(ord.total_amount) || 0;
    revenue += amt;

    const method = String(ord.payment_method || '').toLowerCase();
    if (method === 'cash' || method === 'เงินสด') {
      cash += amt;
    } else {
      qr += amt;
    }

    const items = Array.isArray(ord.items) ? ord.items : [];
    for (const it of items) {
      const qty = Number(it.qty) || 1;
      const lineRev = (Number(it.price) || 0) * qty;
      totalItems += qty;
      const key = String(it.name || 'รายการอาหาร').trim();
      const prev = menuMap.get(key) || { name: key, qty: 0, rev: 0 };
      prev.qty += qty;
      prev.rev += lineRev;
      menuMap.set(key, prev);
    }
  }

  const bills = ordersForDay.length + archivedBills;
  const aov = bills > 0 ? Math.round(revenue / bills) : 0;

  return {
    revenue: Math.round(revenue),
    bills,
    aov,
    totalItems,
    cash: Math.round(cash),
    qr: Math.round(qr),
    hasArchivedSummary: Boolean(archivedRow),
    archivedBills,
    menus: Array.from(menuMap.values()).map((m) => ({ ...m, rev: Math.round(m.rev) })),
  };
}

export default function SalesReportScreen({ store, onBack }) {
  const restaurantId = store?.restaurantId || store?.id;
  const restaurantName = store?.restaurantName || store?.name || 'ร้านค้าของคุณ';

  const todayKey = useMemo(() => getTodayBangkokKey(), []);
  const defaultCompareBKey = useMemo(() => shiftDateKey(getTodayBangkokKey(), -7), []);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [rawOrders, setRawOrders] = useState([]);
  const [archivedSummaries, setArchivedSummaries] = useState([]);
  const [menuItemsMap, setMenuItemsMap] = useState({});

  // โหมดหน้าจอ: 'daily' | 'compare'
  const [viewMode, setViewMode] = useState('daily');
  const [selectedDate, setSelectedDate] = useState(todayKey);
  const [compareDateA, setCompareDateA] = useState(todayKey);
  const [compareDateB, setCompareDateB] = useState(defaultCompareBKey);

  // การเรียงอันดับเมนูในโหมดรายวัน
  const [sortDir, setSortDir] = useState('best'); // 'best' | 'least'
  const [sortMetric, setSortMetric] = useState('qty'); // 'qty' | 'rev'

  // ปฏิทิน Modal
  const [calendarVisible, setCalendarVisible] = useState(false);
  const [calendarTarget, setCalendarTarget] = useState('daily'); // 'daily' | 'compareA' | 'compareB'
  const [calYear, setCalYear] = useState(() => Number(todayKey.split('-')[0]));
  const [calMonth, setCalMonth] = useState(() => Number(todayKey.split('-')[1]) - 1);

  // Modal ดูรายละเอียดบิลย้อนหลังของเจ้าของร้าน
  const [selectedBillDetail, setSelectedBillDetail] = useState(null);

  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (restaurantId) {
      fetchSalesData();
    }
  }, [restaurantId]);

  const fetchSalesData = async (isManualRefresh = false) => {
    try {
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);

      const fetchAllPaidOrders = async () => {
        const PAGE_SIZE = 1000;
        const MAX_PAGES = 10;
        let allRows = [];
        for (let page = 0; page < MAX_PAGES; page++) {
          const from = page * PAGE_SIZE;
          const to = from + PAGE_SIZE - 1;
          const { data, error } = await supabase
            .from('orders')
            .select(`
              id,
              restaurant_id,
              table_id,
              order_type,
              queue_label,
              subtotal,
              service_charge_amount,
              vat_amount,
              discount_amount,
              total_amount,
              payment_amount,
              change_amount,
              status,
              created_at,
              paid_at,
              payment_method,
              customer_name,
              customer_phone,
              notes,
              order_items (
                id,
                quantity,
                price_per_item,
                notes,
                status,
                menu_item_id,
                item_name,
                category
              )
            `)
            .eq('restaurant_id', restaurantId)
            .eq('status', 'paid')
            .order('created_at', { ascending: false })
            .range(from, to);

          if (error) return { data: null, error };
          if (!data || data.length === 0) break;
          allRows = allRows.concat(data);
          if (data.length < PAGE_SIZE) break;
        }
        return { data: allRows, error: null };
      };

      const [menusRes, ordersRes, archivedRes] = await Promise.all([
        supabase
          .from('menu_items')
          .select('id, name, category')
          .eq('restaurant_id', restaurantId),
        fetchAllPaidOrders(),
        supabase
          .from('daily_sales_summaries')
          .select('*')
          .eq('restaurant_id', restaurantId),
      ]);

      if (!isMountedRef.current) return;

      const mMap = {};
      (menusRes.data || []).forEach((m) => {
        mMap[m.id] = m;
      });
      setMenuItemsMap(mMap);
      if (!archivedRes?.error && Array.isArray(archivedRes?.data)) {
        setArchivedSummaries(archivedRes.data);
      }

      if (ordersRes.error) {
        console.warn('Fetch paid orders error:', ordersRes.error);
        showAppAlert('ไม่สามารถโหลดรายงานได้', ordersRes.error.message || 'กรุณาลองใหม่อีกครั้ง');
        return;
      }

      const validOrders = (ordersRes.data || []).filter(
        (o) => !(Number(o.total_amount) === 0 && (!o.order_items || o.order_items.length === 0))
      );
      setRawOrders(validOrders);
    } catch (err) {
      console.error('SalesReport fetch error:', err);
      if (isMountedRef.current) {
        showAppAlert('เกิดข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อฐานข้อมูลรายงานยอดขายได้');
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  };

  // จัดกลุ่มออเดอร์ตามวันที่ไทย (YYYY-MM-DD) โดยอิงเวลาชำระเงิน (paid_at || created_at)
  const ordersByDate = useMemo(() => {
    const map = {};
    for (const o of rawOrders) {
      const dateKey = toBangkokDateKey(o.paid_at || o.created_at);
      const items = (o.order_items || [])
        .filter((oi) => oi.status !== 'cancelled')
        .map((oi, idx) => {
          const menuObj = menuItemsMap[oi.menu_item_id];
          const strippedName = String(oi.item_name || '')
            .replace(/\s*\([^)]*\)\s*$/, '')
            .trim();
          return {
            name: menuObj?.name || strippedName || oi.item_name || `รายการ #${idx + 1}`,
            fullName: oi.item_name || menuObj?.name || `รายการ #${idx + 1}`,
            notes: oi.notes || null,
            qty: Number(oi.quantity) || 1,
            price: Number(oi.price_per_item) || 0,
          };
        });

      const parsedTotal = Number(o.total_amount) || 0;
      const isTakeaway = o.order_type === 'takeaway' || Number(o.table_id) === 0;
      const tableLabel = isTakeaway
        ? o.queue_label || 'สั่งกลับบ้าน'
        : `โต๊ะ ${o.table_id || '-'}`;
      const normalized = {
        id: o.id,
        tableLabel,
        order_type: o.order_type || 'dine_in',
        paid_at: o.paid_at || o.created_at,
        created_at: o.created_at,
        subtotal: Number(o.subtotal ?? parsedTotal) || 0,
        service_charge_amount: Number(o.service_charge_amount) || 0,
        vat_amount: Number(o.vat_amount) || 0,
        discount_amount: Number(o.discount_amount) || 0,
        total_amount: parsedTotal,
        payment_amount: Number(o.payment_amount ?? parsedTotal) || 0,
        change_amount: Number(o.change_amount) || 0,
        payment_method: o.payment_method || 'promptpay',
        customer_name: o.customer_name || null,
        customer_phone: o.customer_phone || null,
        notes: o.notes || null,
        items:
          items.length > 0
            ? items
            : [{ name: 'รายการอาหารและเครื่องดื่ม', fullName: 'รายการอาหารและเครื่องดื่ม', qty: 1, price: parsedTotal }],
      };

      if (!map[dateKey]) map[dateKey] = [];
      map[dateKey].push(normalized);
    }
    return map;
  }, [rawOrders, menuItemsMap]);

  const dailyBills = useMemo(() => {
    const list = ordersByDate[selectedDate] || [];
    return [...list].sort(
      (a, b) => new Date(b.paid_at || b.created_at).getTime() - new Date(a.paid_at || a.created_at).getTime()
    );
  }, [ordersByDate, selectedDate]);

  const formatBillTime = (iso) => {
    if (!iso) return '-';
    try {
      return new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '-';
    }
  };

  const archivedByDate = useMemo(() => {
    const map = {};
    for (const row of archivedSummaries) {
      if (row?.sales_date) {
        map[String(row.sales_date).slice(0, 10)] = row;
      }
    }
    return map;
  }, [archivedSummaries]);

  const dailySummary = useMemo(
    () => summarizeDayOrders(ordersByDate[selectedDate] || [], archivedByDate[selectedDate] || null),
    [ordersByDate, archivedByDate, selectedDate]
  );

  const sortedDailyMenus = useMemo(() => {
    return [...dailySummary.menus].sort((a, b) => {
      const va = sortMetric === 'qty' ? a.qty : a.rev;
      const vb = sortMetric === 'qty' ? b.qty : b.rev;
      return sortDir === 'best' ? vb - va : va - vb;
    });
  }, [dailySummary.menus, sortDir, sortMetric]);

  const compareSummaryA = useMemo(
    () => summarizeDayOrders(ordersByDate[compareDateA] || [], archivedByDate[compareDateA] || null),
    [ordersByDate, archivedByDate, compareDateA]
  );
  const compareSummaryB = useMemo(
    () => summarizeDayOrders(ordersByDate[compareDateB] || [], archivedByDate[compareDateB] || null),
    [ordersByDate, archivedByDate, compareDateB]
  );

  // ปฏิทิน helpers
  const openCalendar = (target) => {
    setCalendarTarget(target);
    const activeKey =
      target === 'daily' ? selectedDate : target === 'compareA' ? compareDateA : compareDateB;
    const [y, m] = activeKey.split('-').map(Number);
    setCalYear(y);
    setCalMonth(m - 1);
    setCalendarVisible(true);
  };

  const shiftCalendarMonth = (delta) => {
    const dt = new Date(Date.UTC(calYear, calMonth + delta, 1));
    setCalYear(dt.getUTCFullYear());
    setCalMonth(dt.getUTCMonth());
  };

  const handleSelectCalendarDay = (dateKey) => {
    if (calendarTarget === 'daily') setSelectedDate(dateKey);
    else if (calendarTarget === 'compareA') setCompareDateA(dateKey);
    else setCompareDateB(dateKey);
    setCalendarVisible(false);
  };

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(Date.UTC(calYear, calMonth, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(calYear, calMonth + 1, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ empty: true, key: `empty_${i}` });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({
        empty: false,
        day: d,
        iso,
        hasSales: Boolean(
          (ordersByDate[iso] && ordersByDate[iso].length > 0) || archivedByDate[iso]
        ),
      });
    }
    return cells;
  }, [calYear, calMonth, ordersByDate, archivedByDate]);

  const activeCalendarKey =
    calendarTarget === 'daily'
      ? selectedDate
      : calendarTarget === 'compareA'
        ? compareDateA
        : compareDateB;

  const renderDiffBadge = (valA, valB, prefix = '', suffix = '') => {
    const diff = valA - valB;
    if (diff === 0) {
      return (
        <View style={[styles.diffBadge, { backgroundColor: colors.surfaceSubtle }]}>
          <Text style={[styles.diffBadgeText, { color: colors.textMuted }]}>เท่าเดิม 0%</Text>
        </View>
      );
    }
    const isUp = diff > 0;
    const pct =
      valB > 0
        ? ((diff / valB) * 100).toFixed(1)
        : valA > 0
          ? '100.0'
          : '0.0';
    const sign = isUp ? '+' : '-';
    const absDiff = Math.abs(diff).toLocaleString();
    return (
      <View
        style={[
          styles.diffBadge,
          { backgroundColor: isUp ? colors.primarySoft : colors.dangerSoft },
        ]}
      >
        <Text
          style={[
            styles.diffBadgeText,
            { color: isUp ? colors.primaryDark : colors.danger },
          ]}
        >
          {isUp ? '+' : ''}
          {pct}% ({sign}
          {prefix}
          {absDiff}
          {suffix})
        </Text>
      </View>
    );
  };

  const cashPct =
    dailySummary.revenue > 0
      ? Math.round((dailySummary.cash / dailySummary.revenue) * 100)
      : 0;
  const qrPct = dailySummary.revenue > 0 ? 100 - cashPct : 0;

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.surface} />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={onBack} activeOpacity={0.75}>
          <Icon name="chevron-back" size={18} color={colors.primaryDark} />
          <Text style={styles.backBtnText}>แดชบอร์ด</Text>
        </TouchableOpacity>

        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>รายงานยอดขาย</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {restaurantName}
          </Text>
        </View>

        <TouchableOpacity
          style={styles.refreshBtn}
          onPress={() => fetchSalesData(true)}
          disabled={refreshing}
          activeOpacity={0.75}
        >
          {refreshing ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Icon name="refresh-outline" size={18} color={colors.textSecondary} />
          )}
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.innerWrap}>
          {/* Mode Switcher: ดูยอดรายวัน | เปรียบเทียบ 2 วัน */}
          <View style={styles.modeSwitcher}>
            <TouchableOpacity
              style={[styles.modeTab, viewMode === 'daily' && styles.modeTabActive]}
              onPress={() => setViewMode('daily')}
              activeOpacity={0.85}
            >
              <Text
                style={[styles.modeTabText, viewMode === 'daily' && styles.modeTabTextActive]}
              >
                ดูยอดรายวัน
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.modeTab, viewMode === 'compare' && styles.modeTabActive]}
              onPress={() => setViewMode('compare')}
              activeOpacity={0.85}
            >
              <Text
                style={[styles.modeTabText, viewMode === 'compare' && styles.modeTabTextActive]}
              >
                เปรียบเทียบ 2 วัน
              </Text>
            </TouchableOpacity>
          </View>

          {loading ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={styles.loadingText}>กำลังโหลดข้อมูลยอดขาย...</Text>
            </View>
          ) : viewMode === 'daily' ? (
            /* ================= DAILY MODE ================= */
            <View style={styles.sectionStack}>
              {/* แถบเลือกวันที่แบบปฏิทิน */}
              <View>
                <View style={styles.datePickerBar}>
                  <TouchableOpacity
                    style={styles.dateArrowBtn}
                    onPress={() => setSelectedDate((prev) => shiftDateKey(prev, -1))}
                    activeOpacity={0.7}
                  >
                    <Icon name="chevron-back" size={20} color={colors.textSecondary} />
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.dateCenterBtn}
                    onPress={() => openCalendar('daily')}
                    activeOpacity={0.75}
                  >
                    <Icon name="calendar-outline" size={17} color={colors.primary} />
                    <Text style={styles.dateCenterText}>
                      {formatThaiDate(selectedDate, true)}
                    </Text>
                    <Icon name="chevron-down" size={15} color={colors.textFaint} />
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.dateArrowBtn}
                    onPress={() => setSelectedDate((prev) => shiftDateKey(prev, 1))}
                    activeOpacity={0.7}
                  >
                    <Icon name="chevron-forward" size={20} color={colors.textSecondary} />
                  </TouchableOpacity>
                </View>

                <Text style={styles.cutoffHint}>
                  ตัดยอดอัตโนมัติทุกเที่ยงคืน (00:00 น.) ตามเวลาชำระเงินสำเร็จ
                </Text>
              </View>

              {dailySummary.bills === 0 ? (
                <View style={styles.emptyCard}>
                  <View style={styles.emptyIconCircle}>
                    <Icon name="calendar-clear-outline" size={28} color={colors.textFaint} />
                  </View>
                  <Text style={styles.emptyTitle}>ยังไม่มียอดขายในวันที่เลือก</Text>
                  <Text style={styles.emptyDesc}>
                    แตะที่วันที่ด้านบนเพื่อเปิดปฏิทินและเลือกวันที่มีจุดสีเขียว (วันที่มียอดขาย)
                  </Text>
                </View>
              ) : (
                <>
                  {/* Hero Revenue Card */}
                  <View style={styles.heroCard}>
                    <View style={styles.heroTopRow}>
                      <Text style={styles.heroLabel}>ยอดขายรวมสุทธิ</Text>
                      <View style={styles.heroPaidPill}>
                        <Text style={styles.heroPaidPillText}>ชำระแล้ว</Text>
                      </View>
                    </View>

                    <Text style={styles.heroAmount}>
                      ฿{dailySummary.revenue.toLocaleString()}
                    </Text>

                    <View style={styles.heroDivider} />

                    <View style={styles.heroStatsRow}>
                      <View style={styles.heroStatCol}>
                        <Text style={styles.heroStatLabel}>จำนวนบิล</Text>
                        <Text style={styles.heroStatVal}>{dailySummary.bills} บิล</Text>
                      </View>
                      <View style={styles.heroStatCol}>
                        <Text style={styles.heroStatLabel}>เฉลี่ย / บิล</Text>
                        <Text style={styles.heroStatVal}>
                          ฿{dailySummary.aov.toLocaleString()}
                        </Text>
                      </View>
                      <View style={styles.heroStatCol}>
                        <Text style={styles.heroStatLabel}>ขายออกไป</Text>
                        <Text style={styles.heroStatVal}>{dailySummary.totalItems} จาน</Text>
                      </View>
                    </View>
                  </View>

                  {/* Payment Channels Card */}
                  <View style={styles.card}>
                    <View style={styles.cardHeaderRow}>
                      <Text style={styles.cardTitle}>ช่องทางรับชำระเงิน</Text>
                      <Text style={styles.cardSubRight}>กระทบยอดเงินสด / โอน</Text>
                    </View>

                    <View style={styles.payBarTrack}>
                      {cashPct > 0 && (
                        <View
                          style={[
                            styles.payBarSegment,
                            { flex: cashPct, backgroundColor: colors.primary },
                          ]}
                        />
                      )}
                      {qrPct > 0 && (
                        <View
                          style={[
                            styles.payBarSegment,
                            { flex: qrPct, backgroundColor: colors.info },
                          ]}
                        />
                      )}
                    </View>

                    <View style={styles.payGrid}>
                      <View style={[styles.payBox, { backgroundColor: colors.primarySoft }]}>
                        <View style={styles.payDotRow}>
                          <View style={[styles.dot, { backgroundColor: colors.primary }]} />
                          <Text style={styles.payBoxLabel}>เงินสด (Cash)</Text>
                        </View>
                        <Text style={styles.payBoxAmount}>
                          ฿{dailySummary.cash.toLocaleString()}
                        </Text>
                        <Text style={[styles.payBoxPct, { color: colors.primaryDark }]}>
                          {cashPct}% ของยอดขาย
                        </Text>
                      </View>

                      <View style={[styles.payBox, { backgroundColor: colors.infoSoft }]}>
                        <View style={styles.payDotRow}>
                          <View style={[styles.dot, { backgroundColor: colors.info }]} />
                          <Text style={styles.payBoxLabel}>สแกน QR / โอน</Text>
                        </View>
                        <Text style={styles.payBoxAmount}>
                          ฿{dailySummary.qr.toLocaleString()}
                        </Text>
                        <Text style={[styles.payBoxPct, { color: colors.info }]}>
                          {qrPct}% ของยอดขาย
                        </Text>
                      </View>
                    </View>
                  </View>

                  {/* Menu Ranking Card */}
                  <View style={styles.card}>
                    <View style={styles.rankHeaderRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle}>ยอดขายรายเมนูวันนี้</Text>
                        <Text style={styles.cardSub}>
                          ขายได้ทั้งหมด {sortedDailyMenus.length} เมนู
                        </Text>
                      </View>

                      <View style={styles.sortSeg}>
                        <TouchableOpacity
                          style={[
                            styles.sortSegBtn,
                            sortDir === 'best' && styles.sortSegBtnActive,
                          ]}
                          onPress={() => setSortDir('best')}
                        >
                          <Text
                            style={[
                              styles.sortSegText,
                              sortDir === 'best' && styles.sortSegTextActive,
                            ]}
                          >
                            ขายดีสุด ↓
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.sortSegBtn,
                            sortDir === 'least' && styles.sortSegBtnActive,
                          ]}
                          onPress={() => setSortDir('least')}
                        >
                          <Text
                            style={[
                              styles.sortSegText,
                              sortDir === 'least' && styles.sortSegTextActive,
                            ]}
                          >
                            น้อยสุด ↑
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    {/* สลับเกณฑ์การเรียง: จำนวนจาน | ยอดเงิน */}
                    <View style={styles.metricRow}>
                      <Text style={styles.metricLabel}>เรียงตาม:</Text>
                      <TouchableOpacity
                        style={[
                          styles.metricPill,
                          sortMetric === 'qty' && styles.metricPillActive,
                        ]}
                        onPress={() => setSortMetric('qty')}
                      >
                        <Text
                          style={[
                            styles.metricPillText,
                            sortMetric === 'qty' && styles.metricPillTextActive,
                          ]}
                        >
                          จำนวนจาน
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.metricPill,
                          sortMetric === 'rev' && styles.metricPillActive,
                        ]}
                        onPress={() => setSortMetric('rev')}
                      >
                        <Text
                          style={[
                            styles.metricPillText,
                            sortMetric === 'rev' && styles.metricPillTextActive,
                          ]}
                        >
                          ยอดเงิน (฿)
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {sortedDailyMenus.map((m, idx) => {
                      const isFirst = idx === 0;
                      const badgeBg = isFirst
                        ? sortDir === 'best'
                          ? colors.primary
                          : colors.warning
                        : colors.surfaceSubtle;
                      return (
                        <View
                          key={m.name}
                          style={[
                            styles.rankRow,
                            idx === sortedDailyMenus.length - 1 && { borderBottomWidth: 0 },
                          ]}
                        >
                          <View style={[styles.rankBadge, { backgroundColor: badgeBg }]}>
                            <Text
                              style={[
                                styles.rankBadgeText,
                                isFirst && { color: '#FFFFFF' },
                              ]}
                            >
                              {idx + 1}
                            </Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.rankMenuName} numberOfLines={1}>
                              {m.name}
                            </Text>
                            <Text style={styles.rankMenuQty}>{m.qty} รายการ</Text>
                          </View>
                          <Text style={styles.rankMenuRev}>
                            ฿{m.rev.toLocaleString()}
                          </Text>
                        </View>
                      );
                    })}
                  </View>

                  {/* รายการบิลทั้งหมดของวันที่เลือก (แตะเพื่อดูรายละเอียดใบเสร็จ) */}
                  <View style={styles.card}>
                    <View style={styles.cardHeaderRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle}>
                          ประวัติบิลทั้งหมด ({dailySummary.bills} บิล)
                        </Text>
                        <Text style={styles.cardSub}>
                          {dailyBills.length > 0
                            ? 'แตะที่บิลเพื่อดูรายการอาหารและรายละเอียดใบเสร็จ'
                            : 'แสดงยอดสรุปรายวันที่เก็บรักษาไว้จากระบบสำรองข้อมูล'}
                        </Text>
                      </View>
                    </View>

                    {dailySummary.hasArchivedSummary && (
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'flex-start',
                          gap: 8,
                          backgroundColor: '#EFF6FF',
                          borderWidth: 1,
                          borderColor: '#BFDBFE',
                          borderRadius: radius.md,
                          padding: 12,
                          marginBottom: dailyBills.length > 0 ? 10 : 0,
                        }}
                      >
                        <Icon name="archive-outline" size={18} color={colors.info} />
                        <Text style={{ flex: 1, fontSize: 12.5, color: '#1E40AF', lineHeight: 18 }}>
                          บิลรายจานของวันนี้ ({dailySummary.archivedBills} บิล) เก่ากว่า 6 เดือนและถูกสำรองเป็นไฟล์ CSV ลง Cold Storage แล้ว ระบบยังคงยอดสรุปรายวันไว้ครบถ้วน (ติดต่อแอดมินหากต้องการไฟล์ CSV ย้อนหลัง)
                        </Text>
                      </View>
                    )}

                    {dailyBills.map((bill, idx) => {
                      const isCash = bill.payment_method === 'cash';
                      const itemCount = bill.items.reduce((s, it) => s + (Number(it.qty) || 1), 0);
                      return (
                        <TouchableOpacity
                          key={bill.id}
                          style={[
                            styles.billRow,
                            idx === dailyBills.length - 1 && { borderBottomWidth: 0 },
                          ]}
                          onPress={() => setSelectedBillDetail(bill)}
                          activeOpacity={0.75}
                        >
                          <View style={styles.billIconBox}>
                            <Icon name="receipt-outline" size={18} color={colors.primary} />
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <View style={styles.billTitleRow}>
                              <Text style={styles.billTitle} numberOfLines={1}>
                                บิล #{bill.id} • {bill.tableLabel}
                              </Text>
                              <View
                                style={[
                                  styles.billPayPill,
                                  { backgroundColor: isCash ? colors.primarySoft : colors.infoSoft },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.billPayPillText,
                                    { color: isCash ? colors.primaryDark : colors.info },
                                  ]}
                                >
                                  {isCash ? 'เงินสด' : 'พร้อมเพย์'}
                                </Text>
                              </View>
                            </View>
                            <Text style={styles.billMeta} numberOfLines={1}>
                              เวลา {formatBillTime(bill.paid_at)} น. • {itemCount} รายการ
                              {bill.customer_name ? ` • สมาชิก: ${bill.customer_name}` : ''}
                            </Text>
                          </View>
                          <View style={styles.billAmountCol}>
                            <Text style={styles.billAmount}>
                              ฿{Math.round(Number(bill.total_amount || 0)).toLocaleString()}
                            </Text>
                            <Text style={styles.billTapHint}>ดูบิล ›</Text>
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              )}
            </View>
          ) : (
            /* ================= COMPARE 2 DAYS MODE ================= */
            <View style={styles.sectionStack}>
              {/* Dual Calendar Picker Card */}
              <View style={styles.dualPickerCard}>
                <TouchableOpacity
                  style={[styles.dualDateBox, styles.dualDateBoxPrimary]}
                  onPress={() => openCalendar('compareA')}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.dualDateLabel, { color: colors.primaryDark }]}>
                    วันที่ 1 (หลัก)
                  </Text>
                  <View style={styles.dualDateValRow}>
                    <Text style={styles.dualDateVal} numberOfLines={1}>
                      {formatThaiDate(compareDateA, false)}
                    </Text>
                    <Icon name="chevron-down" size={14} color={colors.primaryDark} />
                  </View>
                </TouchableOpacity>

                <View style={styles.vsCircle}>
                  <Text style={styles.vsText}>VS</Text>
                </View>

                <TouchableOpacity
                  style={styles.dualDateBox}
                  onPress={() => openCalendar('compareB')}
                  activeOpacity={0.8}
                >
                  <Text style={styles.dualDateLabel}>วันที่ 2 (เทียบ)</Text>
                  <View style={styles.dualDateValRow}>
                    <Text style={styles.dualDateVal} numberOfLines={1}>
                      {formatThaiDate(compareDateB, false)}
                    </Text>
                    <Icon name="chevron-down" size={14} color={colors.textMuted} />
                  </View>
                </TouchableOpacity>
              </View>

              {/* KPI Comparison Card */}
              <View style={styles.card}>
                <Text style={[styles.cardTitle, { marginBottom: 8 }]}>
                  เปรียบเทียบภาพรวมยอดขาย
                </Text>

                {[
                  {
                    label: 'ยอดขายรวมสุทธิ',
                    va: `฿${compareSummaryA.revenue.toLocaleString()}`,
                    vb: `฿${compareSummaryB.revenue.toLocaleString()}`,
                    badge: renderDiffBadge(compareSummaryA.revenue, compareSummaryB.revenue, '฿'),
                  },
                  {
                    label: 'จำนวนบิลที่สำเร็จ',
                    va: `${compareSummaryA.bills} บิล`,
                    vb: `${compareSummaryB.bills} บิล`,
                    badge: renderDiffBadge(compareSummaryA.bills, compareSummaryB.bills, '', ' บิล'),
                  },
                  {
                    label: 'ยอดเฉลี่ย / บิล',
                    va: `฿${compareSummaryA.aov.toLocaleString()}`,
                    vb: `฿${compareSummaryB.aov.toLocaleString()}`,
                    badge: renderDiffBadge(compareSummaryA.aov, compareSummaryB.aov, '฿'),
                  },
                  {
                    label: 'เมนูที่ขายออกไป',
                    va: `${compareSummaryA.totalItems} จาน`,
                    vb: `${compareSummaryB.totalItems} จาน`,
                    badge: renderDiffBadge(
                      compareSummaryA.totalItems,
                      compareSummaryB.totalItems,
                      '',
                      ' จาน'
                    ),
                  },
                ].map((row, idx, arr) => (
                  <View
                    key={row.label}
                    style={[
                      styles.compareRow,
                      idx === arr.length - 1 && { borderBottomWidth: 0 },
                    ]}
                  >
                    <View style={styles.compareTopLine}>
                      <Text style={styles.compareLabel}>{row.label}</Text>
                      {row.badge}
                    </View>
                    <View style={styles.compareValLine}>
                      <Text style={styles.compareValA}>{row.va}</Text>
                      <Text style={styles.compareValB}>เทียบกับ {row.vb}</Text>
                    </View>
                  </View>
                ))}
              </View>

              {/* Payment Channels Comparison Card */}
              <View style={styles.card}>
                <Text style={[styles.cardTitle, { marginBottom: 8 }]}>
                  เปรียบเทียบช่องทางรับชำระเงิน
                </Text>

                {[
                  {
                    label: 'เงินสด (Cash)',
                    dotColor: colors.primary,
                    va: `฿${compareSummaryA.cash.toLocaleString()}`,
                    vb: `฿${compareSummaryB.cash.toLocaleString()}`,
                    badge: renderDiffBadge(compareSummaryA.cash, compareSummaryB.cash, '฿'),
                  },
                  {
                    label: 'สแกน QR / โอนเงิน',
                    dotColor: colors.info,
                    va: `฿${compareSummaryA.qr.toLocaleString()}`,
                    vb: `฿${compareSummaryB.qr.toLocaleString()}`,
                    badge: renderDiffBadge(compareSummaryA.qr, compareSummaryB.qr, '฿'),
                  },
                ].map((row, idx, arr) => (
                  <View
                    key={row.label}
                    style={[
                      styles.compareRow,
                      idx === arr.length - 1 && { borderBottomWidth: 0 },
                    ]}
                  >
                    <View style={styles.compareTopLine}>
                      <View style={styles.payDotRow}>
                        <View style={[styles.dot, { backgroundColor: row.dotColor }]} />
                        <Text style={styles.compareLabel}>{row.label}</Text>
                      </View>
                      {row.badge}
                    </View>
                    <View style={styles.compareValLine}>
                      <Text style={styles.compareValA}>{row.va}</Text>
                      <Text style={styles.compareValB}>เทียบกับ {row.vb}</Text>
                    </View>
                  </View>
                ))}
              </View>
            </View>
          )}
        </View>
      </ScrollView>

      {/* ================= MONTHLY CALENDAR MODAL ================= */}
      <Modal
        visible={calendarVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCalendarVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.calendarCard}>
            <View style={styles.calHeader}>
              <TouchableOpacity
                style={styles.calNavBtn}
                onPress={() => shiftCalendarMonth(-1)}
              >
                <Icon name="chevron-back" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
              <Text style={styles.calMonthTitle}>
                {THAI_MONTHS_FULL[calMonth]} {calYear + 543}
              </Text>
              <TouchableOpacity
                style={styles.calNavBtn}
                onPress={() => shiftCalendarMonth(1)}
              >
                <Icon name="chevron-forward" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <View style={styles.calWeekRow}>
              {THAI_WEEKDAYS_SHORT.map((wd) => (
                <Text key={wd} style={styles.calWeekText}>
                  {wd}
                </Text>
              ))}
            </View>

            <View style={styles.calDaysGrid}>
              {calendarCells.map((cell) => {
                if (cell.empty) {
                  return <View key={cell.key} style={styles.calCellWrap} />;
                }
                const isSelected = cell.iso === activeCalendarKey;
                return (
                  <View key={cell.iso} style={styles.calCellWrap}>
                    <TouchableOpacity
                      style={[
                        styles.calDayBtn,
                        cell.hasSales && styles.calDayBtnSales,
                        isSelected && styles.calDayBtnSelected,
                      ]}
                      onPress={() => handleSelectCalendarDay(cell.iso)}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[
                          styles.calDayText,
                          cell.hasSales && styles.calDayTextSales,
                          isSelected && styles.calDayTextSelected,
                        ]}
                      >
                        {cell.day}
                      </Text>
                      {cell.hasSales ? (
                        <View
                          style={[
                            styles.calSalesDot,
                            isSelected && { backgroundColor: '#FFFFFF' },
                          ]}
                        />
                      ) : (
                        <View style={styles.calSalesDotPlaceholder} />
                      )}
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>

            <View style={styles.calFooter}>
              <View style={styles.payDotRow}>
                <View style={[styles.dot, { backgroundColor: colors.primary }]} />
                <Text style={styles.calLegendText}>วันที่มียอดขาย</Text>
              </View>
              <TouchableOpacity
                style={styles.calCloseBtn}
                onPress={() => setCalendarVisible(false)}
              >
                <Text style={styles.calCloseBtnText}>ปิด</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ================= BILL DETAIL MODAL (เจ้าของร้านดูใบเสร็จย้อนหลัง) ================= */}
      <Modal
        visible={Boolean(selectedBillDetail)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedBillDetail(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.billModalCard}>
            <View style={styles.billModalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.billModalTitle}>
                  ใบเสร็จ บิล #{selectedBillDetail?.id || '-'}
                </Text>
                <Text style={styles.billModalSub}>
                  {selectedBillDetail?.tableLabel || '-'} • เวลา {formatBillTime(selectedBillDetail?.paid_at)} น.
                </Text>
              </View>
              <TouchableOpacity
                style={styles.calCloseBtn}
                onPress={() => setSelectedBillDetail(null)}
                activeOpacity={0.8}
              >
                <Text style={styles.calCloseBtnText}>ปิด</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.billModalBody} showsVerticalScrollIndicator>
              <View style={styles.billDetailMetaCard}>
                <View style={styles.billDetailMetaRow}>
                  <Text style={styles.billDetailMetaLabel}>ร้านค้า</Text>
                  <Text style={styles.billDetailMetaVal}>{restaurantName}</Text>
                </View>
                <View style={styles.billDetailMetaRow}>
                  <Text style={styles.billDetailMetaLabel}>วัน-เวลาชำระ</Text>
                  <Text style={styles.billDetailMetaVal}>
                    {selectedBillDetail?.paid_at
                      ? new Date(selectedBillDetail.paid_at).toLocaleString('th-TH')
                      : '-'}
                  </Text>
                </View>
                <View style={styles.billDetailMetaRow}>
                  <Text style={styles.billDetailMetaLabel}>ช่องทางชำระเงิน</Text>
                  <Text style={styles.billDetailMetaVal}>
                    {selectedBillDetail?.payment_method === 'cash' ? 'เงินสด (Cash)' : 'สแกน QR พร้อมเพย์'}
                  </Text>
                </View>
                {selectedBillDetail?.customer_phone ? (
                  <View style={styles.billDetailMetaRow}>
                    <Text style={styles.billDetailMetaLabel}>สมาชิก</Text>
                    <Text style={[styles.billDetailMetaVal, { color: colors.primaryDark }]}>
                      {selectedBillDetail.customer_name || 'ลูกค้าสมาชิก'} ({selectedBillDetail.customer_phone})
                    </Text>
                  </View>
                ) : null}
              </View>

              <Text style={styles.billItemsHeading}>รายการอาหารที่สั่ง</Text>
              {(selectedBillDetail?.items || []).map((it, idx) => (
                <View key={idx} style={styles.billDetailItemRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.billDetailItemName}>{it.fullName || it.name}</Text>
                    {it.notes ? (
                      <Text style={styles.billDetailItemNote}>หมายเหตุ: {it.notes}</Text>
                    ) : null}
                  </View>
                  <Text style={styles.billDetailItemQty}>x{it.qty}</Text>
                  <Text style={styles.billDetailItemPrice}>
                    ฿{Math.round(it.qty * it.price).toLocaleString()}
                  </Text>
                </View>
              ))}

              <View style={styles.billDetailDivider} />

              <View style={styles.billDetailSumRow}>
                <Text style={styles.billDetailSumLabel}>ยอดรวมค่าอาหาร</Text>
                <Text style={styles.billDetailSumVal}>
                  ฿{Math.round(Number(selectedBillDetail?.subtotal || 0)).toLocaleString()}
                </Text>
              </View>
              {Number(selectedBillDetail?.service_charge_amount || 0) > 0 && (
                <View style={styles.billDetailSumRow}>
                  <Text style={styles.billDetailSumLabel}>ค่าบริการ (Service Charge)</Text>
                  <Text style={styles.billDetailSumVal}>
                    ฿{Math.round(Number(selectedBillDetail.service_charge_amount)).toLocaleString()}
                  </Text>
                </View>
              )}
              {Number(selectedBillDetail?.vat_amount || 0) > 0 && (
                <View style={styles.billDetailSumRow}>
                  <Text style={styles.billDetailSumLabel}>ภาษีมูลค่าเพิ่ม (VAT)</Text>
                  <Text style={styles.billDetailSumVal}>
                    ฿{Math.round(Number(selectedBillDetail.vat_amount)).toLocaleString()}
                  </Text>
                </View>
              )}
              <View style={[styles.billDetailSumRow, { marginTop: 6 }]}>
                <Text style={styles.billDetailGrandLabel}>ยอดสุทธิ</Text>
                <Text style={styles.billDetailGrandVal}>
                  ฿{Math.round(Number(selectedBillDetail?.total_amount || 0)).toLocaleString()}
                </Text>
              </View>

              {selectedBillDetail?.payment_method === 'cash' && (
                <View style={styles.billDetailCashBox}>
                  <View style={styles.billDetailSumRow}>
                    <Text style={styles.billDetailSumLabel}>รับเงินสด</Text>
                    <Text style={styles.billDetailSumVal}>
                      ฿{Math.round(Number(selectedBillDetail?.payment_amount || 0)).toLocaleString()}
                    </Text>
                  </View>
                  <View style={styles.billDetailSumRow}>
                    <Text style={styles.billDetailSumLabel}>เงินทอน</Text>
                    <Text style={[styles.billDetailSumVal, { color: colors.primaryDark }]}>
                      ฿{Math.round(Number(selectedBillDetail?.change_amount || 0)).toLocaleString()}
                    </Text>
                  </View>
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
  },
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
    borderRadius: radius.sm,
  },
  backBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryDark,
    marginLeft: 2,
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  headerSub: {
    fontSize: 11.5,
    color: colors.textMuted,
    marginTop: 1,
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    justifyContent: 'center',
    alignItems: 'center',
  },
  container: {
    padding: spacing.lg,
    paddingBottom: 40,
    alignItems: 'center',
  },
  innerWrap: {
    width: '100%',
    maxWidth: 520,
  },

  /* Mode Switcher */
  modeSwitcher: {
    flexDirection: 'row',
    backgroundColor: '#E2E8F0',
    borderRadius: 12,
    padding: 4,
    marginBottom: 14,
    gap: 4,
  },
  modeTab: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeTabActive: {
    backgroundColor: colors.primary,
    ...shadow.sm,
  },
  modeTabText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  modeTabTextActive: {
    color: '#FFFFFF',
  },

  loadingWrap: {
    paddingVertical: 60,
    alignItems: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    color: colors.textMuted,
  },

  sectionStack: {
    gap: 14,
  },

  /* Date Picker Bar */
  datePickerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 6,
    ...shadow.sm,
  },
  dateArrowBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateCenterBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 8,
  },
  dateCenterText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.text,
  },
  cutoffHint: {
    fontSize: 11,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: 6,
  },

  /* Empty Card */
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 32,
    alignItems: 'center',
    ...shadow.sm,
  },
  emptyIconCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  emptyDesc: {
    fontSize: 12.5,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 18,
  },

  /* Hero Revenue Card */
  heroCard: {
    backgroundColor: colors.primary,
    borderRadius: 18,
    padding: 18,
    ...shadow.card,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heroLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#ECFDF5',
  },
  heroPaidPill: {
    backgroundColor: 'rgba(255,255,255,0.22)',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  heroPaidPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  heroAmount: {
    fontSize: 34,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 4,
  },
  heroDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.25)',
    marginVertical: 14,
  },
  heroStatsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  heroStatCol: {
    flex: 1,
  },
  heroStatLabel: {
    fontSize: 11,
    color: '#D1FAE5',
  },
  heroStatVal: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
    marginTop: 2,
  },

  /* General Card */
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 15,
    ...shadow.sm,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  cardSub: {
    fontSize: 11.5,
    color: colors.textMuted,
    marginTop: 1,
  },
  cardSubRight: {
    fontSize: 11,
    color: colors.textMuted,
  },

  /* Payment Channels */
  payBarTrack: {
    flexDirection: 'row',
    height: 10,
    borderRadius: 999,
    backgroundColor: colors.surfaceSubtle,
    overflow: 'hidden',
    gap: 2,
    marginBottom: 10,
  },
  payBarSegment: {
    height: '100%',
  },
  payGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  payBox: {
    flex: 1,
    borderRadius: 12,
    padding: 11,
  },
  payDotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  payBoxLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  payBoxAmount: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
    marginTop: 4,
  },
  payBoxPct: {
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2,
  },

  /* Menu Ranking */
  rankHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  sortSeg: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceSubtle,
    borderRadius: 8,
    padding: 3,
    gap: 3,
  },
  sortSegBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
  },
  sortSegBtnActive: {
    backgroundColor: colors.primary,
  },
  sortSegText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  sortSegTextActive: {
    color: '#FFFFFF',
  },
  metricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  metricLabel: {
    fontSize: 11.5,
    color: colors.textMuted,
  },
  metricPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  metricPillActive: {
    borderColor: colors.primaryBorder,
    backgroundColor: colors.primarySoft,
  },
  metricPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textMuted,
  },
  metricPillTextActive: {
    color: colors.primaryDark,
    fontWeight: '700',
  },
  rankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  rankBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankBadgeText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: colors.textSecondary,
  },
  rankMenuName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text,
  },
  rankMenuQty: {
    fontSize: 11.5,
    color: colors.textMuted,
    marginTop: 1,
  },
  rankMenuRev: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.primaryDark,
  },

  /* Compare Mode */
  dualPickerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    ...shadow.sm,
  },
  dualDateBox: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  dualDateBoxPrimary: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  dualDateLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.textMuted,
    marginBottom: 3,
  },
  dualDateValRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  dualDateVal: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.text,
    flex: 1,
  },
  vsCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vsText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: colors.textMuted,
  },
  compareRow: {
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  compareTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  compareLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  compareValLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 5,
  },
  compareValA: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
  },
  compareValB: {
    fontSize: 12,
    color: colors.textMuted,
  },
  diffBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  diffBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },

  /* Calendar Modal */
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  calendarCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.raised,
  },
  calHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  calNavBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calMonthTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: colors.text,
  },
  calWeekRow: {
    flexDirection: 'row',
    marginBottom: 6,
  },
  calWeekText: {
    width: '14.28%',
    textAlign: 'center',
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textFaint,
  },
  calDaysGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  calCellWrap: {
    width: '14.28%',
    padding: 2,
    alignItems: 'center',
  },
  calDayBtn: {
    width: '100%',
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calDayBtnSales: {
    backgroundColor: colors.primarySoft,
  },
  calDayBtnSelected: {
    backgroundColor: colors.primary,
  },
  calDayText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  calDayTextSales: {
    fontWeight: '800',
    color: colors.text,
  },
  calDayTextSelected: {
    fontWeight: '800',
    color: '#FFFFFF',
  },
  calSalesDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.primary,
    marginTop: 2,
  },
  calSalesDotPlaceholder: {
    width: 5,
    height: 5,
    marginTop: 2,
  },
  calFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  calLegendText: {
    fontSize: 11.5,
    color: colors.textMuted,
    fontWeight: '600',
  },
  calCloseBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: colors.surfaceSubtle,
  },
  calCloseBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  billRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  billIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  billTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  billTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.text,
  },
  billPayPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  billPayPillText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  billMeta: {
    fontSize: 11.5,
    color: colors.textMuted,
    marginTop: 2,
  },
  billAmountCol: {
    alignItems: 'flex-end',
  },
  billAmount: {
    fontSize: 14.5,
    fontWeight: '800',
    color: colors.text,
  },
  billTapHint: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
    marginTop: 1,
  },
  billModalCard: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '85%',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    overflow: 'hidden',
    ...shadow.md,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  billModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    backgroundColor: colors.surface,
  },
  billModalTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: colors.text,
  },
  billModalSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  billModalBody: {
    padding: 16,
  },
  billDetailMetaCard: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: 12,
    padding: 12,
    gap: 6,
    marginBottom: 14,
  },
  billDetailMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  billDetailMetaLabel: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  billDetailMetaVal: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'right',
    flexShrink: 1,
  },
  billItemsHeading: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.text,
    marginBottom: 8,
  },
  billDetailItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  billDetailItemName: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
  },
  billDetailItemNote: {
    fontSize: 11.5,
    color: colors.textMuted,
    marginTop: 2,
  },
  billDetailItemQty: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
    minWidth: 28,
    textAlign: 'center',
  },
  billDetailItemPrice: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
    minWidth: 56,
    textAlign: 'right',
  },
  billDetailDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 12,
  },
  billDetailSumRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  billDetailSumLabel: {
    fontSize: 12.5,
    color: colors.textSecondary,
  },
  billDetailSumVal: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.text,
  },
  billDetailGrandLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  billDetailGrandVal: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.primary,
  },
  billDetailCashBox: {
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
  },
});
