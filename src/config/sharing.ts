import type { User } from 'firebase/auth';
import { getFirebaseConfig } from '../firebase';

/**
 * Tài khoản Google chính của chủ sở hữu lịch giảng dạy.
 */
export const OWNER_EMAIL = 'ngoquanghungqn@gmail.com';

/**
 * Firebase Auth UID của chủ sở hữu (tùy chọn cấu hình qua VITE_OWNER_UID hoặc điền trực tiếp).
 * Nếu để trống, ứng dụng tự động tra cứu từ bảng ánh xạ shared_owners/{OWNER_EMAIL}
 * ngay sau khi chủ sở hữu đăng nhập đồng bộ ít nhất 1 lần.
 */
export const OWNER_UID = (import.meta.env?.VITE_OWNER_UID?.trim() || '');

export function getEffectiveOwnerUid(): string {
  return getFirebaseConfig().ownerUid?.trim() || OWNER_UID;
}

/**
 * Danh sách email Google được cấp quyền Chia sẻ lịch (Chỉ xem - Read-only).
 * Khi đăng nhập bằng các email này, ứng dụng sẽ đọc trực tiếp từ dữ liệu của chủ sở hữu
 * tại users/{OWNER_UID}/data/lgd_state và khóa toàn bộ thao tác chỉnh sửa / ghi dữ liệu.
 */
export const VIEWER_EMAILS: string[] = [
  // Thêm email Google được phép xem lịch, ví dụ:
  // 'dongnghiep@gmail.com',
];

export function normalizeEmail(email?: string | null): string {
  return (email ?? '').trim().toLowerCase();
}

export function getNormalizedOwnerEmail(): string {
  return normalizeEmail(OWNER_EMAIL);
}

export function getStaticViewerEmails(): string[] {
  const owner = getNormalizedOwnerEmail();
  const unique = new Set<string>();
  for (const raw of VIEWER_EMAILS) {
    const clean = normalizeEmail(raw);
    if (clean && clean !== owner) {
      unique.add(clean);
    }
  }
  return Array.from(unique);
}

export function isOwnerUser(user: User | null | undefined): boolean {
  if (!user) return false;
  const effectiveOwnerUid = getEffectiveOwnerUid();
  if (effectiveOwnerUid && user.uid === effectiveOwnerUid) return true;
  const email = normalizeEmail(user.email);
  const ownerEmail = getNormalizedOwnerEmail();
  return Boolean(ownerEmail && email && email === ownerEmail);
}

export function isStaticViewerEmail(email?: string | null): boolean {
  const clean = normalizeEmail(email);
  if (!clean || clean === getNormalizedOwnerEmail()) return false;
  return getStaticViewerEmails().includes(clean);
}
