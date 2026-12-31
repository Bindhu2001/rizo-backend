import React from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import Modal from './AppModal'; // closes by itself at sign-out
import { Image as ImageIcon, FileText, Camera, Trash2 } from 'lucide-react-native';
import { Text, tintBg, iconOnTint } from './AppText';
import { COLORS, moderateScale } from './Theme';
import { useTheme } from './ThemeContext';
import { useFooterPadding } from './KeyboardDoneBar';

// "Add file" chooser: Take Photo (the camera — only where the screen offers it: an expense bill, a leave document),
// Photo Library (the Photos app) or Choose File (the Files app: PDF / JPG). cameraNote: the line under Take Photo.
// Sign-up uses it too (edited by Bindhu 18-12-2026): title (default 'Add file'); onFiles left out = no Choose File
// (a profile photo must be a picture); photoNote = the line under Photo Library; onRemove = a red Remove row
// (removeLabel / removeNote); hint = a note under the options.
const AttachmentSourceSheet = ({
  visible, title = 'Add file', onCamera, cameraNote = 'Photograph the bill with the camera', onPhotos,
  photoNote = 'Pick a picture from your Photos', onFiles, onClose,
  onRemove, removeLabel = 'Remove', removeNote = 'Remove the current file', hint,
}) => {
  const theme = useTheme();
  const footerPad = useFooterPadding();
  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="slide" onRequestClose={onClose}>
      <View style={[s.overlay, { backgroundColor: theme.sheetOverlay }]}>
        <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} />
        <View style={[s.sheet, theme.sheetShadow, { backgroundColor: theme.card, paddingBottom: footerPad }]}>
          <View style={[s.handle, { backgroundColor: theme.border }]} />
          <Text style={[s.title, { color: theme.text }]}>{title}</Text>

          {!!onCamera && (
            <TouchableOpacity style={[s.row, { borderColor: theme.border }]} onPress={onCamera} activeOpacity={0.8} accessibilityLabel="Take Photo">
              <View style={[s.iconWrap, { backgroundColor: tintBg('#15803D', theme, '#DCFCE7') }]}><Camera color={iconOnTint('#15803D', theme)} size={20} /></View>
              <View style={{ flex: 1 }}>
                <Text style={[s.rowTitle, { color: theme.text }]}>Take Photo</Text>
                <Text style={[s.rowNote, { color: theme.textMuted }]}>{cameraNote}</Text>
              </View>
            </TouchableOpacity>
          )}

          <TouchableOpacity style={[s.row, { borderColor: theme.border }]} onPress={onPhotos} activeOpacity={0.8} accessibilityLabel="Photo Library">
            <View style={[s.iconWrap, { backgroundColor: tintBg(COLORS.primaryDeep, theme, '#EDE9FE') }]}><ImageIcon color={iconOnTint(COLORS.primaryDeep, theme)} size={20} /></View>
            <View style={{ flex: 1 }}>
              <Text style={[s.rowTitle, { color: theme.text }]}>Photo Library</Text>
              <Text style={[s.rowNote, { color: theme.textMuted }]}>{photoNote}</Text>
            </View>
          </TouchableOpacity>

          {!!onFiles && (
            <TouchableOpacity style={[s.row, { borderColor: theme.border }]} onPress={onFiles} activeOpacity={0.8} accessibilityLabel="Choose File">
              <View style={[s.iconWrap, { backgroundColor: tintBg('#DC2626', theme, '#FEE2E2') }]}><FileText color={iconOnTint('#DC2626', theme)} size={20} /></View>
              <View style={{ flex: 1 }}>
                <Text style={[s.rowTitle, { color: theme.text }]}>Choose File</Text>
                <Text style={[s.rowNote, { color: theme.textMuted }]}>PDF or JPG from your Files</Text>
              </View>
            </TouchableOpacity>
          )}

          {!!onRemove && (
            <TouchableOpacity style={[s.row, { borderColor: theme.border }]} onPress={onRemove} activeOpacity={0.8} accessibilityLabel={removeLabel}>
              <View style={[s.iconWrap, { backgroundColor: tintBg('#DC2626', theme, '#FEE2E2') }]}><Trash2 color={iconOnTint('#DC2626', theme)} size={20} /></View>
              <View style={{ flex: 1 }}>
                <Text style={[s.rowTitle, { color: '#DC2626' }]}>{removeLabel}</Text>
                <Text style={[s.rowNote, { color: theme.textMuted }]}>{removeNote}</Text>
              </View>
            </TouchableOpacity>
          )}

          {!!hint && <Text style={[s.hint, { color: theme.textMuted }]}>{hint}</Text>}

          <TouchableOpacity style={[s.cancel, { borderColor: theme.border }]} onPress={onClose} activeOpacity={0.8}>
            <Text style={[s.cancelText, { color: theme.text }]}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: moderateScale(24), borderTopRightRadius: moderateScale(24), paddingHorizontal: moderateScale(20), paddingTop: moderateScale(12) },
  handle: { width: moderateScale(40), height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: moderateScale(16) },
  title: { fontSize: moderateScale(18), fontWeight: '800', marginBottom: moderateScale(14), marginLeft: 4 },
  row: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: moderateScale(14), padding: moderateScale(14), marginBottom: moderateScale(10) },
  iconWrap: { width: moderateScale(40), height: moderateScale(40), borderRadius: moderateScale(12), justifyContent: 'center', alignItems: 'center', marginRight: moderateScale(12) },
  rowTitle: { fontSize: moderateScale(14), fontWeight: '700' },
  rowNote: { fontSize: moderateScale(11), marginTop: 2 },
  hint: { fontSize: moderateScale(11.5), lineHeight: moderateScale(16), marginBottom: moderateScale(10), marginHorizontal: 4 },
  cancel: { alignItems: 'center', paddingVertical: moderateScale(14), borderRadius: moderateScale(50), borderWidth: 1, marginTop: moderateScale(4) },
  cancelText: { fontSize: moderateScale(14), fontWeight: '700' },
});

export default AttachmentSourceSheet;
