import { Image, StyleSheet, Text, View } from 'react-native';
import { colors, shadow } from '../theme';
import { formatDuration } from '../utils/format';

export default function VideoCard({ info }) {
  const duration = formatDuration(info.duration);
  return (
    <View style={styles.card}>
      <View style={styles.imageShell}>
        {info.thumbnail ? <Image accessibilityLabel="Video thumbnail" resizeMode="cover" source={{ uri: info.thumbnail }} style={styles.image} /> : <View style={styles.placeholder}><Text style={styles.placeholderText}>No thumbnail</Text></View>}
        {duration ? <Text style={styles.duration}>{duration}</Text> : null}
      </View>
      <View style={styles.copy}>
        <Text numberOfLines={2} style={styles.title}>{info.title || 'Untitled video'}</Text>
        {info.uploader ? <Text numberOfLines={1} style={styles.uploader}>by {info.uploader}</Text> : null}
        <View style={styles.badges}>
          {info.platform ? <Text style={styles.badge}>{String(info.platform).toUpperCase()}</Text> : null}
          {info.watermarkRemovable ? <Text style={styles.cleanBadge}>CLEAN STREAM</Text> : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: '#EAF0F8', overflow: 'hidden', ...shadow },
  imageShell: { height: 190, backgroundColor: '#E2E8F0', position: 'relative' },
  image: { width: '100%', height: '100%' },
  placeholder: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  placeholderText: { color: colors.muted, fontSize: 13 },
  duration: { position: 'absolute', right: 10, bottom: 9, overflow: 'hidden', color: '#FFFFFF', backgroundColor: 'rgba(15,23,42,0.84)', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 4, fontSize: 11, fontWeight: '700' },
  copy: { padding: 16 },
  title: { color: colors.ink, fontSize: 18, lineHeight: 24, fontWeight: '800' },
  uploader: { color: colors.body, fontSize: 13, marginTop: 5 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 12 },
  badge: { overflow: 'hidden', color: colors.brand700, backgroundColor: colors.brand50, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4, fontSize: 10, fontWeight: '800' },
  cleanBadge: { overflow: 'hidden', color: colors.success, backgroundColor: colors.successBg, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4, fontSize: 10, fontWeight: '800' },
});
