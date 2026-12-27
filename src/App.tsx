import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Compass,
  Home,
  MessageSquare,
  Moon,
  PlusSquare,
  Radio,
  Sun,
  User,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from './lib/firebase';
import { AuthProvider, useAuth } from './components/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HomeFeed } from './components/HomeFeed';
import { DiscoverView } from './components/DiscoverView';
import { CreateStudio } from './components/CreateStudio';
import { LiveView } from './components/LiveView';
import { MessagesView } from './components/MessagesView';
import { ProfileView } from './components/ProfileView';
import {
  SHOWCASE_COMMUNITIES,
  SHOWCASE_CREATORS,
  SHOWCASE_LIVE_SESSIONS,
  SHOWCASE_POSTS,
} from './data/showcaseCatalog';
import {
  timestampToMs,
  type AppSection,
  type CommunityItem,
  type LiveSessionItem,
  type PostItem,
  type UserProfile,
} from './types/models';

const NAV_ITEMS: { id: AppSection; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'discover', label: 'Discover', icon: Compass },
  { id: 'create', label: 'Create', icon: PlusSquare },
  { id: 'live', label: 'Live', icon: Radio },
  { id: 'messages', label: 'Messages', icon: MessageSquare },
  { id: 'profile', label: 'Profile', icon: User },
];

function KoraWorkspace() {
  const { user, profile, unreadNotifications, authError, clearAuthError, signInWithGoogle } = useAuth();
  const [section, setSection] = useState<AppSection>('home');
  const [darkMode, setDarkMode] = useState(() => {
    const saved = localStorage.getItem('kora-theme');
    return saved ? saved === 'dark' : true;
  });

  const [posts, setPosts] = useState<PostItem[]>(SHOWCASE_POSTS);
  const [creators, setCreators] = useState<UserProfile[]>(SHOWCASE_CREATORS);
  const [communities, setCommunities] = useState<CommunityItem[]>(SHOWCASE_COMMUNITIES);
  const [liveSessions, setLiveSessions] = useState<LiveSessionItem[]>(SHOWCASE_LIVE_SESSIONS);
  const [loadingPosts, setLoadingPosts] = useState(true);
  const [likedPostIds, setLikedPostIds] = useState<Set<string>>(new Set());
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);
  const [pendingChatTarget, setPendingChatTarget] = useState<{ uid: string; name: string } | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [seedMessage, setSeedMessage] = useState('');

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('kora-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const loadPosts = useCallback(async () => {
    setLoadingPosts(true);
    try {
      const q = query(
        collection(db, 'posts'),
        where('visibility', '==', 'public'),
        orderBy('createdAt', 'desc'),
        limit(30),
      );
      const snap = await getDocs(q);
      const realPosts: PostItem[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          authorId: String(data.authorId),
          authorName: String(data.authorName),
          authorHandle: String(data.authorHandle),
          authorAvatar: String(data.authorAvatar || ''),
          type: data.type || 'short',
          title: String(data.title),
          description: String(data.description || ''),
          hashtags: Array.isArray(data.hashtags) ? data.hashtags.map(String) : [],
          category: String(data.category || 'General'),
          language: String(data.language || 'English'),
          visibility: data.visibility || 'public',
          mediaUrl: String(data.mediaUrl || ''),
          posterUrl: String(data.posterUrl || ''),
          durationSec: Number(data.durationSec || 0),
          viewsCount: Number(data.viewsCount || 0),
          likesCount: Number(data.likesCount || 0),
          commentsCount: Number(data.commentsCount || 0),
          savesCount: Number(data.savesCount || 0),
          aiCaptions: Array.isArray(data.aiCaptions) ? data.aiCaptions.map(String) : [],
          createdAtMs: timestampToMs(data.createdAt),
        };
      });

      // Merge any user-owned private/followers posts when signed in
      let ownPrivate: PostItem[] = [];
      if (user) {
        try {
          const ownSnap = await getDocs(
            query(collection(db, 'posts'), where('authorId', '==', user.uid), limit(25)),
          );
          const publicIds = new Set(realPosts.map((p) => p.id));
          ownPrivate = ownSnap.docs
            .filter((d) => !publicIds.has(d.id))
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                authorId: String(data.authorId),
                authorName: String(data.authorName),
                authorHandle: String(data.authorHandle),
                authorAvatar: String(data.authorAvatar || ''),
                type: data.type || 'short',
                title: String(data.title),
                description: String(data.description || ''),
                hashtags: Array.isArray(data.hashtags) ? data.hashtags.map(String) : [],
                category: String(data.category || 'General'),
                language: String(data.language || 'English'),
                visibility: data.visibility || 'private',
                mediaUrl: String(data.mediaUrl || ''),
                posterUrl: String(data.posterUrl || ''),
                durationSec: Number(data.durationSec || 0),
                viewsCount: Number(data.viewsCount || 0),
                likesCount: Number(data.likesCount || 0),
                commentsCount: Number(data.commentsCount || 0),
                savesCount: Number(data.savesCount || 0),
                aiCaptions: Array.isArray(data.aiCaptions) ? data.aiCaptions.map(String) : [],
                createdAtMs: timestampToMs(data.createdAt),
              };
            });
        } catch {
          // Ignore optional own query issues
        }
      }

      setPosts([...ownPrivate, ...realPosts, ...SHOWCASE_POSTS]);
    } catch (err) {
      console.warn('Loading public Firestore posts fallback to showcase catalog:', err);
      setPosts(SHOWCASE_POSTS);
    } finally {
      setLoadingPosts(false);
    }
  }, [user?.uid]);

  const loadCreators = useCallback(async () => {
    try {
      const snap = await getDocs(query(collection(db, 'users'), limit(20)));
      const realCreators: UserProfile[] = snap.docs.map((d) => d.data() as UserProfile);
      const realIds = new Set(realCreators.map((c) => c.uid));
      setCreators([
        ...realCreators,
        ...SHOWCASE_CREATORS.filter((c) => !realIds.has(c.uid)),
      ]);
    } catch {
      setCreators(SHOWCASE_CREATORS);
    }
  }, []);

  const loadCommunities = useCallback(async () => {
    try {
      const snap = await getDocs(query(collection(db, 'communities'), limit(20)));
      const realComms: CommunityItem[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: String(data.name),
          topic: String(data.topic),
          description: String(data.description || ''),
          creatorId: String(data.creatorId),
          creatorName: String(data.creatorName),
          memberCount: Number(data.memberCount || 0),
          language: String(data.language || 'English'),
        };
      });
      setCommunities([...realComms, ...SHOWCASE_COMMUNITIES]);
    } catch {
      setCommunities(SHOWCASE_COMMUNITIES);
    }
  }, []);

  const loadLiveSessions = useCallback(async () => {
    try {
      const snap = await getDocs(query(collection(db, 'liveSessions'), limit(20)));
      const realSessions: LiveSessionItem[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          hostId: String(data.hostId),
          hostName: String(data.hostName),
          hostHandle: String(data.hostHandle),
          title: String(data.title),
          category: String(data.category),
          language: String(data.language || 'English'),
          posterUrl: String(data.posterUrl || ''),
          status: data.status || 'scheduled',
          viewerCount: Number(data.viewerCount || 0),
          scheduledFor: String(data.scheduledFor || ''),
        };
      });
      setLiveSessions([...realSessions, ...SHOWCASE_LIVE_SESSIONS]);
    } catch {
      setLiveSessions(SHOWCASE_LIVE_SESSIONS);
    }
  }, []);

  useEffect(() => {
    void loadPosts();
    void loadCreators();
    void loadCommunities();
    void loadLiveSessions();
  }, [loadPosts, loadCreators, loadCommunities, loadLiveSessions]);

  async function handleToggleLike(post: PostItem) {
    if (!user) {
      await signInWithGoogle();
      return;
    }
    const alreadyLiked = likedPostIds.has(post.id);
    if (post.isShowcase) {
      setLikedPostIds((prev) => {
        const next = new Set(prev);
        if (alreadyLiked) next.delete(post.id);
        else next.add(post.id);
        return next;
      });
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id
            ? { ...p, likesCount: Math.max(0, p.likesCount + (alreadyLiked ? -1 : 1)) }
            : p,
        ),
      );
      return;
    }

    const likeRef = doc(db, 'posts', post.id, 'likes', user.uid);
    const postRef = doc(db, 'posts', post.id);
    try {
      const batch = writeBatch(db);
      if (alreadyLiked) {
        batch.delete(likeRef);
        batch.update(postRef, { likesCount: increment(-1), updatedAt: serverTimestamp() });
      } else {
        batch.set(likeRef, {
          userId: user.uid,
          postId: post.id,
          createdAt: serverTimestamp(),
        });
        batch.update(postRef, { likesCount: increment(1), updatedAt: serverTimestamp() });
      }
      await batch.commit();
      setLikedPostIds((prev) => {
        const next = new Set(prev);
        if (alreadyLiked) next.delete(post.id);
        else next.add(post.id);
        return next;
      });
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id
            ? { ...p, likesCount: Math.max(0, p.likesCount + (alreadyLiked ? -1 : 1)) }
            : p,
        ),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `posts/${post.id}/likes/${user.uid}`);
    }
  }

  async function handleSeedSampleData() {
    if (!user || !profile) {
      await signInWithGoogle();
      return;
    }
    const alreadySeeded = localStorage.getItem(`kora-seeded-${user.uid}`);
    if (alreadySeeded) {
      setSeedMessage('Starter items already seeded for this account.');
      return;
    }
    setSeeding(true);
    setSeedMessage('');
    try {
      const batch = writeBatch(db);
      const samples = SHOWCASE_POSTS.slice(0, 2);
      for (const s of samples) {
        const pRef = doc(collection(db, 'posts'));
        batch.set(pRef, {
          authorId: user.uid,
          authorName: profile.displayName,
          authorHandle: profile.handle,
          authorAvatar: profile.avatarUrl || '',
          type: s.type,
          title: s.title,
          description: s.description,
          hashtags: s.hashtags,
          category: s.category,
          language: s.language,
          visibility: 'public',
          mediaUrl: '',
          posterUrl: s.posterUrl,
          durationSec: s.durationSec,
          viewsCount: 0,
          likesCount: 0,
          commentsCount: 0,
          savesCount: 0,
          aiCaptions: s.aiCaptions,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      localStorage.setItem(`kora-seeded-${user.uid}`, 'true');
      setSeedMessage('Added 2 starter posts to Firestore.');
      await loadPosts();
    } catch (err) {
      setSeedMessage('Unable to seed right now.');
      console.error(err);
    } finally {
      setSeeding(false);
    }
  }

  function handleOpenPost(postId: string) {
    setSelectedPostId(postId);
    setSection('home');
  }

  function handleOpenCreatorChat(uid: string, name: string) {
    setPendingChatTarget({ uid, name });
    setSection('messages');
  }

  const myPosts = user ? posts.filter((p) => p.authorId === user.uid && !p.isShowcase) : [];

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-950 dark:text-zinc-50 flex flex-col md:flex-row">
      {/* Desktop Left Navigation Rail */}
      <aside className="hidden md:flex md:flex-col md:w-20 lg:w-56 shrink-0 border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 sticky top-0 h-screen px-3 py-5 justify-between">
        <div className="space-y-6">
          <button
            type="button"
            onClick={() => setSection('home')}
            className="flex items-center gap-2.5 px-2.5 font-display text-xl font-bold tracking-tight whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="w-7 h-7 rounded-lg bg-rose-600 text-white flex items-center justify-center text-sm font-bold shrink-0">
              K
            </span>
            <span className="hidden lg:inline">Kora</span>
          </button>

          <nav className="space-y-1" aria-label="Main navigation">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const active = section === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSection(id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900 hover:text-zinc-950 dark:hover:text-zinc-100'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  <span className="hidden lg:inline flex-1 text-left">{label}</span>
                  {id === 'messages' && unreadNotifications > 0 && (
                    <span className="hidden lg:inline text-[11px] font-mono tabular-nums text-rose-500">
                      {unreadNotifications}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2 pt-4 border-t border-zinc-200 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4 shrink-0" /> : <Moon className="w-4 h-4 shrink-0" />}
            <span className="hidden lg:inline whitespace-nowrap">
              {darkMode ? 'Light mode' : 'Dark mode'}
            </span>
          </button>

          {!user ? (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="w-full py-2 px-3 rounded-xl bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 whitespace-nowrap cursor-pointer"
            >
              <span className="hidden lg:inline">Sign in</span>
              <User className="w-4 h-4 lg:hidden mx-auto" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSection('profile')}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer text-left"
            >
              <span className="w-7 h-7 rounded-full bg-rose-600/15 text-rose-600 flex items-center justify-center text-xs font-semibold shrink-0">
                {(profile?.displayName || user.displayName || 'U').slice(0, 1).toUpperCase()}
              </span>
              <span className="hidden lg:inline text-xs font-medium truncate">
                {profile?.displayName || user.displayName}
              </span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile Slim Top Header (<= 52px) */}
        <header className="md:hidden sticky top-0 z-30 h-[52px] px-4 flex items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 bg-white/90 dark:bg-zinc-950/90 backdrop-blur-md">
          <button
            type="button"
            onClick={() => setSection('home')}
            className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0 cursor-pointer"
          >
            Kora
          </button>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              aria-label="Toggle theme"
              onClick={() => setDarkMode((d) => !d)}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-600 dark:text-zinc-300 cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {!user && (
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign in
              </button>
            )}
          </div>
        </header>

        {authError && (
          <div className="mx-4 sm:mx-6 mt-4 rounded-xl border border-rose-500/30 bg-rose-600/10 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
            <span>{authError}</span>
            <button type="button" onClick={clearAuthError} className="underline shrink-0 cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        <main className="flex-1">
          {section === 'home' && (
            <HomeFeed
              posts={posts}
              loading={loadingPosts}
              likedPostIds={likedPostIds}
              onToggleLike={handleToggleLike}
              onNavigateDiscover={() => setSection('discover')}
              onNavigateCreate={() => setSection('create')}
              onOpenCreatorChat={handleOpenCreatorChat}
              initialPostId={selectedPostId}
            />
          )}
          {section === 'discover' && (
            <DiscoverView
              posts={posts}
              creators={creators}
              communities={communities}
              onRefreshCommunities={loadCommunities}
              onOpenPost={handleOpenPost}
              onOpenCreatorChat={handleOpenCreatorChat}
            />
          )}
          {section === 'create' && (
            <CreateStudio myPosts={myPosts} onPostMutated={loadPosts} />
          )}
          {section === 'live' && (
            <LiveView sessions={liveSessions} onRefreshSessions={loadLiveSessions} />
          )}
          {section === 'messages' && (
            <MessagesView
              creators={creators}
              pendingChatTarget={pendingChatTarget}
              onClearPendingTarget={() => setPendingChatTarget(null)}
            />
          )}
          {section === 'profile' && (
            <ProfileView
              posts={posts}
              onOpenPost={handleOpenPost}
              onSeedSampleData={handleSeedSampleData}
              seeding={seeding}
              seedMessage={seedMessage}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (compact height to stay within 15% sticky cap) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 grid grid-cols-6 items-center border-t border-zinc-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md"
      >
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const active = section === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
                active ? 'text-rose-600 dark:text-rose-500' : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              <Icon className="w-[18px] h-[18px]" />
              <span className="truncate max-w-full px-0.5">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <KoraWorkspace />
      </AuthProvider>
    </ErrorBoundary>
  );
}
