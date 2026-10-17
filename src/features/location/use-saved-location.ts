import { useEffect, useState } from 'react';
import { useAuth } from '@/features/auth/use-auth';
import { isBackendEnabled, request } from '@/services/http/client';
import type { GeoPoint } from '@/types';
import { startCustomerLocation } from './customer-location';

interface AddressMatch { point: GeoPoint; label: string }
interface SavedLocation { address: string; point: GeoPoint }

export function useSavedLocation() {
  const { account, area } = useAuth();
  const accountId = account?.id;
  const [address, setAddress] = useState('');
  const [point, setPoint] = useState<GeoPoint | null>(null);
  const [matches, setMatches] = useState<AddressMatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    if (!isBackendEnabled || !accountId) { void Promise.resolve().then(() => { if (active) setLoading(false); }); return () => { active = false; }; }
    void request<SavedLocation | null>('GET', '/location/saved').then((saved) => {
      if (active) { setAddress(saved?.address ?? ''); setPoint(saved?.point ?? null); }
    }).catch(() => { if (active) setError('Không tải được vị trí đã lưu. Hãy mở lại trang để thử lại.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [accountId]);

  const lookup = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const found = await request<AddressMatch[]>('POST', '/location/search', { address: `${address}, Việt Nam` });
      setMatches(found);
      if (!found.length) setError('Không tìm thấy địa chỉ. Thêm số nhà, đường, quận và thành phố rồi thử lại.');
    } catch { setError('Không tra cứu được địa chỉ. Hãy thử lại sau.'); }
    finally { setBusy(false); }
  };
  const save = async (clear = false) => {
    if (!account || (!clear && !point)) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await request('POST', '/location/saved', { address: clear ? '' : address, point: clear ? null : point });
      if (clear) { setAddress(''); setPoint(null); setMatches([]); }
      void startCustomerLocation(account.id, area?.id ?? null);
      setMessage(clear ? 'Đã xoá địa chỉ mặc định. Khi không có GPS, ứng dụng dùng khu vực tài khoản.' : 'Đã lưu vị trí mặc định cho tài khoản. GPS vẫn được ưu tiên khi có sẵn.');
    } catch { setError('Không lưu được vị trí. Hãy thử lại.'); }
    finally { setBusy(false); }
  };
  return { enabled: isBackendEnabled, address, point, matches, loading, busy, error, message, lookup, save,
    changeAddress: (value: string) => { setAddress(value); setPoint(null); setMatches([]); setMessage(''); },
    selectMatch: (match: AddressMatch) => { setAddress(match.label); setPoint(match.point); setMatches([]); },
  };
}
