import { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
} from 'firebase/firestore';
import { Bell, Calendar, Info, Radio, Send, Users } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { STUDIO_MEDIA } from '../data/showcaseCatalog';
import { useAuth } from './AuthContext';
import { MediaFrame } from './MediaFallback';
import {
  CATEGORIES,
  formatRelativeTime,
  LANGUAGES,
  timestampToMs,
  type LiveChatItem,
  type LiveSessionItem,
} from '../types/models';

interface LiveViewProps {
  sessions: LiveSessionItem[];
  onRefreshSessions: () => Promise<void>;
}

export function LiveView({ sessions, onRefreshSessions }: LiveViewProps) {
  const { user, profile, signInWithGoogle } = useAuth();
  const [selectedId, setSelectedId] = useState<string>(sessions[0]?.id || '');
  const [chatItems, setChatItems] = useState<LiveChatItem[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [remindedIds, setRemindedIds] = useState<Set<string>>(new Set());

  const [showSchedule, setShowSchedule] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCat, setNewCat] = useState('Technology');
  const [newLang, setNewLang] = useState('English');
  const [newWhen, setNewWhen] = useState('This Saturday · 17:00 UTC');
  const [scheduling, setScheduling] = useState(false);

  const activeSession = sessions.find((s) => s.id === selectedId) || sessions[0];

  useEffect(() => {
    if (!activeSession) return;
    if (activeSession.isShowcase) {
      setChatItems([
        {
          id: 'sample_lc1',
          sessionId: activeSession.id,
          authorId: activeSession.hostId,
          authorName: activeSession.hostName,
          text: 'Welcome to the room preview. Drop questions here for the upcoming Q&A.',
          createdAtMs: Date.now() - 1000 * 60 * 12,
        },
      ]);
      return;
    }

    const q = query(
      collection(db, 'liveSessions', activeSession.id, 'chat'),
      orderBy('createdAt', 'asc'),
      limit(60),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setChatItems(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              sessionId: String(data.sessionId),
              authorId: String(data.authorId),
              authorName: String(data.authorName),
              text: String(data.text),
              createdAtMs: timestampToMs(data.createdAt),
            };
          }),
        );
      },
      (err) => {
        console.error('Live chat listener error:', err);
      },
    );
    return unsub;
  }, [activeSession?.id, activeSession?.isShowcase]);

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!activeSession || !chatInput.trim()) return;
    if (!user) {
      await signInWithGoogle();
      return;
    }
    const text = chatInput.trim().slice(0, 400);
    setChatSending(true);
    try {
      if (activeSession.isShowcase) {
        setChatItems((prev) => [
          ...prev,
          {
            id: `local_${Date.now()}`,
            sessionId: activeSession.id,
            authorId: user.uid,
            authorName: profile?.displayName || user.displayName || 'You',
            text,
            createdAtMs: Date.now(),
          },
        ]);
      } else {
        await addDoc(collection(db, 'liveSessions', activeSession.id, 'chat'), {
          sessionId: activeSession.id,
          authorId: user.uid,
          authorName: profile?.displayName || user.displayName || 'Viewer',
          text,
          createdAt: serverTimestamp(),
        });
      }
      setChatInput('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `liveSessions/${activeSession.id}/chat`);
    } finally {
      setChatSending(false);
    }
  }

  async function handleToggleReminder(session: LiveSessionItem) {
    if (!user) {
      await signInWithGoogle();
      return;
    }
    setRemindedIds((prev) => {
      const next = new Set(prev);
      if (next.has(session.id)) next.delete(session.id);
      else next.add(session.id);
      return next;
    });
    if (!remindedIds.has(session.id)) {
      void addDoc(collection(db, 'users', user.uid, 'notifications'), {
        userId: user.uid,
        actorId: user.uid,
        actorName: session.hostName,
        type: 'live',
        text: `Reminder set for "${session.title.slice(0, 60)}" (${session.scheduledFor})`,
        targetId: session.id,
        read: false,
        createdAt: serverTimestamp(),
      }).catch(() => {});
    }
  }

  async function handleScheduleSession(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      await signInWithGoogle();
      return;
    }
    if (newTitle.trim().length < 2) return;
    setScheduling(true);
    try {
      const ref = await addDoc(collection(db, 'liveSessions'), {
        hostId: user.uid,
        hostName: profile?.displayName || user.displayName || 'Creator',
        hostHandle: profile?.handle || 'creator',
        title: newTitle.trim().slice(0, 120),
        category: newCat,
        language: newLang,
        posterUrl: STUDIO_MEDIA.liveDesign,
        status: 'scheduled',
        viewerCount: 0,
        scheduledFor: newWhen.trim().slice(0, 60),
        createdAt: serverTimestamp(),
      });
      setNewTitle('');
      setShowSchedule(false);
      await onRefreshSessions();
      setSelectedId(ref.id);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'liveSessions');
    } finally {
      setScheduling(false);
    }
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-24 md:pb-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight flex items-center gap-2.5">
            <Radio className="w-6 h-6 text-rose-600" />
            Live rooms
          </h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Discover scheduled sessions, preview broadcast stages, and join real-time discussion rooms.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!user) return void signInWithGoogle();
            setShowSchedule((v) => !v);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-medium hover:bg-rose-700 cursor-pointer"
        >
          <Calendar className="w-4 h-4" />
          Schedule session
        </button>
      </div>

      {/* Honest Infrastructure Disclosure */}
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-start gap-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200">
        <Info className="w-5 h-5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        <p className="leading-relaxed">
          <strong>Streaming infrastructure required:</strong> Live room scheduling and real-time chat are active, while low-latency video ingest/playback requires connecting a WebRTC or RTMP/HLS provider (for example, LiveKit, Mux, or Cloudflare Stream). Preview rooms below are static stage previews, not operational broadcasts.
        </p>
      </div>

      {showSchedule && (
        <form
          onSubmit={handleScheduleSession}
          className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3"
        >
          <h2 className="text-sm font-semibold">Schedule a live room</h2>
          <div className="grid sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              maxLength={120}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Session title"
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
            />
            <input
              type="text"
              required
              maxLength={60}
              value={newWhen}
              onChange={(e) => setNewWhen(e.target.value)}
              placeholder="Date and UTC time"
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <select
              value={newCat}
              onChange={(e) => setNewCat(e.target.value)}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
            >
              {CATEGORIES.filter((c) => c !== 'All').map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={newLang}
              onChange={(e) => setNewLang(e.target.value)}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
            >
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowSchedule(false)}
              className="px-3 py-1.5 text-xs text-zinc-500 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={scheduling}
              className="px-4 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
            >
              {scheduling ? 'Scheduling...' : 'Save session'}
            </button>
          </div>
        </form>
      )}

      {activeSession && (
        <div className="grid lg:grid-cols-[1fr_340px] gap-5 items-stretch">
          {/* Preview Stage */}
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden flex flex-col">
            <div className="relative aspect-video bg-zinc-950">
              <MediaFrame
                src={activeSession.posterUrl}
                alt={activeSession.title}
                fallbackLabel={activeSession.title}
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-black/30" />
              <div className="absolute top-3 left-3 right-3 flex items-center justify-between text-xs text-white">
                <span>
                  {activeSession.status === 'preview' ? 'Stage preview (offline stream)' : 'Scheduled room'}
                </span>
                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                  <Users className="w-3.5 h-3.5" />
                  {activeSession.viewerCount} viewers
                </span>
              </div>
              <div className="absolute bottom-4 left-4 right-4 text-white space-y-1">
                <p className="text-xs text-white/80">
                  {activeSession.category} · {activeSession.language} · {activeSession.scheduledFor}
                </p>
                <h2 className="text-lg sm:text-xl font-semibold">{activeSession.title}</h2>
                <p className="text-xs text-white/85">
                  Hosted by {activeSession.hostName} (@{activeSession.hostHandle})
                </p>
              </div>
            </div>
            <div className="p-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Connect RTMP/WebRTC stream key endpoints in your backend before going live to global viewers.
              </p>
              <button
                type="button"
                onClick={() => void handleToggleReminder(activeSession)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer ${
                  remindedIds.has(activeSession.id)
                    ? 'border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200'
                    : 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                }`}
              >
                <Bell className="w-3.5 h-3.5" />
                {remindedIds.has(activeSession.id) ? 'Reminder saved' : 'Notify me'}
              </button>
            </div>
          </div>

          {/* Room Chat */}
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex flex-col min-h-[340px]">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800">
              <h3 className="text-sm font-semibold">Room chat</h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {activeSession.isShowcase ? 'Sample room thread' : 'Synced via Cloud Firestore'}
              </p>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-3 max-h-[320px]">
              {chatItems.length === 0 ? (
                <p className="text-xs text-zinc-500">No messages yet. Say hello to the host.</p>
              ) : (
                chatItems.map((m) => (
                  <div key={m.id} className="space-y-0.5">
                    <p className="text-xs">
                      <span className="font-semibold">{m.authorName}</span>{' '}
                      <span className="text-zinc-400">{formatRelativeTime(m.createdAtMs)}</span>
                    </p>
                    <p className="text-sm text-zinc-700 dark:text-zinc-300">{m.text}</p>
                  </div>
                ))
              )}
            </div>
            <form
              onSubmit={handleSendChat}
              className="p-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                maxLength={400}
                placeholder={user ? 'Ask a question...' : 'Sign in to chat...'}
                className="flex-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-rose-600"
              />
              <button
                type="submit"
                disabled={chatSending}
                aria-label="Send chat message"
                className="min-h-[36px] min-w-[36px] rounded-lg bg-rose-600 text-white flex items-center justify-center cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Scheduled Sessions List */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Upcoming & preview rooms</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {sessions.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSelectedId(s.id)}
              className={`text-left rounded-2xl border overflow-hidden transition-colors cursor-pointer ${
                activeSession?.id === s.id
                  ? 'border-rose-600 bg-white dark:bg-zinc-900'
                  : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-zinc-400 dark:hover:border-zinc-600'
              }`}
            >
              <div className="aspect-video w-full overflow-hidden bg-zinc-200 dark:bg-zinc-800">
                <MediaFrame src={s.posterUrl} alt={s.title} />
              </div>
              <div className="p-4 space-y-1">
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {s.category} · {s.language} · {s.scheduledFor}
                </p>
                <h3 className="text-sm font-semibold line-clamp-2">{s.title}</h3>
                <p className="text-xs text-zinc-500">{s.hostName}</p>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
