import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Avatar } from '@/components/account';
import { AppText, BottomActionBar, Badge, Button, Card, ErrorState, Header, Input, ListRow, Screen } from '@/components/common';
import { Spacing } from '@/constants';
import { getInitial, updateProfile } from '@/features/account';
import { useAuth } from '@/features/auth';
import { useAreas } from '@/features/location';
import { useSavedLocation } from '@/features/location/use-saved-location';
import { Linking } from 'react-native';
import { useBack } from '@/hooks';
import { formatPhone } from '@/utils/format';

/**
 * 10.2 Edit Profile (reference): name, email and default area are editable
 * (`updateProfile`). A new email must be verified again with a 4-digit code (D-25):
 * after saving, the customer goes to the code screen. The phone is read-only (it is
 * not verified: there is no SMS). Birth date and change-password are not part of the user model.
 */
export default function EditProfileScreen() {
  const router = useRouter();
  const goBack = useBack('/account');
  const { profile, area, account } = useAuth();
  const { areas, status: areasStatus, reload } = useAreas();
  const savedLocation = useSavedLocation();
  const [name, setName] = useState(profile?.name ?? '');
  const [areaId, setAreaId] = useState(area?.id ?? '');
  const [email, setEmail] = useState(profile?.email ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: string; message: string } | undefined>();
  const header = <Header title="Thông tin cá nhân" onBack={goBack} />;

  useEffect(() => {
    if (!areaId && area) setAreaId(area.id);
  }, [area, areaId]);

  if (!profile) {
    return (
      <Screen header={header}>
        <ErrorState title="Chưa có hồ sơ" message="Hãy đăng nhập lại để sửa thông tin." primaryAction={{ label: 'Quay lại', onPress: goBack }} />
      </Screen>
    );
  }

  const emailChanged = email.trim().toLowerCase() !== profile.email;
  const changed = name.trim() !== profile.name || areaId !== (area?.id ?? '') || emailChanged;
  const save = async () => {
    setBusy(true);
    setError(undefined);
    const result = await updateProfile({ name, areaId, email });
    setBusy(false);
    if (!result.ok) setError({ field: result.field, message: result.message });
    else if (result.verifyEmail) router.replace(result.route); // the new address needs its code
    else router.back();
  };

  return (
    <Screen
      header={header}
      footer={
        <BottomActionBar>
          {error?.field === 'form' || error?.field === 'area' ? (
            <AppText variant="bodyStrong" color="danger" style={{ fontSize: 11.5 }}>
              {error.message}
            </AppText>
          ) : null}
          <Button label="Lưu thay đổi" loading={busy} disabled={!changed} onPress={save} />
        </BottomActionBar>
      }>
      <View style={{ gap: Spacing.md, paddingBottom: Spacing.lg }}>
        <View style={{ alignItems: 'center', paddingVertical: Spacing.s10 }}>
          <Avatar initial={getInitial(name || profile.name)} size={88} />
        </View>
        <Input
          label="Họ và tên"
          value={name}
          onChangeText={setName}
          autoCapitalize="words"
          error={error?.field === 'name' ? error.message : undefined}
        />
        <Input label="Số điện thoại" value={formatPhone(profile.phone)} disabled />
        {savedLocation.enabled && <Card style={{ gap: Spacing.sm }}>
          <AppText variant="cardTitle">Địa chỉ mặc định để tính khoảng cách</AppText>
          <AppText variant="caption" color="textMuted">Khi không có GPS, EcoBite dùng vị trí này. Không dùng làm địa chỉ giao hàng. Nhập địa chỉ đầy đủ rồi chọn đúng kết quả.</AppText>
          <Input label="Địa chỉ" value={savedLocation.address} disabled={savedLocation.busy || savedLocation.loading} onChangeText={savedLocation.changeAddress} placeholder="Số nhà, đường, quận, thành phố" />
          <Button label="Tìm vị trí địa chỉ" variant="soft" loading={savedLocation.busy} disabled={savedLocation.loading || savedLocation.address.trim().length < 3} onPress={() => void savedLocation.lookup()} />
          {savedLocation.matches.map((match, i) => <ListRow icon="pin" key={`${match.point.latitude}:${match.point.longitude}:${i}`} title={match.label} onPress={() => savedLocation.selectMatch(match)} divider />)}
          {savedLocation.point && <>
            <AppText variant="caption">Vị trí đã chọn: {savedLocation.point.latitude.toFixed(5)}, {savedLocation.point.longitude.toFixed(5)}</AppText>
            <Button label="Kiểm tra trên bản đồ" variant="neutral" size="xs" onPress={() => { const p = savedLocation.point!; void Linking.openURL(`https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=17/${p.latitude}/${p.longitude}`); }} />
          </>}
          {!!savedLocation.error && <AppText variant="caption" color="danger">{savedLocation.error}</AppText>}
          {!!savedLocation.message && <AppText variant="caption">{savedLocation.message}</AppText>}
          <Button label="Lưu vị trí mặc định" loading={savedLocation.busy} disabled={!savedLocation.point || savedLocation.loading} onPress={() => void savedLocation.save()} />
          <Button label="Xoá địa chỉ mặc định" variant="neutral" disabled={savedLocation.busy || savedLocation.loading} onPress={() => void savedLocation.save(true)} />
          <AppText variant="caption" color="textMuted">Tra cứu gửi địa chỉ bạn nhập tới Photon · © OpenStreetMap contributors. GPS chỉ dùng trên thiết bị.</AppText>
        </Card>}
        <Input
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          right={!emailChanged && account?.emailVerified ? <Badge label="Đã xác minh" tone="green" /> : undefined}
          helper={emailChanged ? 'Email mới cần xác minh lại bằng mã 4 số gửi tới địa chỉ đó' : undefined}
          error={error?.field === 'email' ? error.message : undefined}
        />

        <AppText variant="label" color="textMuted" style={{ marginTop: Spacing.xs }}>
          Khu vực mặc định
        </AppText>
        {areasStatus === 'error' ? (
          <ErrorState title="Không tải được khu vực" message="Kiểm tra kết nối rồi thử lại nhé." primaryAction={{ label: 'Thử lại', onPress: reload }} />
        ) : (
          <Card style={{ paddingVertical: 2 }}>
            {areas.map((a, i) => (
              <ListRow key={a.id} icon="pin" title={a.name} subtitle={a.city} selected={a.id === areaId} divider={i > 0} onPress={() => setAreaId(a.id)} />
            ))}
          </Card>
        )}
      </View>
    </Screen>
  );
}
