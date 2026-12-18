import React, { useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  handleSmartEmailChange,
  mobileApi,
  normalizeSmartEmail,
  saveSession,
  type MobileUser,
  type UserRoleSummary,
} from '../api';
import type { AppTheme } from '../theme';

interface Props {
  theme: AppTheme;
  keyboardHeight: number;
  onAuthenticated: (user: MobileUser, roleSummary: UserRoleSummary | null) => void;
}

export function AuthScreen({ theme, keyboardHeight, onAuthenticated }: Props) {
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('demo@smartweek.vn');
  const [password, setPassword] = useState('SmartWeek#2026');
  const [name, setName] = useState('');
  const [authError, setAuthError] = useState('');
  const [authSuccess, setAuthSuccess] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const handleAuthSubmit = async () => {
    setAuthError('');
    setAuthSuccess('');
    if (authMode === 'register') {
      if (name.trim().length < 2) {
        setAuthError('Họ và tên cần ít nhất 2 ký tự.');
        return;
      }
      if (password.length < 8) {
        setAuthError('Mật khẩu cần ít nhất 8 ký tự.');
        return;
      }
    }
    setAuthLoading(true);
    try {
      const finalEmail = normalizeSmartEmail(email);
      if (finalEmail !== email) setEmail(finalEmail);
      const res =
        authMode === 'login'
          ? await mobileApi.login(finalEmail, password)
          : await mobileApi.register(finalEmail, password, name.trim());

      if (authMode === 'register') {
        setAuthMode('login');
        setPassword('');
        setName('');
        setAuthSuccess(`✅ Tạo tài khoản ${finalEmail} thành công! Vui lòng đăng nhập để vào app.`);
        return;
      }

      await saveSession(res.data.user, res.data.accessToken, res.data.refreshToken);
      onAuthenticated(res.data.user, res.data.roleSummary || null);
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (!err?.status && /fetch|network|connect/i.test(msg)) {
        setAuthError('Không kết nối được tới máy chủ. Vui lòng kiểm tra mạng và thử lại.');
      } else {
        setAuthError(msg || 'Xác thực thất bại. Kiểm tra lại thông tin.');
      }
    } finally {
      setAuthLoading(false);
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={[
        styles.authContainer,
        keyboardHeight > 0 ? { paddingBottom: keyboardHeight + 24 } : null,
      ]}
      keyboardShouldPersistTaps="handled"
    >
      <Image
        source={require('../../assets/smartweek-logo.png')}
        style={{ width: 68, height: 68, borderRadius: 16, marginBottom: 12, alignSelf: 'center' }}
      />
      <Text style={[styles.authTitle, { color: theme.text }]}>SmartWeek Mobile</Text>
      <Text style={[styles.authSubtitle, { color: theme.textSubtle }]}>
        Lịch tuần thông minh & Trợ lý AI
      </Text>

      <View style={[styles.authTabs, { backgroundColor: theme.cardAlt }]}>
        <TouchableOpacity
          style={[styles.authTab, authMode === 'login' && { backgroundColor: theme.card }]}
          onPress={() => {
            setAuthMode('login');
            setAuthError('');
          }}
        >
          <Text style={[styles.authTabText, { color: authMode === 'login' ? theme.text : theme.textSubtle }]}>
            Đăng nhập
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.authTab, authMode === 'register' && { backgroundColor: theme.card }]}
          onPress={() => {
            setAuthMode('register');
            setAuthError('');
            if (email === 'demo@smartweek.vn') setEmail('');
            if (password === 'SmartWeek#2026') setPassword('');
          }}
        >
          <Text style={[styles.authTabText, { color: authMode === 'register' ? theme.text : theme.textSubtle }]}>
            Đăng ký
          </Text>
        </TouchableOpacity>
      </View>

      {authMode === 'register' ? (
        <TextInput
          style={[styles.input, { backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
          placeholder="Họ và tên"
          placeholderTextColor={theme.textSubtle}
          value={name}
          onChangeText={setName}
        />
      ) : null}

      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
        <TextInput
          style={[styles.input, { flex: 1, backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
          placeholder={authMode === 'register' ? 'id@smartweek.vn' : 'Tên đăng nhập hoặc Email (@smartweek.vn)'}
          placeholderTextColor={theme.textSubtle}
          autoCapitalize="none"
          keyboardType="email-address"
          value={email}
          onChangeText={(txt) => setEmail(handleSmartEmailChange(txt, email))}
        />
        {!email.includes('@') ? (
          <TouchableOpacity
            onPress={() => setEmail(normalizeSmartEmail(email || 'user'))}
            style={[styles.domainChip, { backgroundColor: theme.primarySoft, borderColor: theme.primary }]}
          >
            <Text style={{ fontSize: 11.5, fontWeight: '700', color: theme.primaryText }}>@smartweek.vn</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <TextInput
        style={[styles.input, { backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
        placeholder={authMode === 'register' ? 'Mật khẩu (tối thiểu 8 ký tự)' : 'Mật khẩu'}
        placeholderTextColor={theme.textSubtle}
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />

      {authSuccess ? <Text style={{ color: theme.success, fontSize: 12, fontWeight: '600' }}>{authSuccess}</Text> : null}
      {authError ? <Text style={{ color: theme.danger, fontSize: 12 }}>⚠️ {authError}</Text> : null}

      <TouchableOpacity
        style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
        onPress={() => void handleAuthSubmit()}
        disabled={authLoading}
      >
        <Text style={styles.primaryBtnText}>
          {authLoading ? 'Đang kết nối...' : authMode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.secondaryBtn, { backgroundColor: theme.primarySoft, borderColor: theme.border }]}
        onPress={() => {
          setEmail('demo@smartweek.vn');
          setPassword('SmartWeek#2026');
          setAuthMode('login');
        }}
      >
        <Text style={{ color: theme.primaryText, fontWeight: '600', fontSize: 13 }}>
          ⚡ Dùng tài khoản demo (demo@smartweek.vn)
        </Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  authContainer: { padding: 24, paddingTop: 44, gap: 10 },
  authTitle: { fontSize: 24, fontWeight: '800', textAlign: 'center' },
  authSubtitle: { fontSize: 12.5, textAlign: 'center', marginBottom: 8, lineHeight: 18 },
  authTabs: { flexDirection: 'row', borderRadius: 12, padding: 4, marginBottom: 4 },
  authTab: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  authTabText: { fontSize: 13, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  domainChip: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 11 },
  primaryBtn: { borderRadius: 10, paddingVertical: 12, alignItems: 'center', marginTop: 4 },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  secondaryBtn: { borderWidth: 1, borderRadius: 10, paddingVertical: 11, alignItems: 'center' },
});
