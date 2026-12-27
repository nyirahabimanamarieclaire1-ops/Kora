import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  increment,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  ADMIN_EMAIL,
  sanitizeHandle,
  timestampToMs,
  type NotificationItem,
  type UserPrivateSettings,
  type UserProfile,
} from '../types/models';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  profile: UserProfile | null;
  privateSettings: UserPrivateSettings | null;
  savedPostIds: Set<string>;
  followingIds: Set<string>;
  blockedIds: Set<string>;
  notifications: NotificationItem[];
  unreadNotifications: number;
  authError: string;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateProfileData: (updates: Partial<Pick<UserProfile, 'displayName' | 'handle' | 'bio' | 'location' | 'preferredLanguage' | 'isCreator' | 'interests'>>) => Promise<void>;
  updatePrivateSettings: (updates: Partial<Omit<UserPrivateSettings, 'uid' | 'updatedAt'>>) => Promise<void>;
  toggleSavePost: (postId: string, isShowcase?: boolean) => Promise<void>;
  toggleFollowUser: (targetUid: string, isShowcase?: boolean) => Promise<void>;
  toggleBlockUser: (targetUid: string) => Promise<void>;
  markNotificationRead: (notificationId: string) => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateSettings, setPrivateSettings] = useState<UserPrivateSettings | null>(null);
  const [savedPostIds, setSavedPostIds] = useState<Set<string>>(new Set());
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [authError, setAuthError] = useState('');

  const isAdmin = Boolean(user?.emailVerified && user?.email === ADMIN_EMAIL);

  const loadUserRecords = useCallback(async (u: User) => {
    const profileRef = doc(db, 'users', u.uid);
    const settingsRef = doc(db, 'users', u.uid, 'private', 'settings');

    try {
      const snap = await getDoc(profileRef);
      if (snap.exists()) {
        setProfile(snap.data() as UserProfile);
      } else {
        const displayName = (u.displayName || u.email?.split('@')[0] || 'Creator').slice(0, 80);
        const handle = sanitizeHandle(u.email?.split('@')[0] || displayName);
        const newProfile: UserProfile = {
          uid: u.uid,
          displayName,
          handle,
          bio: 'Exploring video, ideas, and global communities on Kora.',
          avatarUrl: u.photoURL && u.photoURL.startsWith('https://') ? u.photoURL : '',
          location: '',
          preferredLanguage: 'English',
          isCreator: true,
          followersCount: 0,
          followingCount: 0,
          postsCount: 0,
          interests: ['technology', 'education', 'design'],
        };
        await setDoc(profileRef, {
          ...newProfile,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setProfile(newProfile);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${u.uid}`);
    }

    try {
      const sSnap = await getDoc(settingsRef);
      if (sSnap.exists()) {
        setPrivateSettings(sSnap.data() as UserPrivateSettings);
      } else {
        const newSettings: UserPrivateSettings = {
          uid: u.uid,
          email: u.email || '',
          accountPrivate: false,
          allowDms: 'everyone',
          aiRecommendationsEnabled: true,
          aiPersonalizationLevel: 'balanced',
          ageGroupConfirmed: 'unset',
          preferredLanguages: ['English'],
        };
        await setDoc(settingsRef, {
          ...newSettings,
          updatedAt: serverTimestamp(),
        });
        setPrivateSettings(newSettings);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${u.uid}/private/settings`);
    }

    // Load user-owned saved posts, follows, blocks, and notifications (bounded queries)
    const [savedRes, followRes, blockRes, notifRes] = await Promise.allSettled([
      getDocs(query(collection(db, 'users', u.uid, 'saved'), where('userId', '==', u.uid), limit(100))),
      getDocs(query(collection(db, 'users', u.uid, 'follows'), where('followerId', '==', u.uid), limit(100))),
      getDocs(query(collection(db, 'users', u.uid, 'blocks'), where('userId', '==', u.uid), limit(100))),
      getDocs(query(collection(db, 'users', u.uid, 'notifications'), where('userId', '==', u.uid), limit(30))),
    ]);

    if (savedRes.status === 'fulfilled') {
      setSavedPostIds(new Set(savedRes.value.docs.map((d) => d.id)));
    }
    if (followRes.status === 'fulfilled') {
      setFollowingIds(new Set(followRes.value.docs.map((d) => d.id)));
    }
    if (blockRes.status === 'fulfilled') {
      setBlockedIds(new Set(blockRes.value.docs.map((d) => d.id)));
    }
    if (notifRes.status === 'fulfilled') {
      const items = notifRes.value.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            userId: String(data.userId || u.uid),
            actorId: String(data.actorId || ''),
            actorName: String(data.actorName || ''),
            type: data.type || 'system',
            text: String(data.text || ''),
            targetId: String(data.targetId || ''),
            read: Boolean(data.read),
            createdAtMs: timestampToMs(data.createdAt),
          } as NotificationItem;
        })
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      setNotifications(items);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        try {
          await loadUserRecords(nextUser);
        } catch (err) {
          console.error('Error hydrating profile:', err);
        }
      } else {
        setProfile(null);
        setPrivateSettings(null);
        setSavedPostIds(new Set());
        setFollowingIds(new Set());
        setBlockedIds(new Set());
        setNotifications([]);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [loadUserRecords]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    }
  }, []);

  const signOut = useCallback(async () => {
    await firebaseSignOut(auth);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (user) {
      await loadUserRecords(user);
    }
  }, [user, loadUserRecords]);

  const updateProfileData = useCallback(
    async (
      updates: Partial<
        Pick<
          UserProfile,
          'displayName' | 'handle' | 'bio' | 'location' | 'preferredLanguage' | 'isCreator' | 'interests'
        >
      >,
    ) => {
      if (!user || !profile) return;
      const safeUpdates = {
        ...(updates.displayName !== undefined ? { displayName: updates.displayName.trim().slice(0, 80) } : {}),
        ...(updates.handle !== undefined ? { handle: sanitizeHandle(updates.handle) } : {}),
        ...(updates.bio !== undefined ? { bio: updates.bio.trim().slice(0, 300) } : {}),
        ...(updates.location !== undefined ? { location: updates.location.trim().slice(0, 80) } : {}),
        ...(updates.preferredLanguage !== undefined ? { preferredLanguage: updates.preferredLanguage.slice(0, 20) } : {}),
        ...(updates.isCreator !== undefined ? { isCreator: updates.isCreator } : {}),
        ...(updates.interests !== undefined ? { interests: updates.interests.slice(0, 10) } : {}),
        updatedAt: serverTimestamp(),
      };
      try {
        await updateDoc(doc(db, 'users', user.uid), safeUpdates);
        setProfile((prev) => (prev ? { ...prev, ...updates } : prev));
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }
    },
    [user, profile],
  );

  const updatePrivateSettings = useCallback(
    async (updates: Partial<Omit<UserPrivateSettings, 'uid' | 'updatedAt'>>) => {
      if (!user || !privateSettings) return;
      try {
        await updateDoc(doc(db, 'users', user.uid, 'private', 'settings'), {
          ...updates,
          updatedAt: serverTimestamp(),
        });
        setPrivateSettings((prev) => (prev ? { ...prev, ...updates } : prev));
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/private/settings`);
      }
    },
    [user, privateSettings],
  );

  const toggleSavePost = useCallback(
    async (postId: string, isShowcase = false) => {
      if (isShowcase) {
        setSavedPostIds((prev) => {
          const next = new Set(prev);
          if (next.has(postId)) next.delete(postId);
          else next.add(postId);
          return next;
        });
        return;
      }
      if (!user) return;
      const alreadySaved = savedPostIds.has(postId);
      const savedRef = doc(db, 'users', user.uid, 'saved', postId);
      const postRef = doc(db, 'posts', postId);
      try {
        const batch = writeBatch(db);
        if (alreadySaved) {
          batch.delete(savedRef);
          batch.update(postRef, { savesCount: increment(-1), updatedAt: serverTimestamp() });
        } else {
          batch.set(savedRef, {
            userId: user.uid,
            postId,
            createdAt: serverTimestamp(),
          });
          batch.update(postRef, { savesCount: increment(1), updatedAt: serverTimestamp() });
        }
        await batch.commit();
        setSavedPostIds((prev) => {
          const next = new Set(prev);
          if (alreadySaved) next.delete(postId);
          else next.add(postId);
          return next;
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/saved/${postId}`);
      }
    },
    [user, savedPostIds],
  );

  const toggleFollowUser = useCallback(
    async (targetUid: string, isShowcase = false) => {
      if (!user) return;
      if (targetUid === user.uid) return;
      const alreadyFollowing = followingIds.has(targetUid);
      if (isShowcase) {
        // Persist follow record locally under user's follows subcollection without mutating non-existent showcase creator doc
        try {
          const ref = doc(db, 'users', user.uid, 'follows', targetUid);
          if (alreadyFollowing) {
            await deleteDoc(ref);
          } else {
            await setDoc(ref, {
              followerId: user.uid,
              followingId: targetUid,
              createdAt: serverTimestamp(),
            });
          }
          setFollowingIds((prev) => {
            const next = new Set(prev);
            if (alreadyFollowing) next.delete(targetUid);
            else next.add(targetUid);
            return next;
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/follows/${targetUid}`);
        }
        return;
      }

      const followRef = doc(db, 'users', user.uid, 'follows', targetUid);
      const targetProfileRef = doc(db, 'users', targetUid);
      const myProfileRef = doc(db, 'users', user.uid);
      try {
        const batch = writeBatch(db);
        if (alreadyFollowing) {
          batch.delete(followRef);
          batch.update(targetProfileRef, { followersCount: increment(-1), updatedAt: serverTimestamp() });
          batch.update(myProfileRef, { followingCount: increment(-1), updatedAt: serverTimestamp() });
        } else {
          batch.set(followRef, {
            followerId: user.uid,
            followingId: targetUid,
            createdAt: serverTimestamp(),
          });
          batch.update(targetProfileRef, { followersCount: increment(1), updatedAt: serverTimestamp() });
          batch.update(myProfileRef, { followingCount: increment(1), updatedAt: serverTimestamp() });
        }
        await batch.commit();
        setFollowingIds((prev) => {
          const next = new Set(prev);
          if (alreadyFollowing) next.delete(targetUid);
          else next.add(targetUid);
          return next;
        });
        setProfile((prev) =>
          prev
            ? { ...prev, followingCount: Math.max(0, prev.followingCount + (alreadyFollowing ? -1 : 1)) }
            : prev,
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/follows/${targetUid}`);
      }
    },
    [user, followingIds],
  );

  const toggleBlockUser = useCallback(
    async (targetUid: string) => {
      if (!user || targetUid === user.uid) return;
      const isBlocked = blockedIds.has(targetUid);
      const ref = doc(db, 'users', user.uid, 'blocks', targetUid);
      try {
        if (isBlocked) {
          await deleteDoc(ref);
        } else {
          await setDoc(ref, {
            userId: user.uid,
            blockedUserId: targetUid,
            createdAt: serverTimestamp(),
          });
        }
        setBlockedIds((prev) => {
          const next = new Set(prev);
          if (isBlocked) next.delete(targetUid);
          else next.add(targetUid);
          return next;
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/blocks/${targetUid}`);
      }
    },
    [user, blockedIds],
  );

  const markNotificationRead = useCallback(
    async (notificationId: string) => {
      if (!user) return;
      try {
        await updateDoc(doc(db, 'users', user.uid, 'notifications', notificationId), { read: true });
        setNotifications((prev) =>
          prev.map((n) => (n.id === notificationId ? { ...n, read: true } : n)),
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/notifications/${notificationId}`);
      }
    },
    [user],
  );

  const unreadNotifications = notifications.filter((n) => !n.read).length;

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        isAdmin,
        profile,
        privateSettings,
        savedPostIds,
        followingIds,
        blockedIds,
        notifications,
        unreadNotifications,
        authError,
        signInWithGoogle,
        signOut,
        refreshProfile,
        updateProfileData,
        updatePrivateSettings,
        toggleSavePost,
        toggleFollowUser,
        toggleBlockUser,
        markNotificationRead,
        clearAuthError: () => setAuthError(''),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
