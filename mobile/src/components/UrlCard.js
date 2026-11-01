import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { colors, shadow } from '../theme';
import { detectPlatform, isValidUrl } from '../utils/format';

export default function UrlCard({ value, onChange, onSubmit, loading }) {
  const [touched, setTouched] = useState(false);
  const valid = isValidUrl(value);
  const showError = touched && value.length > 0 && !valid;
  const platform = valid ? detectPlatform(value) : null;

  async function paste() {
    const text = await Clipboard.getStringAsync();
    if (text) onChange(text.trim());
  }

  function submit() {
    setTouched(true);
    if (valid && !loading) onSubmit(value.trim());
  }

  return (
    <View style={styles.card}>
      <Text style={styles.label}>Video link</Text>
      <View style={[styles.inputShell, showError && styles.inputError]}>
        <TextInput
          accessibilityLabel="Video URL"
          autoCapitalize="none"
          autoCorrect={false}
          inputMode="url"
          onBlur={() => setTouched(true)}
          onChangeText={onChange}
          onSubmitEditing={submit}
          placeholder="YouTube, Instagram, TikTok…"
          placeholderTextColor="#94A3B8"
          returnKeyType="go"
          style={styles.input}
          value={value}
        />
        <Pressable accessibilityRole="button" onPress={paste} style={styles.pasteButton}>
          <Text style={styles.pasteText}>Paste</Text>
        </Pressable>
      </View>

      <View style={styles.hintRow}>
        {showError ? <Text style={styles.error}>Enter a valid http(s) URL.</Text> : null}
        {!showError && platform ? <Text style={styles.badge}>{platform}</Text> : null}
      </View>

      <Pressable
        accessibilityRole="button"
        disabled={!valid || loading}
        onPress={submit}
        style={({ pressed }) => [styles.fetchButton, (!valid || loading) && styles.disabled, pressed && valid && styles.pressed]}
      >
        {loading ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.fetchText}>Fetch video</Text>}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: '#EAF0F8', padding: 16, ...shadow },
  label: { color: colors.ink, fontWeight: '700', fontSize: 14, marginBottom: 8 },
  inputShell: { minHeight: 54, borderWidth: 1.5, borderColor: colors.border, borderRadius: 13, flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF' },
  inputError: { borderColor: '#FB7185' },
  input: { color: colors.ink, fontSize: 15, flex: 1, paddingHorizontal: 14, paddingVertical: 13 },
  pasteButton: { paddingHorizontal: 12, paddingVertical: 8, marginRight: 5, borderRadius: 9, backgroundColor: colors.brand50 },
  pasteText: { color: colors.brand700, fontWeight: '700', fontSize: 12 },
  hintRow: { height: 31, justifyContent: 'center', alignItems: 'flex-start' },
  badge: { overflow: 'hidden', color: colors.brand700, backgroundColor: colors.brand50, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 3, fontSize: 11, fontWeight: '700' },
  error: { color: colors.danger, fontSize: 12 },
  fetchButton: { height: 50, borderRadius: 13, backgroundColor: colors.brand600, justifyContent: 'center', alignItems: 'center' },
  disabled: { opacity: 0.42 },
  pressed: { backgroundColor: colors.brand700, transform: [{ scale: 0.99 }] },
  fetchText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
});
