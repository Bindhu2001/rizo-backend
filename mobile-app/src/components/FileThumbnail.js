import React, { useState } from 'react';
import { View, Image, TouchableOpacity, StyleSheet } from 'react-native';
import Modal from './AppModal'; // closes by itself at sign-out
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FileText, X } from 'lucide-react-native';
import { Text } from './AppText';
import { moderateScale } from './Theme';
import { useTheme } from './ThemeContext';

// An attached file on the Leave / Expense form, before it is sent: a photo shows as a small picture of itself
// (tap it to see it full-size and check it is readable), a PDF as the red file icon. The red ✕ removes it.
// onOpenPdf (optional): a tap on the PDF icon calls it, for a form that shows the PDF (sign-up's documents).
// file: { uri, name, mimeType } as DocumentPicker / services/AttachmentPicker.js give it.

const isPdfFile = (file) => file?.mimeType === 'application/pdf' || /\.pdf$/i.test(file?.name || '');
const isImageFile = (file) => !isPdfFile(file) && !!file?.uri
  && (/^image\//.test(file?.mimeType || '') || /\.(jpe?g|png|heic|heif|webp)$/i.test(file?.name || ''));

const FileThumbnail = ({ file, onRemove, onOpenPdf }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false); // the picture could not be shown: fall back to the file type
  const isPDF = isPdfFile(file);
  const showImage = isImageFile(file) && !broken;
  const canOpenPdf = isPDF && !!onOpenPdf;
  const ext = (file?.name || '').split('.').pop()?.toUpperCase() || 'IMG';

  return (
    <View style={s.wrap}>
      <TouchableOpacity
        activeOpacity={0.8}
        disabled={!showImage && !canOpenPdf}
        onPress={() => (canOpenPdf ? onOpenPdf() : setOpen(true))}
        accessibilityLabel={showImage || canOpenPdf ? `Preview ${file.name || (isPDF ? 'PDF' : 'photo')}` : file?.name}
        style={[s.thumb, { backgroundColor: isPDF ? '#FEE2E2' : theme.cardSoft, borderColor: theme.border }]}
      >
        {isPDF ? <FileText color="#DC2626" size={22} />
          : showImage ? <Image source={{ uri: file.uri }} style={s.img} resizeMode="cover" onError={() => setBroken(true)} />
            : <Text style={[s.ext, { color: theme.isDark ? '#93C5FD' : '#1D4ED8' }]}>{ext}</Text>}
      </TouchableOpacity>
      <TouchableOpacity style={s.remove} onPress={onRemove} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityLabel="Remove file">
        <X color="#FFF" size={10} />
      </TouchableOpacity>
      <Text style={[s.name, { color: theme.textLight }]} numberOfLines={1}>{file?.name}</Text>

      {showImage && (
        <Modal visible={open} transparent statusBarTranslucent animationType="fade" onRequestClose={() => setOpen(false)}>
          <View style={s.overlay}>
            <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={() => setOpen(false)} />
            <Image source={{ uri: file.uri }} style={s.full} resizeMode="contain" />
            <Text style={[s.fullName, { bottom: insets.bottom + moderateScale(24) }]} numberOfLines={1}>{file.name}</Text>
            <TouchableOpacity
              style={[s.close, { top: insets.top + moderateScale(12) }]}
              onPress={() => setOpen(false)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel="Close preview"
            >
              <X color="#FFF" size={22} />
            </TouchableOpacity>
          </View>
        </Modal>
      )}
    </View>
  );
};

const s = StyleSheet.create({
  wrap: { width: moderateScale(72), marginRight: moderateScale(10), alignItems: 'center', overflow: 'visible', paddingTop: moderateScale(10) },
  thumb: { width: moderateScale(64), height: moderateScale(64), borderRadius: moderateScale(10), justifyContent: 'center', alignItems: 'center', borderWidth: 1, overflow: 'hidden' },
  img: { width: '100%', height: '100%' },
  ext: { fontSize: moderateScale(11), fontWeight: '900' },
  name: { fontSize: moderateScale(9), marginTop: 4, textAlign: 'center', maxWidth: 70 },
  remove: { position: 'absolute', top: moderateScale(10) - 8, right: moderateScale(4) - 8, width: moderateScale(22), height: moderateScale(22), borderRadius: moderateScale(11), backgroundColor: '#EF4444', justifyContent: 'center', alignItems: 'center' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', justifyContent: 'center', alignItems: 'center' },
  full: { width: '100%', height: '80%' },
  fullName: { position: 'absolute', left: moderateScale(24), right: moderateScale(24), color: '#E5E7EB', fontSize: moderateScale(12), textAlign: 'center' },
  close: { position: 'absolute', right: moderateScale(16), width: moderateScale(40), height: moderateScale(40), borderRadius: moderateScale(20), backgroundColor: 'rgba(255,255,255,0.18)', justifyContent: 'center', alignItems: 'center' },
});

export default FileThumbnail;
