export type AppSection = 'home' | 'discover' | 'create' | 'live' | 'messages' | 'profile';

export type PostType = 'short' | 'long' | 'image' | 'text';
export type PostVisibility = 'public' | 'followers' | 'private';
export type ReportTargetType = 'post' | 'comment' | 'message' | 'user';
export type ReportReason =
  | 'spam'
  | 'harassment'
  | 'misinformation'
  | 'inappropriate'
  | 'copyright'
  | 'safety';

export interface UserProfile {
  uid: string;
  displayName: string;
  handle: string;
  bio: string;
  avatarUrl: string;
  location: string;
  preferredLanguage: string;
  isCreator: boolean;
  followersCount: number;
  followingCount: number;
  postsCount: number;
  interests: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivateSettings {
  uid: string;
  email: string;
  accountPrivate: boolean;
  allowDms: 'everyone' | 'following' | 'none';
  aiRecommendationsEnabled: boolean;
  aiPersonalizationLevel: 'broad' | 'balanced' | 'focused';
  ageGroupConfirmed: '13-17' | '18+' | 'unset';
  preferredLanguages: string[];
  updatedAt?: unknown;
}

export interface PostItem {
  id: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatar: string;
  type: PostType;
  title: string;
  description: string;
  hashtags: string[];
  category: string;
  language: string;
  visibility: PostVisibility;
  mediaUrl: string;
  posterUrl: string;
  durationSec: number;
  viewsCount: number;
  likesCount: number;
  commentsCount: number;
  savesCount: number;
  aiCaptions: string[];
  createdAtLabel?: string;
  createdAtMs?: number;
  isShowcase?: boolean;
}

export interface CommentItem {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatar: string;
  text: string;
  language: string;
  createdAtMs?: number;
}

export interface ConversationItem {
  id: string;
  title: string;
  isGroup: boolean;
  participantIds: string[];
  participantNames: string[];
  lastMessage: string;
  lastSenderId: string;
  updatedAtMs?: number;
}

export interface MessageItem {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  text: string;
  language: string;
  createdAtMs?: number;
}

export interface CommunityItem {
  id: string;
  name: string;
  topic: string;
  description: string;
  creatorId: string;
  creatorName: string;
  memberCount: number;
  language: string;
  isShowcase?: boolean;
}

export interface CommunityDiscussionItem {
  id: string;
  communityId: string;
  authorId: string;
  authorName: string;
  title: string;
  body: string;
  createdAtMs?: number;
}

export interface LiveSessionItem {
  id: string;
  hostId: string;
  hostName: string;
  hostHandle: string;
  title: string;
  category: string;
  language: string;
  posterUrl: string;
  status: 'scheduled' | 'preview' | 'ended';
  viewerCount: number;
  scheduledFor: string;
  isShowcase?: boolean;
}

export interface LiveChatItem {
  id: string;
  sessionId: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAtMs?: number;
}

export interface NotificationItem {
  id: string;
  userId: string;
  actorId: string;
  actorName: string;
  type: 'like' | 'comment' | 'follow' | 'message' | 'live' | 'system';
  text: string;
  targetId: string;
  read: boolean;
  createdAtMs?: number;
}

export interface ReportItem {
  id: string;
  reporterId: string;
  targetType: ReportTargetType;
  targetId: string;
  reason: ReportReason;
  details: string;
  status: 'open' | 'reviewing' | 'resolved';
  createdAtMs?: number;
}

export const CATEGORIES = [
  'All',
  'Technology',
  'Culinary',
  'Music',
  'Architecture',
  'Design',
  'Craft',
  'Education',
  'Wellness',
] as const;

export const LANGUAGES = [
  'English',
  'French',
  'Kinyarwanda',
  'Swahili',
  'Spanish',
  'Portuguese',
  'Arabic',
  'Japanese',
] as const;

export function isValidSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/src/assets/images/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function sanitizeHandle(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_.]/g, '').slice(0, 32);
  return cleaned.length >= 2 ? cleaned.toLowerCase() : 'creator';
}

export function parseHashtags(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#/, '').trim().toLowerCase().slice(0, 40))
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .slice(0, 10);
}

export function formatCount(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(n));
}

export function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function timestampToMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export function formatRelativeTime(ms?: number): string {
  if (!ms) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const ADMIN_EMAIL = 'nyirahabimanamarieclaire1@gmail.com';
