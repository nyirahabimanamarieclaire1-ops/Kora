import { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Ban,
  Bell,
  Flag,
  Languages,
  MessageSquarePlus,
  Phone,
  Send,
  Video,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { translateText } from '../lib/aiClient';
import { useAuth } from './AuthContext';
import { ReportModal } from './ReportModal';
import {
  formatRelativeTime,
  LANGUAGES,
  timestampToMs,
  type ConversationItem,
  type MessageItem,
  type UserProfile,
} from '../types/models';

interface MessagesViewProps {
  creators: UserProfile[];
  pendingChatTarget: { uid: string; name: string } | null;
  onClearPendingTarget: () => void;
}

export function MessagesView({ creators, pendingChatTarget, onClearPendingTarget }: MessagesViewProps) {
  const {
    user,
    profile,
    notifications,
    unreadNotifications,
    blockedIds,
    signInWithGoogle,
    toggleBlockUser,
    markNotificationRead,
  } = useAuth();

  const [tab, setTab] = useState<'chats' | 'notifications'>('chats');
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [msgText, setMsgText] = useState('');
  const [sending, setSending] = useState(false);

  const [showNewChat, setShowNewChat] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [groupTitle, setGroupTitle] = useState('');
  const [selectedPeers, setSelectedPeers] = useState<UserProfile[]>([]);

  const [targetLang, setTargetLang] = useState(profile?.preferredLanguage || 'English');
  const [translatedMsgs, setTranslatedMsgs] = useState<Record<string, string>>({});
  const [reportTarget, setReportTarget] = useState<{ id: string; label: string; type: 'message' | 'user' } | null>(null);
  const [callNotice, setCallNotice] = useState('');

  // Subscribe to conversations where user is a participant
  useEffect(() => {
    if (!user) {
      setConversations([]);
      setActiveConvId(null);
      return;
    }
    const q = query(
      collection(db, 'conversations'),
      where('participantIds', 'array-contains', user.uid),
      limit(30),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              title: String(data.title || 'Conversation'),
              isGroup: Boolean(data.isGroup),
              participantIds: Array.isArray(data.participantIds) ? data.participantIds.map(String) : [],
              participantNames: Array.isArray(data.participantNames) ? data.participantNames.map(String) : [],
              lastMessage: String(data.lastMessage || ''),
              lastSenderId: String(data.lastSenderId || ''),
              updatedAtMs: timestampToMs(data.updatedAt),
            } as ConversationItem;
          })
          .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
        setConversations(list);
        if (!activeConvId && list.length > 0) setActiveConvId(list[0].id);
      },
      (err) => {
        console.error('Conversations listener error:', err);
      },
    );
    return unsub;
  }, [user?.uid]);

  // Handle shortcut chat target from Feed/Discover
  useEffect(() => {
    if (!pendingChatTarget || !user) return;
    const existing = conversations.find(
      (c) => !c.isGroup && c.participantIds.includes(pendingChatTarget.uid),
    );
    if (existing) {
      setActiveConvId(existing.id);
      setTab('chats');
      onClearPendingTarget();
    } else {
      const peer = creators.find((c) => c.uid === pendingChatTarget.uid) || {
        uid: pendingChatTarget.uid,
        displayName: pendingChatTarget.name,
        handle: pendingChatTarget.name.toLowerCase().replace(/\s+/g, ''),
        bio: '',
        avatarUrl: '',
        location: '',
        preferredLanguage: 'English',
        isCreator: true,
        followersCount: 0,
        followingCount: 0,
        postsCount: 0,
        interests: [],
      };
      setSelectedPeers([peer]);
      setShowNewChat(true);
      setTab('chats');
      onClearPendingTarget();
    }
  }, [pendingChatTarget, user, conversations, creators, onClearPendingTarget]);

  // Subscribe to messages for active conversation
  useEffect(() => {
    if (!user || !activeConvId) {
      setMessages([]);
      return;
    }
    const q = query(
      collection(db, 'conversations', activeConvId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(100),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setMessages(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              conversationId: String(data.conversationId),
              senderId: String(data.senderId),
              senderName: String(data.senderName),
              text: String(data.text),
              language: String(data.language || 'English'),
              createdAtMs: timestampToMs(data.createdAt),
            };
          }),
        );
      },
      (err) => {
        console.error('Messages listener error:', err);
      },
    );
    return unsub;
  }, [user?.uid, activeConvId]);

  async function handleStartConversation(e: React.FormEvent) {
    e.preventDefault();
    if (!user || selectedPeers.length === 0) return;
    const isGroup = selectedPeers.length > 1;
    const participantIds = [user.uid, ...selectedPeers.map((p) => p.uid)].slice(0, 12);
    const participantNames = [
      profile?.displayName || user.displayName || 'You',
      ...selectedPeers.map((p) => p.displayName),
    ].slice(0, 12);
    const title = (isGroup ? groupTitle.trim() || selectedPeers.map((p) => p.displayName).join(', ') : selectedPeers[0].displayName).slice(0, 80);

    try {
      const ref = await addDoc(collection(db, 'conversations'), {
        title,
        isGroup,
        participantIds,
        participantNames,
        lastMessage: 'Conversation started',
        lastSenderId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setActiveConvId(ref.id);
      setShowNewChat(false);
      setSelectedPeers([]);
      setGroupTitle('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'conversations');
    }
  }

  async function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !activeConvId || !msgText.trim()) return;
    const text = msgText.trim().slice(0, 1500);
    setSending(true);
    try {
      await addDoc(collection(db, 'conversations', activeConvId, 'messages'), {
        conversationId: activeConvId,
        senderId: user.uid,
        senderName: profile?.displayName || user.displayName || 'You',
        text,
        language: profile?.preferredLanguage || 'English',
        createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'conversations', activeConvId), {
        lastMessage: text.slice(0, 280),
        lastSenderId: user.uid,
        updatedAt: serverTimestamp(),
      });
      setMsgText('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `conversations/${activeConvId}/messages`);
    } finally {
      setSending(false);
    }
  }

  async function handleTranslateMessage(msg: MessageItem) {
    try {
      const res = await translateText({
        text: msg.text,
        sourceLanguage: msg.language,
        targetLanguage: targetLang,
      });
      setTranslatedMsgs((prev) => ({ ...prev, [msg.id]: res.translatedText }));
    } catch {
      setTranslatedMsgs((prev) => ({ ...prev, [msg.id]: 'Translation unavailable right now.' }));
    }
  }

  const activeConv = conversations.find((c) => c.id === activeConvId) || null;
  const otherPeerId = activeConv?.participantIds.find((id) => id !== user?.uid);
  const searchedCreators = creators.filter(
    (c) =>
      c.uid !== user?.uid &&
      (c.displayName.toLowerCase().includes(userSearch.trim().toLowerCase()) ||
        c.handle.toLowerCase().includes(userSearch.trim().toLowerCase())),
  );

  if (!user) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-semibold">Private & multilingual messaging</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Sign in to start private or group conversations, translate messages across languages, manage notifications, and control blocked users.
        </p>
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

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5 pb-24 md:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => setTab('chats')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              tab === 'chats'
                ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-sm'
                : 'text-zinc-600 dark:text-zinc-400'
            }`}
          >
            Messages
          </button>
          <button
            type="button"
            onClick={() => setTab('notifications')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer inline-flex items-center gap-1.5 ${
              tab === 'notifications'
                ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-sm'
                : 'text-zinc-600 dark:text-zinc-400'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            Notifications{unreadNotifications > 0 ? ` (${unreadNotifications})` : ''}
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowNewChat((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 cursor-pointer"
        >
          <MessageSquarePlus className="w-4 h-4" />
          New chat
        </button>
      </div>

      {showNewChat && (
        <form
          onSubmit={handleStartConversation}
          className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3"
        >
          <h2 className="text-sm font-semibold">Start a private or group conversation</h2>
          <input
            type="text"
            value={userSearch}
            onChange={(e) => setUserSearch(e.target.value)}
            placeholder="Search creators by name or handle..."
            className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
          />
          <div className="flex flex-wrap gap-2">
            {searchedCreators.slice(0, 8).map((c) => {
              const picked = selectedPeers.some((p) => p.uid === c.uid);
              return (
                <button
                  key={c.uid}
                  type="button"
                  onClick={() =>
                    setSelectedPeers((prev) =>
                      picked ? prev.filter((p) => p.uid !== c.uid) : [...prev.slice(0, 10), c],
                    )
                  }
                  className={`px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${
                    picked
                      ? 'border-rose-600 bg-rose-600/10 text-rose-600'
                      : 'border-zinc-200 dark:border-zinc-700'
                  }`}
                >
                  {c.displayName} (@{c.handle})
                </button>
              );
            })}
          </div>
          {selectedPeers.length > 1 && (
            <input
              type="text"
              value={groupTitle}
              onChange={(e) => setGroupTitle(e.target.value)}
              maxLength={80}
              placeholder="Group conversation name"
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
            />
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowNewChat(false);
                setSelectedPeers([]);
              }}
              className="px-3 py-1.5 text-xs text-zinc-500 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={selectedPeers.length === 0}
              className="px-4 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
            >
              Start conversation
            </button>
          </div>
        </form>
      )}

      {tab === 'notifications' ? (
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 divide-y divide-zinc-100 dark:divide-zinc-800">
          {notifications.length === 0 ? (
            <p className="p-8 text-center text-sm text-zinc-500">No notifications yet.</p>
          ) : (
            notifications.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => void markNotificationRead(n.id)}
                className={`w-full text-left p-4 flex items-center justify-between gap-4 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 cursor-pointer ${
                  !n.read ? 'bg-rose-600/5' : ''
                }`}
              >
                <div className="space-y-0.5">
                  <p className="text-sm">
                    <span className="font-semibold">{n.actorName}</span> {n.text}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {n.type} · {formatRelativeTime(n.createdAtMs)}
                  </p>
                </div>
                {!n.read && <span className="text-xs font-medium text-rose-600 shrink-0">Unread</span>}
              </button>
            ))
          )}
        </div>
      ) : (
        <div className="grid md:grid-cols-[280px_1fr] gap-4 min-h-[520px]">
          {/* Conversation List */}
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-500">
              Conversations ({conversations.length})
            </div>
            <div className="flex-1 divide-y divide-zinc-100 dark:divide-zinc-800 overflow-y-auto">
              {conversations.length === 0 ? (
                <p className="p-6 text-xs text-zinc-500 text-center">
                  No conversations yet. Click &ldquo;New chat&rdquo; to connect with a creator.
                </p>
              ) : (
                conversations.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setActiveConvId(c.id)}
                    className={`w-full text-left p-4 space-y-1 transition-colors cursor-pointer ${
                      activeConvId === c.id
                        ? 'bg-zinc-100 dark:bg-zinc-800'
                        : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold truncate">{c.title}</p>
                      <span className="text-[11px] text-zinc-400 shrink-0">
                        {formatRelativeTime(c.updatedAtMs)}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                      {c.isGroup ? 'Group · ' : ''}
                      {c.lastMessage}
                    </p>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Active Conversation Thread */}
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex flex-col overflow-hidden">
            {!activeConv ? (
              <div className="flex-1 flex items-center justify-center p-8 text-center text-sm text-zinc-500">
                Select a conversation or start a new chat.
              </div>
            ) : (
              <>
                <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">{activeConv.title}</h2>
                    <p className="text-xs text-zinc-500">
                      {activeConv.participantNames.join(', ')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Translate messages to"
                      value={targetLang}
                      onChange={(e) => setTargetLang(e.target.value)}
                      className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2 py-1 text-xs"
                    >
                      {LANGUAGES.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      title="Voice call (planned integration)"
                      onClick={() =>
                        setCallNotice('Voice & video calling architecture is prepared for a future WebRTC integration.')
                      }
                      className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <Phone className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      title="Video call (planned integration)"
                      onClick={() =>
                        setCallNotice('Voice & video calling architecture is prepared for a future WebRTC integration.')
                      }
                      className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <Video className="w-4 h-4" />
                    </button>
                    {otherPeerId && (
                      <button
                        type="button"
                        title={blockedIds.has(otherPeerId) ? 'Unblock user' : 'Block user'}
                        onClick={() => void toggleBlockUser(otherPeerId)}
                        className={`p-2 rounded-lg cursor-pointer ${
                          blockedIds.has(otherPeerId)
                            ? 'text-rose-600 bg-rose-600/10'
                            : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                        }`}
                      >
                        <Ban className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {callNotice && (
                  <div className="px-4 py-2 bg-zinc-100 dark:bg-zinc-800/70 text-xs text-zinc-600 dark:text-zinc-300 flex items-center justify-between">
                    <span>{callNotice}</span>
                    <button type="button" onClick={() => setCallNotice('')} className="underline cursor-pointer">
                      Dismiss
                    </button>
                  </div>
                )}

                <div className="flex-1 overflow-y-auto p-4 space-y-3 max-h-[380px]">
                  {messages.map((m) => {
                    const mine = m.senderId === user.uid;
                    return (
                      <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'} gap-1`}>
                        <div
                          className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm ${
                            mine
                              ? 'bg-rose-600 text-white'
                              : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100'
                          }`}
                        >
                          {!mine && <p className="text-[11px] font-semibold opacity-75 mb-0.5">{m.senderName}</p>}
                          <p>{m.text}</p>
                          {translatedMsgs[m.id] && (
                            <p className="mt-1.5 pt-1.5 border-t border-white/20 dark:border-zinc-700 text-xs opacity-90">
                              {translatedMsgs[m.id]}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-zinc-400 px-1">
                          <span>{formatRelativeTime(m.createdAtMs)}</span>
                          {!mine && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleTranslateMessage(m)}
                                className="inline-flex items-center gap-0.5 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                              >
                                <Languages className="w-3 h-3" />
                                Translate
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setReportTarget({ id: m.id, label: m.text.slice(0, 60), type: 'message' })
                                }
                                className="inline-flex items-center gap-0.5 hover:text-rose-600 cursor-pointer"
                              >
                                <Flag className="w-3 h-3" />
                                Report
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <form
                  onSubmit={handleSendMessage}
                  className="p-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={msgText}
                    onChange={(e) => setMsgText(e.target.value)}
                    maxLength={1500}
                    placeholder="Write a message..."
                    className="flex-1 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600"
                  />
                  <button
                    type="submit"
                    disabled={sending || !msgText.trim()}
                    aria-label="Send message"
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-rose-600 text-white flex items-center justify-center disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {reportTarget && (
        <ReportModal
          targetType={reportTarget.type}
          targetId={reportTarget.id}
          targetLabel={reportTarget.label}
          onClose={() => setReportTarget(null)}
        />
      )}
    </div>
  );
}
