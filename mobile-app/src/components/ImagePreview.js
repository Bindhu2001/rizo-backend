import React, { useEffect, useState } from 'react';
import { View, Image, Modal, TouchableOpacity, ActivityIndicator, StyleSheet, Linking, Platform } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Sharing from 'expo-sharing';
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

// open(url, title, download?): a photo shows in the viewer, anything else opens outside the app. A photo that cannot
// be loaded in the app also opens outside it, as it did before the viewer.
// download: for a file the server shows only to a signed-in user (a website upload) — an async function that saves
// it with the login token and returns the local file uri (services/RevampApi.js). A photo is then shown from that
// file; a PDF / Word file goes to the phone's viewer apps (as Profile › Documents does).
// Render `viewer` next to the button (inside the same Modal, if the button is in one) so it shows on top.
// busy: a download is running (show a spinner on the button).
export const useAttachmentOpener = (onFail) => {
  const [preview, setPreview] = useState(null); // { uri, title, outside: link to open instead if it can't load }
  const [busy, setBusy] = useState(false);
  const fail = () => onFail && onFail();
  const openOutside = (url) => Linking.openURL(url).catch(fail);
  const open = async (url, title, download) => {
    if (!url || busy) return;
    const name = title || 'Attachment';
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
      await Sharing.shareAsync(fileUri, { mimeType: SHARE_TYPES[ext], UTI: ext === 'pdf' ? '.pdf' : undefined, dialogTitle: name });
    } catch (_) {
      fail();
    } finally {
      setBusy(false);
    }
  };
  const viewer = (
    <ImagePreviewModal
      preview={preview}
      onClose={() => setPreview(null)}
      onError={() => { const url = preview?.outside; setPreview(null); if (url) openOutside(url); else fail(); }}
    />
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
