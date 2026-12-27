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
  BookOpen,
  Globe2,
  Plus,
  Search,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { runAiSearch, type AiSearchResult } from '../lib/aiClient';
import { useAuth } from './AuthContext';
import { MediaFrame } from './MediaFallback';
import {
  CATEGORIES,
  formatCount,
  formatDuration,
  formatRelativeTime,
  LANGUAGES,
  timestampToMs,
  type CommunityDiscussionItem,
  type CommunityItem,
  type PostItem,
  type UserProfile,
} from '../types/models';

interface DiscoverViewProps {
  posts: PostItem[];
  creators: UserProfile[];
  communities: CommunityItem[];
  onRefreshCommunities: () => Promise<void>;
  onOpenPost: (postId: string) => void;
  onOpenCreatorChat: (uid: string, name: string) => void;
}

export function DiscoverView({
  posts,
  creators,
  communities,
  onRefreshCommunities,
  onOpenPost,
  onOpenCreatorChat,
}: DiscoverViewProps) {
  const { user, profile, followingIds, signInWithGoogle, toggleFollowUser } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<string>('All');
  const [langFilter, setLangFilter] = useState<string>('All');
  const [aiResult, setAiResult] = useState<AiSearchResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');

  // Community state
  const [joinedCommIds, setJoinedCommIds] = useState<Set<string>>(new Set());
  const [showCreateComm, setShowCreateComm] = useState(false);
  const [newCommName, setNewCommName] = useState('');
  const [newCommTopic, setNewCommTopic] = useState('Education');
  const [newCommDesc, setNewCommDesc] = useState('');
  const [creatingComm, setCreatingComm] = useState(false);
  const [activeComm, setActiveComm] = useState<CommunityItem | null>(null);
  const [discussions, setDiscussions] = useState<CommunityDiscussionItem[]>([]);
  const [discTitle, setDiscTitle] = useState('');
  const [discBody, setDiscBody] = useState('');
  const [discSubmitting, setDiscSubmitting] = useState(false);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredPosts = posts.filter((p) => {
    if (p.visibility !== 'public') return false;
    if (category !== 'All' && p.category !== category) return false;
    if (langFilter !== 'All' && p.language !== langFilter) return false;
    if (aiResult && aiResult.matchedIds.length > 0 && normalizedQuery) {
      return aiResult.matchedIds.includes(p.id);
    }
    if (!normalizedQuery) return true;
    return (
      p.title.toLowerCase().includes(normalizedQuery) ||
      p.description.toLowerCase().includes(normalizedQuery) ||
      p.authorName.toLowerCase().includes(normalizedQuery) ||
      p.category.toLowerCase().includes(normalizedQuery) ||
      p.language.toLowerCase().includes(normalizedQuery) ||
      p.hashtags.some((h) => h.toLowerCase().includes(normalizedQuery))
    );
  });

  async function handleAiDiscovery(e: React.FormEvent) {
    e.preventDefault();
    if (searchQuery.trim().length < 2) return;
    setAiLoading(true);
    setAiError('');
    try {
      const catalog = posts.slice(0, 30).map((p) => ({
        id: p.id,
        title: p.title,
        category: p.category,
        language: p.language,
        description: p.description.slice(0, 260),
      }));
      const result = await runAiSearch({
        query: searchQuery.trim(),
        preferredLanguage: profile?.preferredLanguage || 'English',
        catalog,
      });
      setAiResult(result);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI search failed.');
    } finally {
      setAiLoading(false);
    }
  }

  async function handleCreateCommunity(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      await signInWithGoogle();
      return;
    }
    if (newCommName.trim().length < 2) return;
    setCreatingComm(true);
    try {
      const commRef = doc(collection(db, 'communities'));
      const memberRef = doc(db, 'communities', commRef.id, 'members', user.uid);
      const batch = writeBatch(db);
      batch.set(commRef, {
        name: newCommName.trim().slice(0, 80),
        topic: newCommTopic,
        description: newCommDesc.trim().slice(0, 400),
        creatorId: user.uid,
        creatorName: profile?.displayName || user.displayName || 'Creator',
        memberCount: 1,
        language: profile?.preferredLanguage || 'English',
        createdAt: serverTimestamp(),
      });
      batch.set(memberRef, {
        communityId: commRef.id,
        userId: user.uid,
        role: 'owner',
        joinedAt: serverTimestamp(),
      });
      await batch.commit();
      setJoinedCommIds((prev) => new Set(prev).add(commRef.id));
      setNewCommName('');
      setNewCommDesc('');
      setShowCreateComm(false);
      await onRefreshCommunities();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'communities');
    } finally {
      setCreatingComm(false);
    }
  }

  async function handleToggleJoinCommunity(comm: CommunityItem) {
    if (!user) {
      await signInWithGoogle();
      return;
    }
    if (comm.isShowcase) {
      setJoinedCommIds((prev) => {
        const next = new Set(prev);
        if (next.has(comm.id)) next.delete(comm.id);
        else next.add(comm.id);
        return next;
      });
      return;
    }
    const isJoined = joinedCommIds.has(comm.id);
    const memberRef = doc(db, 'communities', comm.id, 'members', user.uid);
    const commRef = doc(db, 'communities', comm.id);
    try {
      const batch = writeBatch(db);
      if (isJoined) {
        batch.delete(memberRef);
        batch.update(commRef, { memberCount: increment(-1) });
      } else {
        batch.set(memberRef, {
          communityId: comm.id,
          userId: user.uid,
          role: 'member',
          joinedAt: serverTimestamp(),
        });
        batch.update(commRef, { memberCount: increment(1) });
      }
      await batch.commit();
      setJoinedCommIds((prev) => {
        const next = new Set(prev);
        if (isJoined) next.delete(comm.id);
        else next.add(comm.id);
        return next;
      });
      await onRefreshCommunities();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `communities/${comm.id}/members/${user.uid}`);
    }
  }

  useEffect(() => {
    if (!activeComm) return;
    if (activeComm.isShowcase) {
      setDiscussions([
        {
          id: 'sample_d1',
          communityId: activeComm.id,
          authorId: activeComm.creatorId,
          authorName: activeComm.creatorName,
          title: 'Welcome thread: what skill are you practicing this week?',
          body: 'Drop a quick note about your current project, favorite resource, or a question for peers across time zones.',
          createdAtMs: Date.now() - 1000 * 60 * 60 * 6,
        },
      ]);
      return;
    }
    let cancelled = false;
    async function loadDisc() {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'communities', activeComm!.id, 'discussions'),
            orderBy('createdAt', 'desc'),
            limit(30),
          ),
        );
        if (!cancelled) {
          setDiscussions(
            snap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                communityId: String(data.communityId),
                authorId: String(data.authorId),
                authorName: String(data.authorName),
                title: String(data.title),
                body: String(data.body),
                createdAtMs: timestampToMs(data.createdAt),
              };
            }),
          );
        }
      } catch (err) {
        console.error('Error loading discussions:', err);
      }
    }
    void loadDisc();
    return () => {
      cancelled = true;
    };
  }, [activeComm]);

  async function handleAddDiscussion(e: React.FormEvent) {
    e.preventDefault();
    if (!activeComm || !discTitle.trim() || !discBody.trim()) return;
    if (!user) {
      await signInWithGoogle();
      return;
    }
    setDiscSubmitting(true);
    try {
      if (activeComm.isShowcase) {
        setDiscussions((prev) => [
          {
            id: `local_${Date.now()}`,
            communityId: activeComm.id,
            authorId: user.uid,
            authorName: profile?.displayName || user.displayName || 'You',
            title: discTitle.trim(),
            body: discBody.trim(),
            createdAtMs: Date.now(),
          },
          ...prev,
        ]);
      } else {
        const ref = await addDoc(collection(db, 'communities', activeComm.id, 'discussions'), {
          communityId: activeComm.id,
          authorId: user.uid,
          authorName: profile?.displayName || user.displayName || 'Member',
          title: discTitle.trim().slice(0, 120),
          body: discBody.trim().slice(0, 1200),
          createdAt: serverTimestamp(),
        });
        setDiscussions((prev) => [
          {
            id: ref.id,
            communityId: activeComm.id,
            authorId: user.uid,
            authorName: profile?.displayName || user.displayName || 'Member',
            title: discTitle.trim(),
            body: discBody.trim(),
            createdAtMs: Date.now(),
          },
          ...prev,
        ]);
      }
      setDiscTitle('');
      setDiscBody('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `communities/${activeComm.id}/discussions`);
    } finally {
      setDiscSubmitting(false);
    }
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-10 pb-24 md:pb-12">
      {/* Search & Multilingual AI Discovery Header */}
      <section className="space-y-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance">
            Discover across languages and skills
          </h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Search topics, creators, and learning communities — or ask AI to rank relevant videos in any language.
          </p>
        </div>

        <form onSubmit={handleAiDiscovery} className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!e.target.value.trim()) setAiResult(null);
              }}
              placeholder="Search robotics, French acoustic music, passive cooling, broth..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600"
            />
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Filter by language"
              value={langFilter}
              onChange={(e) => setLangFilter(e.target.value)}
              className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600"
            >
              <option value="All">All languages</option>
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>

            <button
              type="submit"
              disabled={aiLoading || searchQuery.trim().length < 2}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-medium hover:bg-rose-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              {aiLoading ? 'Searching...' : 'AI search'}
            </button>
          </div>
        </form>

        {aiError && <p className="text-xs text-rose-600">{aiError}</p>}

        {aiResult && (
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 max-w-2xl">
              <p className="text-sm text-zinc-900 dark:text-zinc-100">{aiResult.summary}</p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Explore beyond your feed: <span className="text-zinc-800 dark:text-zinc-200 font-medium">{aiResult.exploreTopic}</span> · {aiResult.aiNote}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setAiResult(null);
                setSearchQuery('');
              }}
              className="text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
            >
              Clear
            </button>
          </div>
        )}

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                category === cat
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                  : 'bg-zinc-200/70 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </section>

      {/* Trending & Filtered Video Grid */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Trending & recommended videos</h2>
          <span className="text-xs text-zinc-500 font-mono tabular-nums">{filteredPosts.length} results</span>
        </div>

        {filteredPosts.length === 0 ? (
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 text-center space-y-2">
            <p className="text-sm font-medium">No videos match that filter.</p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Try switching categories, clearing the language filter, or searching another skill.
            </p>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredPosts.map((post) => (
              <button
                key={post.id}
                type="button"
                onClick={() => onOpenPost(post.id)}
                className="group text-left rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors cursor-pointer flex flex-col"
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-zinc-200 dark:bg-zinc-800">
                  <MediaFrame
                    src={post.posterUrl}
                    alt={post.title}
                    fallbackLabel={post.title}
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                  />
                  {post.durationSec > 0 && (
                    <span className="absolute bottom-2 right-2 bg-black/75 text-white text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded">
                      {formatDuration(post.durationSec)}
                    </span>
                  )}
                </div>
                <div className="p-4 space-y-1.5 flex-1">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {post.category} · {post.language} · {post.type}
                  </p>
                  <h3 className="text-sm font-semibold line-clamp-2 leading-snug">{post.title}</h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 pt-1">
                    {post.authorName} · {formatCount(post.viewsCount)} views · {formatCount(post.likesCount)} likes
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Creators to Follow */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Popular & emerging creators</h2>
          <span className="text-xs text-zinc-500 flex items-center gap-1">
            <Globe2 className="w-3.5 h-3.5" />
            Global voices
          </span>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {creators.map((c) => {
            const isFollowing = followingIds.has(c.uid);
            const isSelf = user?.uid === c.uid;
            return (
              <div
                key={c.uid}
                className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 flex flex-col gap-3"
              >
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-full overflow-hidden shrink-0 bg-zinc-200 dark:bg-zinc-800">
                    <MediaFrame src={c.avatarUrl} alt={c.displayName} fallbackLabel={c.displayName.slice(0, 2)} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold truncate">{c.displayName}</h3>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                      @{c.handle} · {c.location || c.preferredLanguage}
                    </p>
                  </div>
                </div>
                <p className="text-xs text-zinc-600 dark:text-zinc-300 line-clamp-2 leading-relaxed flex-1">
                  {c.bio}
                </p>
                <div className="flex items-center justify-between pt-2 border-t border-zinc-100 dark:border-zinc-800">
                  <span className="text-xs text-zinc-500 font-mono tabular-nums">
                    {formatCount(c.followersCount)} followers
                  </span>
                  {!isSelf && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenCreatorChat(c.uid, c.displayName)}
                        className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Message
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!user) return void signInWithGoogle();
                          void toggleFollowUser(c.uid, c.uid.startsWith('creator_'));
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          isFollowing
                            ? 'border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200'
                            : 'bg-rose-600 text-white hover:bg-rose-700'
                        }`}
                      >
                        {isFollowing ? <UserCheck className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                        {isFollowing ? 'Following' : 'Follow'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Education & Interest-Based Communities */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-rose-600" />
              Learning communities
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Join topic-based spaces for skill sharing, peer feedback, and multilingual discussions.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!user) return void signInWithGoogle();
              setShowCreateComm((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            New community
          </button>
        </div>

        {showCreateComm && (
          <form
            onSubmit={handleCreateCommunity}
            className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3"
          >
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                maxLength={80}
                value={newCommName}
                onChange={(e) => setNewCommName(e.target.value)}
                placeholder="Community name"
                className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600"
              />
              <select
                value={newCommTopic}
                onChange={(e) => setNewCommTopic(e.target.value)}
                className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600"
              >
                {CATEGORIES.filter((c) => c !== 'All').map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              maxLength={400}
              rows={2}
              value={newCommDesc}
              onChange={(e) => setNewCommDesc(e.target.value)}
              placeholder="What will people learn and build together here?"
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600 resize-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateComm(false)}
                className="px-3 py-1.5 text-xs text-zinc-500 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingComm}
                className="px-4 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {creatingComm ? 'Creating...' : 'Create community'}
              </button>
            </div>
          </form>
        )}

        <div className="grid md:grid-cols-3 gap-4">
          {communities.map((comm) => {
            const joined = joinedCommIds.has(comm.id);
            return (
              <div
                key={comm.id}
                className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 flex flex-col gap-3"
              >
                <div className="space-y-1">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {comm.topic} · {comm.language}
                  </p>
                  <h3 className="text-base font-semibold">{comm.name}</h3>
                </div>
                <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed flex-1">
                  {comm.description}
                </p>
                <div className="flex items-center justify-between pt-2 border-t border-zinc-100 dark:border-zinc-800">
                  <span className="text-xs text-zinc-500 inline-flex items-center gap-1 font-mono tabular-nums">
                    <Users className="w-3.5 h-3.5" />
                    {formatCount(comm.memberCount)}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveComm(comm)}
                      className="text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:underline cursor-pointer"
                    >
                      Discussions
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleJoinCommunity(comm)}
                      className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                        joined
                          ? 'border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200'
                          : 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                      }`}
                    >
                      {joined ? 'Joined' : 'Join'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Community Discussions Drawer */}
      {activeComm && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm">
          <div className="w-full max-w-lg h-full bg-white dark:bg-zinc-950 border-l border-zinc-200 dark:border-zinc-800 flex flex-col">
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">{activeComm.name}</h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {activeComm.topic} · Knowledge-sharing threads
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveComm(null)}
                aria-label="Close discussions"
                className="p-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {discussions.length === 0 ? (
                <p className="text-sm text-zinc-500">No threads yet. Share the first question or tip.</p>
              ) : (
                discussions.map((d) => (
                  <article
                    key={d.id}
                    className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 p-4 space-y-1.5"
                  >
                    <h3 className="text-sm font-semibold">{d.title}</h3>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {d.authorName} · {formatRelativeTime(d.createdAtMs)}
                    </p>
                    <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed pt-1">{d.body}</p>
                  </article>
                ))
              )}
            </div>

            <form
              onSubmit={handleAddDiscussion}
              className="p-4 border-t border-zinc-200 dark:border-zinc-800 space-y-2.5"
            >
              <input
                type="text"
                value={discTitle}
                onChange={(e) => setDiscTitle(e.target.value)}
                maxLength={120}
                placeholder="Thread title"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600"
              />
              <textarea
                value={discBody}
                onChange={(e) => setDiscBody(e.target.value)}
                maxLength={1200}
                rows={2}
                placeholder="Share what you learned or ask the community..."
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600 resize-none"
              />
              <button
                type="submit"
                disabled={discSubmitting}
                className="w-full py-2 rounded-lg bg-rose-600 text-white text-sm font-medium hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {user ? (discSubmitting ? 'Posting...' : 'Post discussion') : 'Sign in to post'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
