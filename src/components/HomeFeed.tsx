import { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  Flag,
  Heart,
  Languages,
  MessageCircle,
  Play,
  Pause,
  Send,
  Share2,
  Subtitles,
  UserPlus,
  UserCheck,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { translateText } from '../lib/aiClient';
import { useAuth } from './AuthContext';
import { MediaFrame } from './MediaFallback';
import { ReportModal } from './ReportModal';
import {
  formatCount,
  formatDuration,
  formatRelativeTime,
  LANGUAGES,
  timestampToMs,
  type CommentItem,
  type PostItem,
} from '../types/models';

interface HomeFeedProps {
  posts: PostItem[];
  loading: boolean;
  likedPostIds: Set<string>;
  onToggleLike: (post: PostItem) => Promise<void>;
  onNavigateDiscover: () => void;
  onNavigateCreate: () => void;
  onOpenCreatorChat: (creatorUid: string, creatorName: string) => void;
  initialPostId?: string | null;
}

type FeedTab = 'for-you' | 'following' | 'long-form';

export function HomeFeed({
  posts,
  loading,
  likedPostIds,
  onToggleLike,
  onNavigateDiscover,
  onNavigateCreate,
  onOpenCreatorChat,
  initialPostId,
}: HomeFeedProps) {
  const { user, profile, privateSettings, savedPostIds, followingIds, blockedIds, signInWithGoogle, toggleSavePost, toggleFollowUser } = useAuth();
  const [tab, setTab] = useState<FeedTab>('for-you');
  const [activeIndex, setActiveIndex] = useState(0);
  const [showCaptions, setShowCaptions] = useState(true);
  const [playingVideoId, setPlayingVideoId] = useState<string | null>(null);
  const [commentPost, setCommentPost] = useState<PostItem | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [shareToast, setShareToast] = useState('');
  const [reportTarget, setReportTarget] = useState<{ id: string; title: string } | null>(null);

  // Translation state per post
  const [targetLang, setTargetLang] = useState(profile?.preferredLanguage || 'English');
  const [translations, setTranslations] = useState<Record<string, { text: string; note: string }>>({});
  const [translatingId, setTranslatingId] = useState<string | null>(null);
  const [translateError, setTranslateError] = useState('');

  const filteredPosts = posts.filter((p) => {
    if (blockedIds.has(p.authorId)) return false;
    if (p.visibility !== 'public' && p.authorId !== user?.uid) return false;
    if (tab === 'following') return followingIds.has(p.authorId);
    if (tab === 'long-form') return p.type === 'long';
    return true;
  });

  // Sort slightly based on user's AI recommendation preference
  const visiblePosts = [...filteredPosts].sort((a, b) => {
    if (privateSettings?.aiPersonalizationLevel === 'focused' && profile?.interests?.length) {
      const aMatch = a.hashtags.some((h) => profile.interests.includes(h)) ? 1 : 0;
      const bMatch = b.hashtags.some((h) => profile.interests.includes(h)) ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }
    return 0;
  });

  useEffect(() => {
    if (initialPostId) {
      const idx = visiblePosts.findIndex((p) => p.id === initialPostId);
      if (idx >= 0) setActiveIndex(idx);
    }
  }, [initialPostId, visiblePosts.length]);

  useEffect(() => {
    if (activeIndex >= visiblePosts.length && visiblePosts.length > 0) {
      setActiveIndex(0);
    }
  }, [visiblePosts.length, activeIndex]);

  useEffect(() => {
    if (!commentPost) return;
    if (commentPost.isShowcase) {
      setComments([
        {
          id: 'sample_c1',
          postId: commentPost.id,
          authorId: 'creator_hana_lin',
          authorName: 'Hana Lin',
          authorHandle: 'hanalab',
          authorAvatar: '',
          text: 'Great framing — appreciate how clear the step-by-step pacing is.',
          language: 'English',
          createdAtMs: Date.now() - 1000 * 60 * 48,
        },
      ]);
      return;
    }
    let cancelled = false;
    async function loadComments() {
      setCommentsLoading(true);
      try {
        const q = query(
          collection(db, 'posts', commentPost!.id, 'comments'),
          orderBy('createdAt', 'desc'),
          limit(50),
        );
        const snap = await getDocs(q);
        if (!cancelled) {
          setComments(
            snap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                postId: String(data.postId),
                authorId: String(data.authorId),
                authorName: String(data.authorName),
                authorHandle: String(data.authorHandle),
                authorAvatar: String(data.authorAvatar || ''),
                text: String(data.text),
                language: String(data.language || 'English'),
                createdAtMs: timestampToMs(data.createdAt),
              };
            }),
          );
        }
      } catch (err) {
        console.error('Could not load comments:', err);
      } finally {
        if (!cancelled) setCommentsLoading(false);
      }
    }
    void loadComments();
    return () => {
      cancelled = true;
    };
  }, [commentPost]);

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!commentPost || !commentText.trim()) return;
    if (!user) {
      await signInWithGoogle();
      return;
    }
    const text = commentText.trim().slice(0, 600);
    setCommentSubmitting(true);
    try {
      if (commentPost.isShowcase) {
        setComments((prev) => [
          {
            id: `local_${Date.now()}`,
            postId: commentPost.id,
            authorId: user.uid,
            authorName: profile?.displayName || user.displayName || 'You',
            authorHandle: profile?.handle || 'you',
            authorAvatar: profile?.avatarUrl || '',
            text,
            language: profile?.preferredLanguage || 'English',
            createdAtMs: Date.now(),
          },
          ...prev,
        ]);
        setCommentText('');
        return;
      }

      const commentRef = doc(collection(db, 'posts', commentPost.id, 'comments'));
      const postRef = doc(db, 'posts', commentPost.id);
      const batch = writeBatch(db);
      batch.set(commentRef, {
        postId: commentPost.id,
        authorId: user.uid,
        authorName: profile?.displayName || user.displayName || 'Creator',
        authorHandle: profile?.handle || 'creator',
        authorAvatar: profile?.avatarUrl || '',
        text,
        language: profile?.preferredLanguage || 'English',
        createdAt: serverTimestamp(),
      });
      batch.update(postRef, { commentsCount: increment(1), updatedAt: serverTimestamp() });
      await batch.commit();

      if (commentPost.authorId !== user.uid) {
        void addDoc(collection(db, 'users', commentPost.authorId, 'notifications'), {
          userId: commentPost.authorId,
          actorId: user.uid,
          actorName: profile?.displayName || user.displayName || 'Someone',
          type: 'comment',
          text: `commented on "${commentPost.title.slice(0, 60)}"`,
          targetId: commentPost.id,
          read: false,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }

      setComments((prev) => [
        {
          id: commentRef.id,
          postId: commentPost.id,
          authorId: user.uid,
          authorName: profile?.displayName || user.displayName || 'Creator',
          authorHandle: profile?.handle || 'creator',
          authorAvatar: profile?.avatarUrl || '',
          text,
          language: profile?.preferredLanguage || 'English',
          createdAtMs: Date.now(),
        },
        ...prev,
      ]);
      setCommentText('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `posts/${commentPost.id}/comments`);
    } finally {
      setCommentSubmitting(false);
    }
  }

  async function handleTranslatePost(post: PostItem) {
    setTranslatingId(post.id);
    setTranslateError('');
    try {
      const result = await translateText({
        text: `${post.title}\n\n${post.description}`,
        sourceLanguage: post.language,
        targetLanguage: targetLang,
      });
      setTranslations((prev) => ({
        ...prev,
        [post.id]: { text: result.translatedText, note: result.aiNote },
      }));
    } catch (err) {
      setTranslateError(err instanceof Error ? err.message : 'Translation failed.');
    } finally {
      setTranslatingId(null);
    }
  }

  async function handleShare(post: PostItem) {
    const shareUrl = `${window.location.origin}/#post/${encodeURIComponent(post.id)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareToast('Link copied to clipboard');
      setTimeout(() => setShareToast(''), 2200);
    } catch {
      setShareToast('Share URL ready in address bar');
      setTimeout(() => setShareToast(''), 2200);
    }
  }

  const currentPost = visiblePosts[activeIndex];

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-8 grid lg:grid-cols-[minmax(0,440px)_1fr] gap-6">
        <div className="aspect-[9/16] max-h-[76vh] w-full rounded-2xl bg-zinc-200 dark:bg-zinc-900 animate-pulse" />
        <div className="hidden lg:flex flex-col gap-4 pt-6">
          <div className="h-6 w-2/3 rounded bg-zinc-200 dark:bg-zinc-900 animate-pulse" />
          <div className="h-4 w-full rounded bg-zinc-200 dark:bg-zinc-900 animate-pulse" />
          <div className="h-4 w-5/6 rounded bg-zinc-200 dark:bg-zinc-900 animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-6 space-y-5 pb-24 md:pb-10">
      {/* Feed Segmented Tabs & Language Control */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
          {(
            [
              ['for-you', 'For You'],
              ['following', 'Following'],
              ['long-form', 'Long-form'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setTab(value);
                setActiveIndex(0);
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === value
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-sm'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <Languages className="w-4 h-4 shrink-0" />
          <label htmlFor="feed-lang" className="sr-only">
            Translation language
          </label>
          <select
            id="feed-lang"
            value={targetLang}
            onChange={(e) => setTargetLang(e.target.value)}
            className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-rose-600"
          >
            {LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                Translate to {lang}
              </option>
            ))}
          </select>
        </div>
      </div>

      {shareToast && (
        <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-medium shadow-lg">
          {shareToast}
        </div>
      )}

      {visiblePosts.length === 0 ? (
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-10 text-center space-y-4">
          <h2 className="text-lg font-semibold">
            {tab === 'following' ? 'You are not following anyone yet' : 'No posts match this view'}
          </h2>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
            {tab === 'following'
              ? 'Follow creators across languages in Discover or the For You feed to personalize this stream.'
              : 'Be the first to publish a short video, long-form walkthrough, or image post.'}
          </p>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={tab === 'following' ? onNavigateDiscover : onNavigateCreate}
              className="px-4 py-2 rounded-lg bg-rose-600 text-white text-sm font-medium hover:bg-rose-700 cursor-pointer"
            >
              {tab === 'following' ? 'Explore creators' : 'Create a post'}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid lg:grid-cols-[minmax(0,460px)_1fr] gap-6 lg:gap-8 items-start">
          {/* Primary Vertical / Long-form Player Stage */}
          <div className="space-y-3">
            <div
              className={`relative w-full overflow-hidden rounded-2xl bg-zinc-950 border border-zinc-200 dark:border-zinc-800 ${
                currentPost.type === 'long' ? 'aspect-video' : 'aspect-[4/5] sm:aspect-[9/14] max-h-[76vh]'
              }`}
            >
              {currentPost.mediaUrl && currentPost.mediaUrl.startsWith('https://') && (currentPost.type === 'short' || currentPost.type === 'long') ? (
                <video
                  key={currentPost.id}
                  src={currentPost.mediaUrl}
                  poster={currentPost.posterUrl || undefined}
                  controls
                  playsInline
                  autoPlay={playingVideoId === currentPost.id}
                  className="w-full h-full object-cover"
                />
              ) : (
                <MediaFrame
                  src={currentPost.posterUrl}
                  alt={currentPost.title}
                  fallbackLabel={currentPost.title}
                  className={`w-full h-full object-cover transition-transform duration-700 ${
                    playingVideoId === currentPost.id ? 'scale-[1.03]' : 'scale-100'
                  }`}
                />
              )}

              {/* Contrast Scrim */}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-black/20" />

              {/* Top Overlay Controls */}
              <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 text-white">
                <div className="text-xs font-medium drop-shadow flex items-center gap-2">
                  <span>{currentPost.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{currentPost.language}</span>
                  {currentPost.durationSec > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatDuration(currentPost.durationSec)}</span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {currentPost.aiCaptions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowCaptions((v) => !v)}
                      title="Toggle captions"
                      aria-label="Toggle captions"
                      className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                        showCaptions ? 'bg-white/25 text-white' : 'bg-black/40 text-white/70 hover:text-white'
                      }`}
                    >
                      <Subtitles className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setPlayingVideoId((cur) => (cur === currentPost.id ? null : currentPost.id))
                    }
                    aria-label={playingVideoId === currentPost.id ? 'Pause preview' : 'Play preview'}
                    className="min-h-[36px] min-w-[36px] rounded-lg bg-black/45 hover:bg-black/65 text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    {playingVideoId === currentPost.id ? (
                      <Pause className="w-4 h-4" />
                    ) : (
                      <Play className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Accessibility Caption Bar */}
              {showCaptions && currentPost.aiCaptions.length > 0 && (
                <div className="absolute bottom-24 left-4 right-16 bg-black/65 backdrop-blur-sm text-white text-xs sm:text-sm leading-relaxed rounded-lg px-3 py-2">
                  {currentPost.aiCaptions[0]}
                </div>
              )}

              {/* Bottom Overlay Title & Creator Info */}
              <div className="absolute bottom-0 left-0 right-14 p-4 text-white space-y-2">
                <div className="flex items-center gap-2 text-xs text-white/85">
                  <span className="font-semibold text-white">@{currentPost.authorHandle}</span>
                  <span aria-hidden="true">·</span>
                  <span>{currentPost.createdAtLabel || formatRelativeTime(currentPost.createdAtMs)}</span>
                </div>
                <h2 className="text-base sm:text-lg font-semibold leading-snug line-clamp-2 text-balance">
                  {currentPost.title}
                </h2>
                <p className="text-xs text-white/80 line-clamp-2">{currentPost.description}</p>
              </div>

              {/* Right Vertical Action Rail */}
              <div className="absolute right-2.5 bottom-4 flex flex-col items-center gap-3 text-white">
                <button
                  type="button"
                  onClick={() => void onToggleLike(currentPost)}
                  aria-label="Like video"
                  className="flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center cursor-pointer"
                >
                  <span
                    className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                      likedPostIds.has(currentPost.id)
                        ? 'bg-rose-600 text-white'
                        : 'bg-black/45 hover:bg-black/65 text-white'
                    }`}
                  >
                    <Heart className={`w-5 h-5 ${likedPostIds.has(currentPost.id) ? 'fill-current' : ''}`} />
                  </span>
                  <span className="text-[11px] font-mono tabular-nums">
                    {formatCount(currentPost.likesCount)}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setCommentPost(currentPost)}
                  aria-label="Open comments"
                  className="flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center cursor-pointer"
                >
                  <span className="w-10 h-10 rounded-full bg-black/45 hover:bg-black/65 flex items-center justify-center">
                    <MessageCircle className="w-5 h-5" />
                  </span>
                  <span className="text-[11px] font-mono tabular-nums">
                    {formatCount(currentPost.commentsCount)}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void toggleSavePost(currentPost.id, currentPost.isShowcase)}
                  aria-label="Save video"
                  className="flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center cursor-pointer"
                >
                  <span
                    className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                      savedPostIds.has(currentPost.id)
                        ? 'bg-amber-500 text-white'
                        : 'bg-black/45 hover:bg-black/65 text-white'
                    }`}
                  >
                    <Bookmark className={`w-5 h-5 ${savedPostIds.has(currentPost.id) ? 'fill-current' : ''}`} />
                  </span>
                  <span className="text-[11px] font-mono tabular-nums">
                    {formatCount(currentPost.savesCount)}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleShare(currentPost)}
                  aria-label="Share video"
                  className="flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center cursor-pointer"
                >
                  <span className="w-10 h-10 rounded-full bg-black/45 hover:bg-black/65 flex items-center justify-center">
                    <Share2 className="w-4 h-4" />
                  </span>
                </button>
              </div>
            </div>

            {/* Feed Stepper Controls */}
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span className="font-mono tabular-nums">
                {activeIndex + 1} / {visiblePosts.length}
                {currentPost.isShowcase ? ' · Sample catalog' : ''}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={activeIndex === 0}
                  onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-900 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronUp className="w-4 h-4" />
                  Previous
                </button>
                <button
                  type="button"
                  disabled={activeIndex >= visiblePosts.length - 1}
                  onClick={() => setActiveIndex((i) => Math.min(visiblePosts.length - 1, i + 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-900 disabled:opacity-40 cursor-pointer"
                >
                  Next
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Side Context Rail: Creator, Translation, Captions & Up Next */}
          <div className="space-y-6">
            {/* Creator Card */}
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-full overflow-hidden shrink-0 bg-zinc-200 dark:bg-zinc-800">
                    <MediaFrame
                      src={currentPost.authorAvatar}
                      alt={currentPost.authorName}
                      fallbackLabel={currentPost.authorName.slice(0, 2)}
                    />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold truncate">{currentPost.authorName}</h3>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                      @{currentPost.authorHandle} · {formatCount(currentPost.viewsCount)} views
                    </p>
                  </div>
                </div>

                {currentPost.authorId !== user?.uid && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (!user) return void signInWithGoogle();
                        void toggleFollowUser(currentPost.authorId, currentPost.isShowcase);
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        followingIds.has(currentPost.authorId)
                          ? 'border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                          : 'bg-rose-600 text-white hover:bg-rose-700'
                      }`}
                    >
                      {followingIds.has(currentPost.authorId) ? (
                        <>
                          <UserCheck className="w-3.5 h-3.5" />
                          Following
                        </>
                      ) : (
                        <>
                          <UserPlus className="w-3.5 h-3.5" />
                          Follow
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
                  {currentPost.description}
                </p>
                {currentPost.hashtags.length > 0 && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {currentPost.hashtags.map((tag) => `#${tag}`).join(' · ')}
                  </p>
                )}
              </div>

              {/* AI Translation Bar */}
              <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={translatingId === currentPost.id}
                    onClick={() => void handleTranslatePost(currentPost)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                  >
                    <Languages className="w-3.5 h-3.5" />
                    {translatingId === currentPost.id
                      ? 'Translating...'
                      : `Translate to ${targetLang}`}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenCreatorChat(currentPost.authorId, currentPost.authorName)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    Message
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setReportTarget({ id: currentPost.id, title: currentPost.title })}
                  className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-rose-600 cursor-pointer"
                >
                  <Flag className="w-3.5 h-3.5" />
                  Report
                </button>
              </div>

              {translateError && (
                <p className="text-xs text-rose-600">{translateError}</p>
              )}

              {translations[currentPost.id] && (
                <div className="rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-3.5 space-y-1.5">
                  <p className="text-sm text-zinc-800 dark:text-zinc-200 whitespace-pre-line">
                    {translations[currentPost.id].text}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {translations[currentPost.id].note}
                  </p>
                </div>
              )}
            </div>

            {/* Captions Transcript */}
            {currentPost.aiCaptions.length > 0 && (
              <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
                <h3 className="text-sm font-semibold">Accessibility captions</h3>
                <ul className="space-y-2 text-xs sm:text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed">
                  {currentPost.aiCaptions.map((line, i) => (
                    <li key={i} className="pb-2 border-b border-zinc-100 dark:border-zinc-800 last:border-b-0 last:pb-0">
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Up Next Queue */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold">Up next</h3>
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-t border-b border-zinc-200 dark:border-zinc-800">
                {visiblePosts.slice(0, 6).map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    className={`w-full py-3 px-2 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                      idx === activeIndex
                        ? 'bg-zinc-100 dark:bg-zinc-900/90'
                        : 'hover:bg-zinc-100/60 dark:hover:bg-zinc-900/40'
                    }`}
                  >
                    <div className="w-16 h-12 rounded-lg overflow-hidden shrink-0 bg-zinc-200 dark:bg-zinc-800">
                      <MediaFrame src={item.posterUrl} alt={item.title} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{item.title}</p>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                        {item.authorName} · {item.language} · {formatCount(item.viewsCount)} views
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Comments Drawer */}
      {commentPost && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm">
          <div className="w-full max-w-md h-full bg-white dark:bg-zinc-950 border-l border-zinc-200 dark:border-zinc-800 flex flex-col">
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold truncate">Comments</h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">{commentPost.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setCommentPost(null)}
                aria-label="Close comments"
                className="p-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {commentsLoading ? (
                <p className="text-sm text-zinc-500">Loading comments...</p>
              ) : comments.length === 0 ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  No comments yet. Start the conversation below.
                </p>
              ) : (
                comments.map((c) => (
                  <div key={c.id} className="space-y-1 pb-4 border-b border-zinc-100 dark:border-zinc-800/80 last:border-b-0">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">
                        {c.authorName}{' '}
                        <span className="font-normal text-zinc-500 dark:text-zinc-400">@{c.authorHandle}</span>
                      </span>
                      <span className="text-zinc-400">{formatRelativeTime(c.createdAtMs)}</span>
                    </div>
                    <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">{c.text}</p>
                  </div>
                ))
              )}
            </div>

            <form
              onSubmit={handleAddComment}
              className="p-4 border-t border-zinc-200 dark:border-zinc-800 flex items-center gap-2"
            >
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                maxLength={600}
                placeholder={user ? 'Add a thoughtful comment...' : 'Sign in to comment...'}
                className="flex-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600"
              />
              <button
                type="submit"
                disabled={commentSubmitting || (Boolean(user) && !commentText.trim())}
                aria-label="Send comment"
                className="min-h-[40px] min-w-[40px] rounded-lg bg-rose-600 text-white flex items-center justify-center hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      )}

      {reportTarget && (
        <ReportModal
          targetType="post"
          targetId={reportTarget.id}
          targetLabel={reportTarget.title}
          onClose={() => setReportTarget(null)}
        />
      )}
    </div>
  );
}
