import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, Header, IconTile, Input, OtpInput, Screen } from '@/components/common';
import { EMAIL_CODE_LENGTH, EMAIL_CODE_TTL_MINUTES } from '@/constants';
import { signOut } from '@/features/account';
import {
  WELCOME_ROUTE,
  cancelRegistration,
  changeEmail,
  getAuthState,
  getDemoHints,
  resendOtp,
  submitOtp,
  useAuth,
  useAuthGuard,
} from '@/features/auth';
import { useCountdown } from '@/hooks';
import { formatCountdown } from '@/utils/format';

/** Seconds until "Gửi lại mã" (from the session), 0 when it is available. */
const secondsUntil = (at: number | null): number => (at === null ? 0 : Math.max(0, Math.ceil((at - Date.now()) / 1000)));

/**
 * 03 Email verification (reference 1.8, OTP route): the 4-digit code emailed (no
 * SMS), valid 5 minutes, 5 tries, "Gửi lại mã" after a 60 s countdown. Two cases
 * (D-25), no skip:
 *  - after Register: the account does not exist yet; the right code creates it.
 *    "Đổi email" / "Huỷ đăng ký" go back to Register (nothing was created).
 *  - after an email change in Edit Profile (signed in): the right code confirms
 *    the new address. "Đổi email" edits it again; the customer can sign out.
 */
export default function OtpScreen() {
  const router = useRouter();
  const allowed = useAuthGuard('otp');
  const { account, pendingRegistration, emailCodeResendAt } = useAuth();
  const registering = pendingRegistration !== null;
  const email = pendingRegistration?.email ?? account?.email ?? '';
  const countdown = useCountdown(secondsUntil(emailCodeResendAt));
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [editingEmail, setEditingEmail] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [savingEmail, setSavingEmail] = useState(false);

  const verify = async (value = code) => {
    setError(undefined);
    setNotice(undefined);
    setVerifying(true);
    const result = await submitOtp(value);
    setVerifying(false);
    if (result.ok || result.route) router.replace(result.route!);
    else setError(result.message);
  };

  const resend = async () => {
    setResending(true);
    const result = await resendOtp();
    setResending(false);
    if (!result.ok && result.route) {
      router.replace(result.route); // the registration expired: Register explains it
      return;
    }
    setCode('');
    setError(undefined);
    setNotice(result.ok ? undefined : result.message);
    countdown.restart(result.resendAfterSeconds);
  };

  const saveEmail = async () => {
    setEmailError(undefined);
    setSavingEmail(true);
    const result = await changeEmail(newEmail);
    setSavingEmail(false);
    if (!result.ok) {
      setEmailError(result.message);
      return;
    }
    setEditingEmail(false);
    setCode('');
    setError(undefined);
    setNotice(undefined);
    countdown.restart(secondsUntil(getAuthState().emailCodeResendAt));
  };

  if (!allowed || (!registering && !account)) return null;
  const hints = __DEV__ ? getDemoHints() : null;
  return (
    <Screen padded={false} header={<Header />} contentStyle={{ paddingHorizontal: 20, gap: 22 }}>
      <View style={{ gap: 8 }}>
        <IconTile name="mail" size="xl" iconSize={26} />
        <AppText variant="title" style={{ marginTop: 6 }}>
          Xác minh email
        </AppText>
        <AppText variant="muted">
          Chúng tôi vừa gửi mã {EMAIL_CODE_LENGTH} số tới email{'\n'}
          <AppText variant="bodyStrong">{email}</AppText>
          {'\n'}Mã có hiệu lực trong {EMAIL_CODE_TTL_MINUTES} phút.
          {registering ? `\nTài khoản chỉ được tạo khi bạn nhập đúng mã. Quá ${EMAIL_CODE_TTL_MINUTES} phút, bạn cần đăng ký lại.` : null}
        </AppText>
      </View>
      <OtpInput
        value={code}
        length={EMAIL_CODE_LENGTH}
        onChangeText={(next) => {
          setCode(next);
          if (error) setError(undefined);
          if (next.length === EMAIL_CODE_LENGTH && !verifying) void verify(next);
        }}
        error={error}
        disabled={verifying}
        autoFocus
      />
      <AppText variant="caption" style={{ textAlign: 'center' }}>
        {notice ??
          (countdown.isDone ? (
            'Chưa nhận được mã? Kiểm tra cả mục Spam, hoặc gửi lại mã.'
          ) : (
            <>
              Chưa nhận được mã? Gửi lại sau{' '}
              <AppText variant="label" color="primaryDark" style={{ fontSize: 11.5 }}>
                {formatCountdown(countdown.remaining)}
              </AppText>
            </>
          ))}
      </AppText>
      <View style={{ gap: 10 }}>
        <Button
          label="Xác nhận"
          loading={verifying}
          disabled={code.length < EMAIL_CODE_LENGTH}
          onPress={() => void verify()}
        />
        <Button
          label="Gửi lại mã"
          variant={countdown.isDone ? 'secondary' : 'neutral'}
          disabled={!countdown.isDone || verifying}
          loading={resending}
          onPress={resend}
        />
      </View>

      {editingEmail && !registering ? (
        <View style={{ gap: 10 }}>
          <Input
            label="Email mới"
            icon="mail"
            value={newEmail}
            onChangeText={setNewEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            error={emailError}
          />
          <Button label="Gửi mã tới email này" variant="secondary" loading={savingEmail} disabled={!newEmail.trim()} onPress={saveEmail} />
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 22 }}>
        <AppText
          variant="label"
          color="primaryDark"
          accessibilityRole="button"
          onPress={() => {
            if (registering) {
              router.replace(cancelRegistration().route); // fix the email on Register
              return;
            }
            setEditingEmail((open) => !open);
            setNewEmail('');
            setEmailError(undefined);
          }}>
          {editingEmail ? 'Giữ email này' : 'Đổi email'}
        </AppText>
        <AppText
          variant="label"
          color="textMuted"
          accessibilityRole="button"
          onPress={() => {
            if (registering) {
              cancelRegistration();
              router.replace(WELCOME_ROUTE);
            } else router.replace(signOut());
          }}>
          {registering ? 'Huỷ đăng ký' : 'Đăng xuất'}
        </AppText>
      </View>

      {hints ? (
        <AppText variant="caption" style={{ textAlign: 'center' }}>
          {hints.emailCode ? `Mã demo (dev): ${hints.emailCode}` : 'Dev: mã được gửi qua email (SMTP) hoặc in ở log của server.'}
        </AppText>
      ) : null}
    </Screen>
  );
}
