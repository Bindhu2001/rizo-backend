import React, { useEffect, useState } from 'react';
import { View, Image, TouchableOpacity, ActivityIndicator, StyleSheet, Linking, Platform } from 'react-native';
import { duringSheet } from '../services/SystemSheet';
import Modal from './AppModal'; // closes by itself at sign-out
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import PdfViewerModal from './PdfViewerModal';
import { X } from 'lucide-react-native';
import { Text } from './AppText';
import { moderateScale } from './Theme';

// An attachment that is already saved (My Leave, My Expense, Approvals › Expense, Profile documents): a photo opens
// full-screen inside the app, anything else (PDF, Word...) opens outside it as before.
// The not-yet-sent attachment on a form uses components/FileThumbnail.js instead.

export const isImageName = (nameOrUrl) =>
  /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(String(nameOrUrl || '').split('?')[0].trim());

// preview: { uri, title } or null. onError: the picture could not be loaded.
export const ImagePreviewModal = ({ preview, onClose, onError }) => {
  const [loading, setLoading] = useState(true);
  const insets = useSafeAreaInsets();
  useEffect(() => { if (preview) setLoading(true); }, [preview?.uri]);
  return (
    <Modal visible={!!preview} transparent={false} statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      {/* iOS: inside a Modal the SafeAreaView reads a 0 top inset, so the file name sat on the clock/battery row and the
          close button under the status bar could not be tapped (user 2026-12-14). Take the gaps from the app-level insets
          instead, as the Visits screens do. Android unchanged. */}
      <SafeAreaView
        style={[s.wrap, Platform.OS === 'ios' && { paddingTop: insets.top, paddingBottom: insets.bottom }]}
        edges={Platform.OS === 'ios' ? [] : ['top', 'bottom']}
      >
        <View style={s.head}>
          <Text style={s.title} numberOfLines={1}>{preview?.title || ''}</Text>
          <TouchableOpacity onPress={onClose} style={s.close} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityLabel="Close">
            <X color="#FFF" size={22} />
          </TouchableOpacity>
        </View>
        {!!preview && (
          <View style={s.body}>
            <Image
              source={{ uri: preview.uri }}
              style={s.image}
              resizeMode="contain"
              onLoadEnd={() => setLoading(false)}
              onError={onError}
            />
            {loading && <ActivityIndicator style={StyleSheet.absoluteFill} color="#FFF" size="large" />}
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
};

const SHARE_TYPES = {
  pdf: 'application/pdf', doc: 'application/msword', xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

// edited by Bindhu 18-12-2026: a PDF opens inside the app too (components/PdfViewerModal.js, as payslips do), not in
// the browser (user 2026-12-18: leave / expense PDFs opened in the browser, an expense one on a sign-in page). The
// app downloads it first (with the login token when `download` is given), so a file behind the website's sign-in is
// never sent to the browser; something that isn't a PDF (a sign-in page) = could not open. File names in links are
// URL-encoded: a picked PDF keeps its own name ("Bill (1).pdf"), and the space broke the link.
export const isPdfName = (nameOrUrl) => /\.pdf$/i.test(String(nameOrUrl || '').split('?')[0].trim());

// Each path part encoded once (already-encoded ones are left as they are); the query is kept as given
export const encodeFileUrl = (url) => {
  const s = String(url || '').trim();
  const m = s.match(/^(https?:\/\/[^/]+)(\/[^?]*)?(\?.*)?$/i);
  if (!m) return s;
  const path = (m[2] || '').split('/').map((part) => {
    try { return encodeURIComponent(decodeURIComponent(part)); } catch (_) { return encodeURIComponent(part); }
  }).join('/');
  return `${m[1]}${path}${m[3] || ''}`;
};

// A plain link saved into the cache folder; its file uri. Throws when it can't be downloaded.
export const downloadPlain = async (url) => {
  const name = `attachment_${String(url).split('?')[0].split('/').pop() || 'file'}`.replace(/[^A-Za-z0-9._-]/g, '_');
  const dest = `${FileSystem.cacheDirectory}${name}`;
  await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
  const res = await FileSystem.downloadAsync(url, dest);
  if (res.status !== 200) {
    await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
    throw new Error(`HTTP ${res.status}`);
  }
  return res.uri;
};

// Starts with "%PDF" (base64 JVBER): a real PDF, not a sign-in / error page saved under the file's name
export const isPdfFile = async (uri) => {
  try {
    const head = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64, position: 0, length: 8 });
    return head.startsWith('JVBER');
  } catch (_) {
    return false;
  }
};

// open(url, title, download?): a photo shows in the photo viewer and a PDF in the app's PDF viewer; anything else
// (Word, Excel) opens outside the app. A photo that cannot be loaded in the app also opens outside it.
// download: for a file the server shows only to a signed-in user (a website upload) — an async function that saves
// it with the login token and returns the local file uri (services/RevampApi.js). A photo / PDF is then shown from
// that file; a Word / Excel file goes to the phone's viewer apps.
// Render `viewer` next to the button (inside the same Modal, if the button is in one) so it shows on top.
// busy: a download is running (show a spinner on the button).
export const useAttachmentOpener = (onFail) => {
  const [preview, setPreview] = useState(null); // { uri, title, outside: link to open instead if it can't load }
  const [pdf, setPdf] = useState(null); // { uri, title }: a PDF shown inside the app
  const [busy, setBusy] = useState(false);
  const fail = () => onFail && onFail();
  const openOutside = (url) => Linking.openURL(url).catch(fail);
  const open = async (rawUrl, title, download) => {
    if (!rawUrl || busy) return;
    const url = encodeFileUrl(rawUrl);
    const name = title || 'Attachment';
    if (isPdfName(url)) {
      setBusy(true);
      try {
        const fileUri = download ? await download() : await downloadPlain(url);
        if (!(await isPdfFile(fileUri))) { fail(); return; }
        setPdf({ uri: fileUri, title: name });
      } catch (_) {
        fail();
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!download) {
      if (isImageName(url)) { setPreview({ uri: url, title: name, outside: url }); return; }
      openOutside(url);
      return;
    }
    setBusy(true);
    try {
      const fileUri = await download();
      if (isImageName(url)) { setPreview({ uri: fileUri, title: name, outside: null }); return; }
      const ext = ((String(url).split('?')[0].match(/\.([A-Za-z0-9]+)$/) || [])[1] || '').toLowerCase();
      if (!(await Sharing.isAvailableAsync())) { fail(); return; }
      await duringSheet(Sharing.shareAsync(fileUri, { mimeType: SHARE_TYPES[ext], UTI: ext === 'pdf' ? '.pdf' : undefined, dialogTitle: name }));
    } catch (_) {
      fail();
    } finally {
      setBusy(false);
    }
  };
  const sharePdf = async () => {
    if (!pdf?.uri) return;
    try {
      if (await Sharing.isAvailableAsync()) await duringSheet(Sharing.shareAsync(pdf.uri, { mimeType: 'application/pdf', UTI: '.pdf', dialogTitle: pdf.title }));
    } catch (_) {}
  };
  const viewer = (
    <>
      <ImagePreviewModal
        preview={preview}
        onClose={() => setPreview(null)}
        onError={() => { const url = preview?.outside; setPreview(null); if (url) openOutside(url); else fail(); }}
      />
      <PdfViewerModal visible={!!pdf} uri={pdf?.uri} title={pdf?.title || ''} onClose={() => setPdf(null)} onShare={sharePdf} />
    </>
  );
  return { open, viewer, busy };
};

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#000' },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: moderateScale(12), paddingVertical: moderateScale(10), gap: moderateScale(10) },
  title: { flex: 1, color: '#FFF', fontSize: moderateScale(15), fontWeight: '700' },
  close: { width: moderateScale(40), height: moderateScale(40), borderRadius: moderateScale(20), backgroundColor: 'rgba(255,255,255,0.18)', justifyContent: 'center', alignItems: 'center' },
  body: { flex: 1, justifyContent: 'center' },
  image: { flex: 1, width: '100%' },
});
