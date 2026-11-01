import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, Keyboard, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import DownloadCard from './src/components/DownloadCard';
import UrlCard from './src/components/UrlCard';
import VideoCard from './src/components/VideoCard';
import { downloadAndShare, fetchVideoInfo } from './src/services/api';
import { colors } from './src/theme';

export default function App() {
  const [url, setUrl] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('video');
  const [removeWatermark, setRemoveWatermark] = useState(false);
  const [activeId, setActiveId] = useState(null);
  const [progress, setProgress] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const controllerRef = useRef(null);
  const reveal = useRef(new Animated.Value(0)).current;

  useEffect(() => () => controllerRef.current?.abort(), []);

  async function loadVideo(nextUrl, isRefresh = false) {
    Keyboard.dismiss();
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setError('');
    if (isRefresh) setRefreshing(true); else setLoading(true);
    try {
      const data = await fetchVideoInfo(nextUrl, controller.signal);
      setInfo(data);
      setSourceUrl(nextUrl);
      setTab('video');
      setRemoveWatermark(false);
      reveal.setValue(0);
      Animated.spring(reveal, { toValue: 1, useNativeDriver: true, damping: 18, stiffness: 160 }).start();
    } catch (requestError) {
      if (requestError.name !== 'AbortError') {
        setInfo(null);
        setError(requestError.message || 'Could not fetch this video.');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  async function startDownload(item, id) {
    setActiveId(id);
    setProgress(0);
    try {
      await downloadAndShare({
        url: sourceUrl,
        title: info.title,
        format: item.id,
        quality: item.quality || item.bitrate,
        extension: item.ext,
        audio: tab === 'audio',
        removeWatermark: tab === 'video' && removeWatermark && info.watermarkRemovable,
      }, setProgress);
    } catch (downloadError) {
      Alert.alert('Download failed', downloadError.message || 'Please try again.');
    } finally {
      setActiveId(null);
      setProgress(0);
    }
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SafeAreaView edges={['top']} style={styles.safeArea}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl enabled={Boolean(info)} onRefresh={() => sourceUrl && loadVideo(sourceUrl, true)} refreshing={refreshing} tintColor={colors.brand600} />}
          >
            <View style={styles.header}>
              <View style={styles.logo}><Text style={styles.logoGlyph}>↓</Text></View>
              <Text style={styles.brand}>VidGrab</Text>
              <View style={styles.nativePill}><Text style={styles.nativeText}>MOBILE</Text></View>
            </View>

            <View style={styles.hero}>
              <Text style={styles.eyebrow}>FAST · FREE · NO SIGN-UP</Text>
              <Text style={styles.headline}>Your videos,{`\n`}ready to go.</Text>
              <Text style={styles.subhead}>Paste a link, choose your quality, then save or share it from your phone.</Text>
            </View>

            <UrlCard loading={loading} onChange={setUrl} onSubmit={loadVideo} value={url} />

            {error ? (
              <View accessibilityRole="alert" style={styles.errorCard}>
                <View style={styles.errorCopy}>
                  <Text style={styles.errorTitle}>Couldn't fetch video</Text>
                  <Text style={styles.errorMessage}>{error}</Text>
                </View>
                <Pressable accessibilityLabel="Dismiss error" onPress={() => setError('')}><Text style={styles.dismiss}>×</Text></Pressable>
              </View>
            ) : null}

            {loading ? <LoadingCard /> : null}

            {!loading && info ? (
              <Animated.View style={{ gap: 16, opacity: reveal, transform: [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }}>
                <VideoCard info={info} />
                <DownloadCard
                  activeId={activeId}
                  info={info}
                  onDownload={startDownload}
                  onTabChange={setTab}
                  onWatermarkChange={setRemoveWatermark}
                  progress={progress}
                  removeWatermark={removeWatermark}
                  tab={tab}
                />
              </Animated.View>
            ) : null}

            <View style={styles.notice}>
              <Text style={styles.noticeIcon}>⚖</Text>
              <Text style={styles.noticeText}>Only download content you own or have explicit permission to use. Follow the source platform's terms and local law.</Text>
            </View>
            <Text style={styles.footer}>VIDGRAB · ANDROID + iOS</Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function LoadingCard() {
  const pulse = useRef(new Animated.Value(0.35)).current;
  useEffect(() => {
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 0.8, duration: 700, useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0.35, duration: 700, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [pulse]);
  return <Animated.View style={[styles.loadingCard, { opacity: pulse }]}><View style={styles.loadingImage} /><View style={styles.loadingLine} /><View style={styles.loadingLineShort} /></Animated.View>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: colors.canvas },
  content: { paddingHorizontal: 18, paddingBottom: 36, gap: 16 },
  header: { height: 62, flexDirection: 'row', alignItems: 'center' },
  logo: { width: 34, height: 34, borderRadius: 11, backgroundColor: colors.brand600, alignItems: 'center', justifyContent: 'center' },
  logoGlyph: { color: '#FFFFFF', fontWeight: '900', fontSize: 22, marginTop: -2 },
  brand: { marginLeft: 9, color: colors.ink, fontWeight: '900', fontSize: 19, letterSpacing: -0.4 },
  nativePill: { marginLeft: 8, borderRadius: 7, paddingHorizontal: 7, paddingVertical: 3, backgroundColor: colors.brand50 },
  nativeText: { color: colors.brand700, fontSize: 8, letterSpacing: 0.8, fontWeight: '900' },
  hero: { paddingTop: 14, paddingBottom: 10 },
  eyebrow: { color: colors.brand600, fontWeight: '900', fontSize: 10, letterSpacing: 1.4 },
  headline: { marginTop: 9, color: colors.ink, fontSize: 39, lineHeight: 43, letterSpacing: -1.5, fontWeight: '900' },
  subhead: { marginTop: 12, maxWidth: 350, color: colors.body, fontSize: 15, lineHeight: 22 },
  errorCard: { flexDirection: 'row', alignItems: 'flex-start', borderWidth: 1, borderColor: '#FECDD3', borderRadius: 15, padding: 14, backgroundColor: colors.dangerBg },
  errorCopy: { flex: 1 },
  errorTitle: { color: colors.danger, fontWeight: '800', fontSize: 13 },
  errorMessage: { color: '#9F1239', marginTop: 4, fontSize: 12, lineHeight: 17 },
  dismiss: { color: colors.danger, fontSize: 23, lineHeight: 23, paddingLeft: 10 },
  loadingCard: { height: 250, borderRadius: 20, padding: 16, backgroundColor: '#E8EEF6' },
  loadingImage: { height: 158, borderRadius: 12, backgroundColor: '#CFD9E7' },
  loadingLine: { marginTop: 16, height: 14, width: '82%', borderRadius: 7, backgroundColor: '#CFD9E7' },
  loadingLineShort: { marginTop: 9, height: 11, width: '45%', borderRadius: 6, backgroundColor: '#CFD9E7' },
  notice: { marginTop: 8, flexDirection: 'row', alignItems: 'flex-start', borderRadius: 15, padding: 14, backgroundColor: '#F1F5F9' },
  noticeIcon: { color: colors.muted, fontSize: 16, marginRight: 10 },
  noticeText: { flex: 1, color: colors.muted, fontSize: 11, lineHeight: 16 },
  footer: { textAlign: 'center', marginTop: 10, color: '#94A3B8', fontSize: 9, letterSpacing: 1.2, fontWeight: '800' },
});
