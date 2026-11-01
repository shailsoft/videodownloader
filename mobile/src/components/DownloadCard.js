import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { colors, shadow } from '../theme';
import { formatBytes } from '../utils/format';

export default function DownloadCard({ info, tab, onTabChange, removeWatermark, onWatermarkChange, activeId, progress, onDownload }) {
  const items = tab === 'video' ? (info.formats || []) : (info.audioFormats || []);
  return (
    <View style={styles.card}>
      <View accessibilityRole="tablist" style={styles.tabs}>
        {['video', 'audio'].map((item) => {
          const selected = tab === item;
          return (
            <Pressable accessibilityRole="tab" accessibilityState={{ selected }} key={item} onPress={() => onTabChange(item)} style={[styles.tab, selected && styles.activeTab]}>
              <Text style={[styles.tabText, selected && styles.activeTabText]}>{item === 'video' ? 'Video' : 'Audio (MP3)'}</Text>
            </Pressable>
          );
        })}
      </View>

      {tab === 'video' && info.watermarkRemovable ? (
        <View style={styles.switchRow}>
          <View style={styles.switchCopy}>
            <Text style={styles.switchTitle}>Without watermark</Text>
            <Text style={styles.switchHint}>Uses the platform's available clean stream.</Text>
          </View>
          <Switch onValueChange={onWatermarkChange} trackColor={{ false: '#CBD5E1', true: colors.brand500 }} value={removeWatermark} />
        </View>
      ) : null}

      {items.length === 0 ? <Text style={styles.empty}>No {tab} formats available.</Text> : items.map((item, index) => {
        const id = `${tab}-${item.id}`;
        const busy = activeId === id;
        return (
          <View key={id} style={[styles.row, index > 0 && styles.rowBorder]}>
            <View style={styles.itemCopy}>
              <Text style={styles.quality}>{tab === 'video' ? item.quality : `${item.bitrate} kbps`} <Text style={styles.ext}>{String(item.ext || (tab === 'audio' ? 'mp3' : 'mp4')).toUpperCase()}</Text></Text>
              <Text style={styles.size}>{busy && progress > 0 ? `${Math.round(progress * 100)}% downloaded` : formatBytes(item.filesize)}{tab === 'video' && !item.hasAudio ? ' · audio merged' : ''}</Text>
              {busy && progress > 0 ? <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%` }]} /></View> : null}
            </View>
            <Pressable accessibilityRole="button" disabled={Boolean(activeId)} onPress={() => onDownload(item, id)} style={({ pressed }) => [styles.downloadButton, Boolean(activeId) && styles.disabled, pressed && styles.pressed]}>
              {busy ? <ActivityIndicator color="#FFFFFF" size="small" /> : <Text style={styles.downloadText}>Download</Text>}
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: '#EAF0F8', padding: 16, ...shadow },
  tabs: { alignSelf: 'flex-start', flexDirection: 'row', borderRadius: 11, padding: 4, backgroundColor: '#F1F5F9' },
  tab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 },
  activeTab: { backgroundColor: '#FFFFFF' },
  tabText: { color: colors.muted, fontSize: 13, fontWeight: '700' },
  activeTabText: { color: colors.ink },
  switchRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 15, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  switchCopy: { flex: 1, paddingRight: 8 },
  switchTitle: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  switchHint: { color: colors.muted, fontSize: 11, marginTop: 2 },
  row: { minHeight: 76, flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  rowBorder: { borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  itemCopy: { flex: 1, paddingRight: 10 },
  quality: { color: colors.ink, fontSize: 14, fontWeight: '800' },
  ext: { color: colors.muted, fontSize: 10, fontWeight: '700' },
  size: { color: colors.muted, fontSize: 11, marginTop: 4 },
  progressTrack: { height: 3, marginTop: 7, borderRadius: 2, backgroundColor: colors.brand100, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: colors.brand600 },
  downloadButton: { minWidth: 92, height: 39, borderRadius: 10, paddingHorizontal: 12, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.brand600 },
  downloadText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  empty: { color: colors.muted, textAlign: 'center', paddingVertical: 30, fontSize: 13 },
  disabled: { opacity: 0.45 },
  pressed: { backgroundColor: colors.brand700 },
});
