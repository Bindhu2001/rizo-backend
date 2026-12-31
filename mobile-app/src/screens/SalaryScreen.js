import React, { useState, useEffect } from 'react';
import { View, StyleSheet, TouchableOpacity, ScrollView, ActivityIndicator, Platform, Image, RefreshControl } from 'react-native';
import { duringSheet } from '../services/SystemSheet';
import { Text, iconColor, tintBg } from '../components/AppText';
import CustomAlert from '../components/CustomAlert';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFooterPadding } from '../components/KeyboardDoneBar';
import {
  MoreHorizontal, FileText,
  Calendar, Download, Landmark, ShieldCheck,
  ArrowUpRight, Wallet, ChevronLeft, Eye
} from 'lucide-react-native';
import PdfViewerModal from '../components/PdfViewerModal';
import { LinearGradient } from 'expo-linear-gradient';
import { COLORS, SHADOWS , moderateScale, SCREEN_WIDTH } from '../components/Theme';
import { useTheme } from '../components/ThemeContext';
import axios from 'axios';
import { useKeptList } from '../services/KeptList';
import { API_ENDPOINTS } from '../constants/Config';
import { rizoNewFor } from '../services/CompanyFeatures';
import { PayslipsApi } from '../services/RevampApi';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';

const SalaryScreen = ({ navigation, route }) => {
  // The screen runs to the bottom edge; this keeps the last item clear of the home bar / gesture line
  const bottomPad = useFooterPadding();
  const theme = useTheme();
  const user = route?.params?.user;
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const kept = useKeptList(); // the slips on screen stay while they load again (edited by Bindhu 21-12-2026)
  const [salarySlips, setSalarySlips] = useState([]);
  const [grossSalary, setGrossSalary] = useState(0);
  // The slip being prepared: { month, kind: 'download' | 'view' } — one at a time
  const [busy, setBusy] = useState(null);
  // The PDF open in the viewer popup: { uri, title }
  const [viewer, setViewer] = useState(null);
  const [alertCfg, setAlertCfg] = useState(null);

  const showAlert = (type, title, message, buttons) => setAlertCfg({ type, title, message, buttons });

  useEffect(() => {
    if (user && user.user_id) {
      fetchSalaryData();
    } else {
      setLoading(false);
    }
  }, [user]);

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchSalaryData();
    setRefreshing(false);
  };

  const fetchSalaryData = async () => {
    const load = kept.start('all');
    try {
      setLoading(load.isNew);
      // Fetch Monthly Gross
      const grossRes = await axios.post(API_ENDPOINTS.MONTHLY_GROSS, { user_id: user.user_id }, { timeout: 10000 });
      if (grossRes.data?.success && grossRes.data?.data?.gross_salary) {
        setGrossSalary(grossRes.data.data.gross_salary);
      }

      // Fetch Salary Slips — companies on the new Rizo server (the server says): rizo-revamp's approved months, downloaded as
      // its web-design PDF. OVH companies, and any problem reaching rizo-revamp: the slip the app builds itself.
      let loaded = false;
      if (await rizoNewFor(user.user_id)) {
        try {
          const res = await PayslipsApi.list();
          if (Array.isArray(res?.data)) {
            setSalarySlips(res.data.map((p) => ({ month: p.month, revampId: p.id, net_salary: p.net_salary })));
            loaded = true;
          }
        } catch (e) {
          console.log('rizo-revamp payslips unavailable, using the standard list', e.message);
        }
      }
      if (!loaded) {
        const slipRes = await axios.post(API_ENDPOINTS.SALARY_SLIP, { user_id: user.user_id }, { timeout: 10000 });
        if (slipRes.data?.success && Array.isArray(slipRes.data?.data)) {
          setSalarySlips(slipRes.data.data);
          loaded = true;
        }
      }
      if (loaded) load.loaded();
    } catch (e) {
      console.log('Error fetching salary data', e.message);
      // Fallback data for showcase if API fails
      if (salarySlips.length === 0) {
        // Alert.alert('Error', 'Unable to fetch salary details at the moment.');
      }
    } finally {
      if (load.latest()) setLoading(false);
    }
  };

  const escHtml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];

  // Ravi_Kumar_October2026_SalarySlip.pdf
  const slipFileName = (slip) => {
    const empName = (slip.empdet?.[0]?.EmpName || user?.employee_name || 'Employee').trim().replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_]/g, '') || 'Employee';
    const [slipYear, slipMo] = String(slip.month || '2000-01').split('-');
    const moIndex = parseInt(slipMo, 10) - 1;
    const slipMonthName = (moIndex >= 0 && moIndex <= 11) ? MONTH_NAMES[moIndex] : 'Month';
    return `${empName}_${slipMonthName}${slipYear}_SalarySlip.pdf`;
  };

  // The slip's PDF saved in the cache folder; returns its file uri. Used by both Download (share / save) and
  // View (opened in the app). DigitalOcean companies: rizo-revamp's PDF (same design as the web); others: the
  // slip the app builds itself. A failure carries the alert to show (alertTitle / alertMessage).
  const makeSlipPdf = async (slip) => {
    if (slip.revampId) {
      try {
        return await PayslipsApi.download(slip.revampId, slipFileName(slip));
      } catch (e) {
        console.log('revamp payslip download failed', e.message);
        throw Object.assign(new Error(e.message), {
          alertTitle: 'Could not download',
          alertMessage: e?.response?.status === 404 ? 'This salary slip is not available.' : 'Please check your connection and try again.',
        });
      }
    }

    try {
      const monthStr = formatMonth(slip.month);
      let htmlContent = `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <style>
            body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; padding: 40px; color: #333; }
            .header { text-align: center; margin-bottom: 30px; border-bottom: 2px solid #581C87; padding-bottom: 20px; }
            .title { font-size: 28px; font-weight: bold; color: #581C87; margin: 0; }
            .subtitle { font-size: 16px; color: #666; margin-top: 5px; }
            .emp-details { margin-bottom: 30px; }
            .emp-details table { width: 100%; }
            .emp-details td { padding: 5px 0; }
            .section-title { font-size: 18px; font-weight: bold; color: #581C87; margin-top: 20px; margin-bottom: 10px; background: #F3E8FF; padding: 10px; border-radius: 5px; }
            table.data-table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
            table.data-table th, table.data-table td { border: 1px solid #ddd; padding: 12px; text-align: left; }
            table.data-table th { background-color: #F9FAFB; font-weight: bold; }
            .right-align { text-align: right !important; }
            .amt-col { width: 120px; }
            .total-row { font-weight: bold; background-color: #F3E8FF !important; }
            .footer { margin-top: 50px; text-align: center; font-size: 12px; color: #999; }
          </style>
        </head>
        <body>
          <div class="header">
            <p class="title">Salary Slip</p>
            <p class="subtitle">For the month of ${escHtml(monthStr)}</p>
          </div>
          
          <div class="emp-details">
            <table>
              <tr>
                <td><strong>Employee Name:</strong> ${escHtml((slip.empdet?.[0]?.EmpName || user?.employee_name || 'N/A').trim())}</td>
                <td><strong>Employee ID:</strong> ${escHtml(slip.empdet?.[0]?.employee_id || user?.emp_pkey || user?.user_id || 'N/A')}</td>
              </tr>
              <tr>
                <td><strong>Designation:</strong> ${escHtml(slip.empdet?.[0]?.desig_name || user?.designation || 'N/A')}</td>
                <td><strong>Department:</strong> ${escHtml(slip.empdet?.[0]?.dept_name || user?.department || 'N/A')}</td>
              </tr>
              <tr>
                <td><strong>Branch:</strong> ${escHtml(slip.empdet?.[0]?.branch_name || 'N/A')}</td>
                <td><strong>Working Days:</strong> ${escHtml(slip.empdet?.[0]?.working_days || 'N/A')}</td>
              </tr>
            </table>
          </div>
      `;

      // Use server-computed totals from empdet when available
      const empdet = Array.isArray(slip.empdet) && slip.empdet.length > 0 ? slip.empdet[0] : null;
      const grossFromApi = empdet ? Math.abs(parseFloat(empdet.gross_salary) || 0) : 0;
      const deductFromApi = empdet ? Math.abs(parseFloat(empdet.total_deduction) || 0) : 0;
      const netFromApi = empdet ? Math.abs(parseFloat(empdet.net_salary) || 0) : 0;

      let totalAdditions = 0;
      let totalDeductions = 0;

      // Earnings section
      const earnings = Array.isArray(slip.summary) ? slip.summary : [];
      if (earnings.length > 0) {
        htmlContent += `<div class="section-title">Earnings</div>`;
        htmlContent += `<table class="data-table"><tr><th>Description</th><th class="amt-col right-align">Amount (&#8377;)</th></tr>`;
        earnings.forEach(item => {
          const amt = Math.abs(parseFloat(item.salary_amount) || 0);
          totalAdditions += amt;
          htmlContent += `<tr><td>${escHtml((item.salary_head_item_desc || '').trim())}</td><td class="right-align">${amt.toFixed(2)}</td></tr>`;
        });
        htmlContent += `</table>`;
      }

      // Deductions section
      const deductions = Array.isArray(slip.withoutcomponent) ? slip.withoutcomponent.filter(i => i.salary_head_item_desc !== 'No Deductions') : [];
      if (deductions.length > 0) {
        htmlContent += `<div class="section-title">Deductions</div>`;
        htmlContent += `<table class="data-table"><tr><th>Description</th><th class="amt-col right-align">Amount (&#8377;)</th></tr>`;
        deductions.forEach(item => {
          const amt = Math.abs(parseFloat(item.salary_amount) || 0);
          totalDeductions += amt;
          htmlContent += `<tr><td>${escHtml((item.salary_head_item_desc || '').trim())}</td><td class="right-align">${amt.toFixed(2)}</td></tr>`;
        });
        htmlContent += `</table>`;
      }

      const displayGross = empdet ? grossFromApi : totalAdditions;
      const displayDeduct = empdet ? deductFromApi : totalDeductions;
      const displayNet = empdet ? netFromApi : (totalAdditions - totalDeductions);

      htmlContent += `
          <table class="data-table">
            <tr class="total-row">
              <td>Gross Salary</td>
              <td class="right-align amt-col">&#8377;${displayGross.toFixed(2)}</td>
            </tr>
            <tr class="total-row">
              <td>Total Deductions</td>
              <td class="right-align amt-col">&#8377;${displayDeduct.toFixed(2)}</td>
            </tr>
            <tr class="total-row" style="background-color: #EDE9FE !important; font-size: 18px;">
              <td><strong>NET SALARY PAYABLE</strong></td>
              <td class="right-align amt-col"><strong>&#8377;${displayNet.toFixed(2)}</strong></td>
            </tr>
          </table>
          
          <div class="footer">
            <p>This is a computer generated document and does not require a physical signature.</p>
          </div>
        </body>
        </html>
      `;

      const pdfFileName = slipFileName(slip);

      const { uri } = await Print.printToFileAsync({ html: htmlContent, base64: false });

      let finalUri = uri;
      try {
        const cacheDir = FileSystem.cacheDirectory;
        if (cacheDir) {
          const destUri = `${cacheDir}${pdfFileName}`;
          await FileSystem.deleteAsync(destUri, { idempotent: true });
          await FileSystem.moveAsync({ from: uri, to: destUri });
          finalUri = destUri;
        }
      } catch (renameErr) {
        console.warn('PDF rename failed, sharing original:', renameErr.message);
        finalUri = uri;
      }
      return finalUri;
    } catch (e) {
      console.error('PDF generation error:', e);
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), {
        alertTitle: 'Error',
        alertMessage: `Failed to generate PDF: ${e?.message || 'Unknown error'}`,
      });
    }
  };

  const failAlert = (e) => showAlert('error', e?.alertTitle || 'Error', e?.alertMessage || 'Please try again.');

  const shareSlip = async (uri) => {
    try {
      if (await Sharing.isAvailableAsync()) {
        await duringSheet(Sharing.shareAsync(uri, { UTI: '.pdf', mimeType: 'application/pdf', dialogTitle: 'Save Salary Slip' }));
      } else {
        showAlert('error', 'Error', 'Sharing/Downloading is not available on this device.');
      }
    } catch (shareErr) {
      console.warn('PDF share error:', shareErr.message);
    }
  };

  // Download icon (and tapping the row): straight to share / save, as before
  const handleDownloadPdf = async (slip) => {
    if (busy) return;
    setBusy({ month: slip.month, kind: 'download' });
    try {
      await shareSlip(await makeSlipPdf(slip));
    } catch (e) {
      failAlert(e);
    } finally {
      setBusy(null);
    }
  };

  // Eye icon: the same PDF, opened inside the app
  const handleViewPdf = async (slip) => {
    if (busy) return;
    setBusy({ month: slip.month, kind: 'view' });
    try {
      const uri = await makeSlipPdf(slip);
      setViewer({ uri, title: formatMonth(slip.month) });
    } catch (e) {
      failAlert(e);
    } finally {
      setBusy(null);
    }
  };

  // 'October 2026'; short ('Oct 2026') for the list on a narrow phone, where the full name beside the
  // View / Download buttons would be cut off
  const formatMonth = (str, short = false) => {
    if (!str) return '';
    try {
      const [year, month] = str.split('-');
      const d = new Date(year, parseInt(month) - 1, 1);
      return d.toLocaleDateString('en-GB', { month: short ? 'short' : 'long', year: 'numeric' });
    } catch (e) { return str; }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.bg }]} edges={['top', 'left', 'right']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <ChevronLeft color={theme.text} size={28} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: theme.text }]}>Salary Slip</Text>
        <View style={{ width: 44 }} />
      </View>

      {loading ? (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <ActivityIndicator size="large" color={iconColor(COLORS.primaryDeep, theme)} />
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.scroll, { paddingBottom: bottomPad }]} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} tintColor={'#4F46E5'} />}>

          {/* Salary Card */}
          <LinearGradient
            colors={[COLORS.primaryDeep, '#4527A0']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.salaryCard}
          >
            <View style={styles.cardTop}>
              <View>
                <Text style={styles.cardLabel}>Monthly Gross Salary</Text>
                <Text style={styles.amount}>₹{grossSalary ? grossSalary.toLocaleString('en-IN') : '---'}</Text>
              </View>
              <View style={styles.statusBadge}>
                <Text style={styles.statusText}>ACTIVE</Text>
              </View>
            </View>
          </LinearGradient>

          {/* Quick Stats */}
          <View style={styles.statsRow}>
            <View style={[styles.statCard, { backgroundColor: theme.card }]}>
              <View style={[styles.statIcon, { backgroundColor: tintBg('#039BE5', theme, '#E1F5FE') }]}><Wallet color="#039BE5" size={18} /></View>
              <Text style={[styles.statVal, { color: theme.text }]}>₹{(grossSalary * 12).toLocaleString('en-IN') || '---'}</Text>
              <Text style={[styles.statLabel, { color: theme.textLight }]}>Annual CTC Configured</Text>
            </View>
            <View style={[styles.statCard, { backgroundColor: theme.card }]}>
              <View style={[styles.statIcon, { backgroundColor: tintBg('#2ECC71', theme, '#E8F5E9') }]}><ArrowUpRight color="#2ECC71" size={18} /></View>
              <Text style={[styles.statVal, { color: theme.text }]}>{salarySlips.length}</Text>
              <Text style={[styles.statLabel, { color: theme.textLight }]}>Slips Generated</Text>
            </View>
          </View>

          {/* Payout History */}
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>Payout History</Text>
            <TouchableOpacity onPress={fetchSalaryData}><Text style={[styles.seeAll, { color: theme.primaryDeep }]}>Refresh</Text></TouchableOpacity>
          </View>

          <View style={[styles.listCard, { backgroundColor: theme.card }]}>
            {salarySlips.length === 0 ? (
              <View style={{ padding: 20, alignItems: 'center' }}>
                <Text style={{ color: theme.textLight }}>No salary slips found</Text>
              </View>
            ) : salarySlips.map((slip, index) => {
              // Calculate rough amount for display if possible
              let dispAmountStr = '---';
              const slipEarnings = Array.isArray(slip.summary) ? slip.summary : [];
              const slipDeductions = Array.isArray(slip.withoutcomponent)
                ? slip.withoutcomponent.filter(i => i.salary_head_item_desc !== 'No Deductions')
                : [];
              if (slip.net_salary != null) {
                dispAmountStr = Number(slip.net_salary).toLocaleString('en-IN', { minimumFractionDigits: 2 });
              } else if (slipEarnings.length > 0 || slipDeductions.length > 0) {
                const tAdd = slipEarnings.reduce((s, i) => s + Math.abs(parseFloat(i.salary_amount) || 0), 0);
                const tDed = slipDeductions.reduce((s, i) => s + Math.abs(parseFloat(i.salary_amount) || 0), 0);
                dispAmountStr = (tAdd - tDed).toLocaleString('en-IN', { minimumFractionDigits: 2 });
              }

              return (
                <TouchableOpacity onPress={() => handleDownloadPdf(slip)} key={slip.month || index} style={[styles.slipItem, { borderBottomColor: theme.divider }, index === salarySlips.length - 1 && { borderBottomWidth: 0 }]}>
                  <View style={[styles.slipIcon, { backgroundColor: theme.cardSoft }]}>
                    <FileText color={theme.textLight} size={20} />
                  </View>
                  {/* Amount under the month: with both the View and Download icons, a long month
                      (September 2026) no longer fits beside the amount */}
                  <View style={styles.slipMain}>
                    <Text style={[styles.slipMonth, { color: theme.text }]} numberOfLines={1}>{formatMonth(slip.month, SCREEN_WIDTH < 360)}</Text>
                    <Text style={[styles.slipAmount, { color: theme.text }]} numberOfLines={1}>₹{dispAmountStr}</Text>
                  </View>
                  <View style={styles.slipEnd}>
                    <TouchableOpacity style={[styles.downloadBtn, { backgroundColor: theme.cardSoft, marginRight: moderateScale(8) }]} onPress={() => handleViewPdf(slip)} disabled={!!busy} accessibilityLabel="View salary slip">
                      {busy?.month === slip.month && busy.kind === 'view' ? (
                        <ActivityIndicator size="small" color={iconColor(COLORS.primaryDeep, theme)} />
                      ) : (
                        <Eye color={theme.isDark ? theme.textLight : theme.textMuted} size={16} />
                      )}
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.downloadBtn, { backgroundColor: theme.cardSoft }]} onPress={() => handleDownloadPdf(slip)} disabled={!!busy} accessibilityLabel="Download salary slip">
                      {busy?.month === slip.month && busy.kind === 'download' ? (
                        <ActivityIndicator size="small" color={iconColor(COLORS.primaryDeep, theme)} />
                      ) : (
                        <Download color={theme.isDark ? theme.textLight : theme.textMuted} size={16} />
                      )}
                    </TouchableOpacity>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>
      )}
      <PdfViewerModal
        visible={!!viewer}
        uri={viewer?.uri}
        title={viewer?.title ? `Salary Slip · ${viewer.title}` : 'Salary Slip'}
        onClose={() => setViewer(null)}
        onShare={() => viewer?.uri && shareSlip(viewer.uri)}
      />
      <CustomAlert config={alertCfg} onClose={() => setAlertCfg(null)} />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: moderateScale(16), height: moderateScale(60) },
  backBtn: { width: moderateScale(44), height: moderateScale(44), justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: moderateScale(18), fontWeight: '900', color: COLORS.text },
  headerIcon: { width: moderateScale(44), height: moderateScale(44), justifyContent: 'center', alignItems: 'center' },
  scroll: { padding: moderateScale(20), paddingBottom: moderateScale(32) },

  // Salary Card
  salaryCard: { borderRadius: moderateScale(30), padding: moderateScale(24), marginBottom: moderateScale(32), ...SHADOWS.medium },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: moderateScale(30) },
  cardLabel: { fontSize: moderateScale(12), color: 'rgba(255,255,255,0.7)', fontWeight: '600', marginBottom: 4 },
  amount: { fontSize: moderateScale(32), fontWeight: '900', color: '#FFF' },
  statusBadge: { backgroundColor: 'rgba(255,255,255,0.15)', paddingHorizontal: moderateScale(10), paddingVertical: 4, borderRadius: moderateScale(10) },
  statusText: { fontSize: moderateScale(10), color: '#FFF', fontWeight: '800' },
  cardBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  nextPayRow: { flexDirection: 'row', alignItems: 'center' },
  nextPayText: { fontSize: moderateScale(11), color: 'rgba(255,255,255,0.7)', marginLeft: moderateScale(6), fontWeight: '600' },
  slipBtn: { backgroundColor: '#FFF', paddingHorizontal: moderateScale(16), paddingVertical: moderateScale(10), borderRadius: moderateScale(14), flexDirection: 'row', alignItems: 'center' },
  slipBtnText: { color: COLORS.primaryDeep, fontWeight: '800', fontSize: moderateScale(12), marginLeft: moderateScale(8) },

  // Bank Card
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: moderateScale(16), paddingHorizontal: 4 },
  sectionTitle: { fontSize: moderateScale(16), fontWeight: '800', color: COLORS.text },
  seeAll: { fontSize: moderateScale(13), color: COLORS.primaryDeep, fontWeight: '700' },
  bankCard: { backgroundColor: '#FFF', borderRadius: moderateScale(24), padding: moderateScale(20), flexDirection: 'row', alignItems: 'center', marginBottom: moderateScale(24), ...SHADOWS.light },
  bankIcon: { width: moderateScale(50), height: moderateScale(50), borderRadius: moderateScale(16), backgroundColor: '#F5F3FF', justifyContent: 'center', alignItems: 'center', marginRight: moderateScale(16) },
  bankInfo: { flex: 1 },
  bankName: { fontSize: moderateScale(15), fontWeight: '800', color: COLORS.text },
  accNo: { fontSize: moderateScale(12), color: COLORS.textLight, marginTop: 4, fontWeight: '600' },
  verifiedBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#E8F5E9', paddingHorizontal: moderateScale(10), paddingVertical: moderateScale(6), borderRadius: moderateScale(10) },
  verifiedText: { fontSize: moderateScale(10), color: '#2ECC71', fontWeight: '800', marginLeft: 4 },

  // Stats
  statsRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: moderateScale(32) },
  statCard: { width: '48%', backgroundColor: '#FFF', borderRadius: moderateScale(24), padding: moderateScale(16), ...SHADOWS.light },
  statIcon: { width: moderateScale(36), height: moderateScale(36), borderRadius: moderateScale(10), justifyContent: 'center', alignItems: 'center', marginBottom: moderateScale(12) },
  statVal: { fontSize: moderateScale(18), fontWeight: '900', color: COLORS.text, marginBottom: 2 },
  statLabel: { fontSize: moderateScale(11), color: COLORS.textLight, fontWeight: '600' },

  // List
  listCard: { backgroundColor: '#FFF', borderRadius: moderateScale(24), padding: moderateScale(8), ...SHADOWS.light },
  slipItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: moderateScale(14), paddingHorizontal: moderateScale(12), borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  slipIcon: { width: moderateScale(44), height: moderateScale(44), borderRadius: moderateScale(12), backgroundColor: '#F9FAFB', justifyContent: 'center', alignItems: 'center', marginRight: moderateScale(12) },
  slipMain: { flex: 1, minWidth: 0 },
  slipMonth: { fontSize: moderateScale(15), fontWeight: '800', color: COLORS.text },
  slipDate: { fontSize: moderateScale(12), color: COLORS.textLight, fontWeight: '600', marginTop: 2 },
  slipEnd: { flexDirection: 'row', alignItems: 'center', marginLeft: moderateScale(10) },
  slipAmount: { fontSize: moderateScale(14), fontWeight: '800', color: COLORS.text, marginTop: 2 },
  downloadBtn: { width: moderateScale(36), height: moderateScale(36), borderRadius: moderateScale(18), backgroundColor: '#F9FAFB', justifyContent: 'center', alignItems: 'center' }
});

export default SalaryScreen;

