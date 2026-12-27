import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  BarChart3,
  Bookmark,
  CheckCircle2,
  Grid3X3,
  Info,
  LogOut,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from './AuthContext';
import { MediaFrame } from './MediaFallback';
import {
  formatCount,
  formatRelativeTime,
  LANGUAGES,
  timestampToMs,
  type PostItem,
  type ReportItem,
} from '../types/models';

interface ProfileViewProps {
  posts: PostItem[];
  onOpenPost: (postId: string) => void;
  onSeedSampleData: () => Promise<void>;
  seeding: boolean;
  seedMessage: string;
}

type ProfileTab = 'published' | 'saved' | 'economy' | 'settings';

export function ProfileView({
  posts,
  onOpenPost,
  onSeedSampleData,
  seeding,
  seedMessage,
}: ProfileViewProps) {
  const {
    user,
    isAdmin,
    profile,
    privateSettings,
    savedPostIds,
    blockedIds,
    signInWithGoogle,
    signOut,
    updateProfileData,
    updatePrivateSettings,
    toggleBlockUser,
  } = useAuth();

  const [tab, setTab] = useState<ProfileTab>('published');
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [bio, setBio] = useState('');
  const [location, setLocation] = useState('');
  const [prefLang, setPrefLang] = useState('English');
  const [saveMsg, setSaveMsg] = useState('');
  const [reports, setReports] = useState<ReportItem[]>([]);

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.displayName);
      setHandle(profile.handle);
      setBio(profile.bio);
      setLocation(profile.location);
      setPrefLang(profile.preferredLanguage || 'English');
    }
  }, [profile]);

  useEffect(() => {
    if (!user || tab !== 'settings') return;
    let cancelled = false;
    async function loadReports() {
      try {
        const q = isAdmin
          ? query(collection(db, 'reports'), limit(30))
          : query(collection(db, 'reports'), where('reporterId', '==', user!.uid), limit(30));
        const snap = await getDocs(q);
        if (!cancelled) {
          setReports(
            snap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                reporterId: String(data.reporterId),
                targetType: data.targetType,
                targetId: String(data.targetId),
                reason: data.reason,
                details: String(data.details || ''),
                status: data.status || 'open',
                createdAtMs: timestampToMs(data.createdAt),
              };
            }),
          );
        }
      } catch (err) {
        console.error('Could not load reports:', err);
      }
    }
    void loadReports();
    return () => {
      cancelled = true;
    };
  }, [user?.uid, tab, isAdmin]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaveMsg('');
    try {
      await updateProfileData({
        displayName,
        handle,
        bio,
        location,
        preferredLanguage: prefLang,
      });
      setSaveMsg('Profile updated.');
    } catch {
      setSaveMsg('Could not save profile changes.');
    }
  }

  async function handleResolveReport(reportId: string) {
    if (!isAdmin) return;
    try {
      await updateDoc(doc(db, 'reports', reportId), { status: 'resolved' });
      setReports((prev) => prev.map((r) => (r.id === reportId ? { ...r, status: 'resolved' } : r)));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `reports/${reportId}`);
    }
  }

  if (!user || !profile) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-5">
        <div className="w-16 h-16 rounded-full bg-zinc-200 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 flex items-center justify-center mx-auto text-xl font-semibold">
          K
        </div>
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold">Your Kora profile</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Sign in with Google to publish videos, bookmark favorites, follow global creators, view your analytics, and customize privacy and AI recommendation settings.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          className="px-5 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-medium hover:bg-rose-700 cursor-pointer"
        >
          Sign in with Google
        </button>
      </div>
    );
  }

  const myPosts = posts.filter((p) => p.authorId === user.uid);
  const savedPosts = posts.filter((p) => savedPostIds.has(p.id));
  const totalViews = myPosts.reduce((s, p) => s + p.viewsCount, 0);
  const totalLikes = myPosts.reduce((s, p) => s + p.likesCount, 0);
  const totalComments = myPosts.reduce((s, p) => s + p.commentsCount, 0);
  const totalSaves = myPosts.reduce((s, p) => s + p.savesCount, 0);
  const chartData = myPosts.slice(0, 8).map((p) => ({
    name: p.title.slice(0, 14),
    likes: p.likesCount,
    comments: p.commentsCount,
    saves: p.savesCount,
  }));

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-24 md:pb-12">
      {/* Profile Header */}
      <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full overflow-hidden shrink-0 bg-zinc-200 dark:bg-zinc-800 flex items-center justify-center text-xl font-semibold">
            {profile.avatarUrl ? (
              <MediaFrame src={profile.avatarUrl} alt={profile.displayName} />
            ) : (
              profile.displayName.slice(0, 1).toUpperCase()
            )}
          </div>
          <div className="min-w-0 space-y-1">
            <h1 className="text-xl sm:text-2xl font-semibold truncate">{profile.displayName}</h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              @{profile.handle}
              {profile.location ? ` · ${profile.location}` : ''} · {profile.preferredLanguage}
              {isAdmin ? ' · Moderator' : ''}
            </p>
            <p className="text-sm text-zinc-600 dark:text-zinc-300 max-w-xl">{profile.bio}</p>
            <div className="flex items-center gap-4 text-xs pt-1 font-mono tabular-nums">
              <span>
                <strong className="font-sans">{formatCount(profile.followersCount)}</strong>{' '}
                <span className="text-zinc-500 font-sans">followers</span>
              </span>
              <span>
                <strong className="font-sans">{formatCount(profile.followingCount)}</strong>{' '}
                <span className="text-zinc-500 font-sans">following</span>
              </span>
              <span>
                <strong className="font-sans">{formatCount(myPosts.length)}</strong>{' '}
                <span className="text-zinc-500 font-sans">posts</span>
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void signOut()}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign out
        </button>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-x-auto no-scrollbar w-fit max-w-full">
        {(
          [
            ['published', 'Published', Grid3X3],
            ['saved', 'Saved', Bookmark],
            ['economy', 'Creator Studio', BarChart3],
            ['settings', 'Settings & Safety', Settings],
          ] as const
        ).map(([val, label, Icon]) => (
          <button
            key={val}
            type="button"
            onClick={() => setTab(val)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
              tab === val
                ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-sm'
                : 'text-zinc-600 dark:text-zinc-400'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'published' && (
        <div className="space-y-4">
          {myPosts.length === 0 ? (
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 text-center text-sm text-zinc-500">
              Your published posts will appear here. Open Create to share your first video or story.
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {myPosts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onOpenPost(p.id)}
                  className="text-left rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden cursor-pointer"
                >
                  <div className="aspect-video bg-zinc-200 dark:bg-zinc-800">
                    <MediaFrame src={p.posterUrl} alt={p.title} />
                  </div>
                  <div className="p-3.5 space-y-1">
                    <p className="text-sm font-semibold truncate">{p.title}</p>
                    <p className="text-xs text-zinc-500">
                      {p.visibility} · {formatCount(p.likesCount)} likes · {formatCount(p.commentsCount)} comments
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'saved' && (
        <div className="space-y-4">
          {savedPosts.length === 0 ? (
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 text-center text-sm text-zinc-500">
              No saved posts yet. Bookmark any video in Home to find it quickly here.
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {savedPosts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onOpenPost(p.id)}
                  className="text-left rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden cursor-pointer"
                >
                  <div className="aspect-video bg-zinc-200 dark:bg-zinc-800">
                    <MediaFrame src={p.posterUrl} alt={p.title} />
                  </div>
                  <div className="p-3.5 space-y-1">
                    <p className="text-sm font-semibold truncate">{p.title}</p>
                    <p className="text-xs text-zinc-500">
                      {p.authorName} · {p.language}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'economy' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-start gap-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200">
            <Info className="w-5 h-5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <p>
              <strong>Payments not yet connected:</strong> Analytics below reflect your actual Firestore posts only. No earnings are invented or processed until a payout provider (such as Stripe Connect) is configured.
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              ['Total views', totalViews],
              ['Total likes', totalLikes],
              ['Total comments', totalComments],
              ['Total saves', totalSaves],
            ].map(([label, val]) => (
              <div
                key={String(label)}
                className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 space-y-1"
              >
                <p className="text-xs text-zinc-500">{label}</p>
                <p className="text-2xl font-semibold font-mono tabular-nums">
                  {formatCount(Number(val))}
                </p>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
            <h2 className="text-base font-semibold">Post engagement breakdown</h2>
            {chartData.length === 0 ? (
              <p className="text-sm text-zinc-500 py-8 text-center">
                Publish a post to start tracking real engagement metrics.
              </p>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="likes" fill="#e11d48" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="comments" fill="#52525b" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="saves" fill="#d97706" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
              <h2 className="text-sm font-semibold">Monetization eligibility</h2>
              <ul className="space-y-2.5 text-xs sm:text-sm">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  Verified email account enabled
                </li>
                <li className="flex items-center gap-2 text-zinc-500">
                  <CheckCircle2 className={`w-4 h-4 shrink-0 ${myPosts.length >= 3 ? 'text-emerald-600' : 'text-zinc-400'}`} />
                  At least 3 original published posts ({myPosts.length}/3)
                </li>
                <li className="flex items-center gap-2 text-zinc-500">
                  <CheckCircle2 className={`w-4 h-4 shrink-0 ${profile.followersCount >= 1000 ? 'text-emerald-600' : 'text-zinc-400'}`} />
                  1,000 followers threshold ({formatCount(profile.followersCount)}/1,000)
                </li>
                <li className="flex items-center gap-2 text-zinc-500">
                  <CheckCircle2 className="w-4 h-4 text-zinc-400 shrink-0" />
                  External payout processor connected (pending setup)
                </li>
              </ul>
            </div>

            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
              <h2 className="text-sm font-semibold">Planned creator programs</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                Member subscriptions, virtual appreciation gifts, and transparent brand partnership listings are modeled in the architecture and ready to connect once payment webhooks and creator KYC are enabled.
              </p>
              <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 space-y-1 text-xs text-zinc-600 dark:text-zinc-300">
                <p>Subscriptions — Integration point prepared</p>
                <p>Virtual gifts — Integration point prepared</p>
                <p>Brand partnerships — Integration point prepared</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'settings' && (
        <div className="grid lg:grid-cols-2 gap-6 items-start">
          {/* Edit Public Profile */}
          <form
            onSubmit={handleSaveProfile}
            className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4"
          >
            <h2 className="text-base font-semibold">Edit profile</h2>
            <div className="space-y-3">
              <input
                type="text"
                maxLength={80}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Display name"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
              />
              <input
                type="text"
                maxLength={40}
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                placeholder="Username handle"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
              />
              <textarea
                rows={3}
                maxLength={300}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Short bio"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm resize-none"
              />
              <div className="grid sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  maxLength={80}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="City or country"
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
                />
                <select
                  value={prefLang}
                  onChange={(e) => setPrefLang(e.target.value)}
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
                >
                  {LANGUAGES.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-emerald-600">{saveMsg}</span>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-medium cursor-pointer"
              >
                Save profile
              </button>
            </div>
          </form>

          {/* Privacy, Safety & AI Controls */}
          <div className="space-y-5">
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
              <h2 className="text-base font-semibold flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-rose-600" />
                Privacy, safety & AI controls
              </h2>

              {privateSettings && (
                <div className="space-y-3 text-sm">
                  <p className="text-xs text-zinc-500">
                    Account email (stored privately): {privateSettings.email}
                  </p>
                  <label className="flex items-center justify-between gap-3">
                    <span>Private account</span>
                    <input
                      type="checkbox"
                      checked={privateSettings.accountPrivate}
                      onChange={(e) => void updatePrivateSettings({ accountPrivate: e.target.checked })}
                      className="w-4 h-4 accent-rose-600"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-3">
                    <span>AI-assisted recommendations</span>
                    <input
                      type="checkbox"
                      checked={privateSettings.aiRecommendationsEnabled}
                      onChange={(e) =>
                        void updatePrivateSettings({ aiRecommendationsEnabled: e.target.checked })
                      }
                      className="w-4 h-4 accent-rose-600"
                    />
                  </label>
                  <div className="flex items-center justify-between gap-3">
                    <span>Discovery breadth</span>
                    <select
                      value={privateSettings.aiPersonalizationLevel}
                      onChange={(e) =>
                        void updatePrivateSettings({
                          aiPersonalizationLevel: e.target.value as 'broad' | 'balanced' | 'focused',
                        })
                      }
                      className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1 text-xs"
                    >
                      <option value="broad">Broad (explore new topics)</option>
                      <option value="balanced">Balanced</option>
                      <option value="focused">Focused on my interests</option>
                    </select>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span>Who can message me</span>
                    <select
                      value={privateSettings.allowDms}
                      onChange={(e) =>
                        void updatePrivateSettings({
                          allowDms: e.target.value as 'everyone' | 'following' | 'none',
                        })
                      }
                      className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1 text-xs"
                    >
                      <option value="everyone">Everyone</option>
                      <option value="following">People I follow</option>
                      <option value="none">No one</option>
                    </select>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span>Age safety bracket</span>
                    <select
                      value={privateSettings.ageGroupConfirmed}
                      onChange={(e) =>
                        void updatePrivateSettings({
                          ageGroupConfirmed: e.target.value as '13-17' | '18+' | 'unset',
                        })
                      }
                      className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1 text-xs"
                    >
                      <option value="unset">Not set</option>
                      <option value="13-17">13–17 (safer defaults)</option>
                      <option value="18+">18+</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 space-y-2">
                <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  Blocked accounts ({blockedIds.size})
                </p>
                {blockedIds.size === 0 ? (
                  <p className="text-xs text-zinc-500">No blocked users.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {[...blockedIds].map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => void toggleBlockUser(id)}
                        className="text-xs px-2.5 py-1 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Unblock {id.slice(0, 10)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Database Starter Seed (Explicit Action) */}
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-2.5">
              <h3 className="text-sm font-semibold">Starter workspace data</h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Publish a small starter set of example posts and communities to your Firestore database (runs once, guarded against duplicates).
              </p>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={seeding}
                  onClick={() => void onSeedSampleData()}
                  className="px-3.5 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                >
                  {seeding ? 'Seeding...' : 'Seed starter posts'}
                </button>
                {seedMessage && <span className="text-xs text-emerald-600">{seedMessage}</span>}
              </div>
            </div>

            {/* Reports / Admin Moderation Queue */}
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
              <h3 className="text-sm font-semibold">
                {isAdmin ? 'Moderation queue' : 'Your submitted reports'} ({reports.length})
              </h3>
              {reports.length === 0 ? (
                <p className="text-xs text-zinc-500">No reports filed.</p>
              ) : (
                <div className="space-y-2.5 max-h-60 overflow-y-auto">
                  {reports.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">
                          {r.targetType} · {r.reason}
                        </span>
                        <span className="text-zinc-500">
                          {r.status} · {formatRelativeTime(r.createdAtMs)}
                        </span>
                      </div>
                      {r.details && <p className="text-zinc-600 dark:text-zinc-300">{r.details}</p>}
                      {isAdmin && r.status !== 'resolved' && (
                        <button
                          type="button"
                          onClick={() => void handleResolveReport(r.id)}
                          className="text-rose-600 font-medium hover:underline cursor-pointer"
                        >
                          Mark resolved
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
