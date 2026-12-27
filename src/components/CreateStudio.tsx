import { useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  increment,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Check,
  Image as ImageIcon,
  Lightbulb,
  Sparkles,
  Trash2,
  Upload,
  Video,
  FileText,
  Info,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  generateCaptionAndDescription,
  runCreatorCoach,
  type CreatorCoachResult,
} from '../lib/aiClient';
import { STUDIO_MEDIA } from '../data/showcaseCatalog';
import { useAuth } from './AuthContext';
import { MediaFrame } from './MediaFallback';
import {
  CATEGORIES,
  formatCount,
  isValidSafeUrl,
  LANGUAGES,
  parseHashtags,
  type PostItem,
  type PostType,
  type PostVisibility,
} from '../types/models';

interface CreateStudioProps {
  myPosts: PostItem[];
  onPostMutated: () => Promise<void>;
}

const POSTER_PRESETS = [
  { label: 'Robotics lab', url: STUDIO_MEDIA.robotics },
  { label: 'Culinary kitchen', url: STUDIO_MEDIA.culinary },
  { label: 'Acoustic studio', url: STUDIO_MEDIA.acoustic },
  { label: 'Timber pavilion', url: STUDIO_MEDIA.architecture },
  { label: 'Design studio', url: STUDIO_MEDIA.liveDesign },
  { label: 'Ceramic craft', url: STUDIO_MEDIA.craft },
];

export function CreateStudio({ myPosts, onPostMutated }: CreateStudioProps) {
  const { user, profile, signInWithGoogle } = useAuth();
  const [contentType, setContentType] = useState<PostType>('short');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [hashtagsRaw, setHashtagsRaw] = useState('');
  const [category, setCategory] = useState<string>('Technology');
  const [language, setLanguage] = useState<string>(profile?.preferredLanguage || 'English');
  const [visibility, setVisibility] = useState<PostVisibility>('public');
  const [mediaUrl, setMediaUrl] = useState('');
  const [posterUrl, setPosterUrl] = useState<string>(STUDIO_MEDIA.robotics);
  const [localPreviewUrl, setLocalPreviewUrl] = useState('');
  const [localFileName, setLocalFileName] = useState('');
  const [notesForAi, setNotesForAi] = useState('');
  const [captionsText, setCaptionsText] = useState('');

  const [aiLoading, setAiLoading] = useState(false);
  const [aiNote, setAiNote] = useState('');
  const [aiError, setAiError] = useState('');

  const [coachTopic, setCoachTopic] = useState('');
  const [coachGoal, setCoachGoal] = useState<'educate' | 'entertain' | 'storytell' | 'community'>('educate');
  const [coachResult, setCoachResult] = useState<CreatorCoachResult | null>(null);
  const [coachLoading, setCoachLoading] = useState(false);

  const [publishing, setPublishing] = useState(false);
  const [publishMessage, setPublishMessage] = useState('');
  const [editingPostId, setEditingPostId] = useState<string | null>(null);

  function handleLocalFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    const objUrl = URL.createObjectURL(file);
    setLocalPreviewUrl(objUrl);
    setLocalFileName(file.name);
    if (file.type.startsWith('video/')) {
      setContentType('short');
    } else if (file.type.startsWith('image/')) {
      setContentType('image');
    }
  }

  async function handleGenerateMetadata() {
    if (title.trim().length < 2) {
      setAiError('Enter a post title first so AI can draft matching metadata.');
      return;
    }
    setAiLoading(true);
    setAiError('');
    setAiNote('');
    try {
      const res = await generateCaptionAndDescription({
        title: title.trim(),
        notes: notesForAi.trim(),
        category,
        language,
        contentType,
      });
      setDescription(res.description);
      setHashtagsRaw(res.hashtags.join(' '));
      setCaptionsText(res.captions.join('\n'));
      setAiNote(res.aiNote);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate metadata.');
    } finally {
      setAiLoading(false);
    }
  }

  async function handleCoach(e: React.FormEvent) {
    e.preventDefault();
    if (coachTopic.trim().length < 3) return;
    setCoachLoading(true);
    setAiError('');
    try {
      const res = await runCreatorCoach({
        topic: coachTopic.trim(),
        goal: coachGoal,
        format: contentType === 'long' ? 'long' : 'short',
        language,
      });
      setCoachResult(res);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to run creator coach.');
    } finally {
      setCoachLoading(false);
    }
  }

  async function handlePublish(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      await signInWithGoogle();
      return;
    }
    if (!title.trim()) {
      setPublishMessage('Please add a title before publishing.');
      return;
    }
    if (mediaUrl.trim() && !isValidSafeUrl(mediaUrl)) {
      setPublishMessage('Media URL must start with https://');
      return;
    }
    if (posterUrl.trim() && !isValidSafeUrl(posterUrl)) {
      setPublishMessage('Poster URL must start with https://');
      return;
    }

    setPublishing(true);
    setPublishMessage('');
    const hashtags = parseHashtags(hashtagsRaw);
    const aiCaptions = captionsText
      .split('\n')
      .map((l) => l.trim().slice(0, 160))
      .filter(Boolean)
      .slice(0, 12);

    try {
      if (editingPostId) {
        await updateDoc(doc(db, 'posts', editingPostId), {
          title: title.trim().slice(0, 140),
          description: description.trim().slice(0, 2000),
          hashtags,
          category,
          language,
          visibility,
          aiCaptions,
          updatedAt: serverTimestamp(),
        });
        setPublishMessage('Changes saved.');
        setEditingPostId(null);
      } else {
        const postRef = doc(collection(db, 'posts'));
        const userRef = doc(db, 'users', user.uid);
        const batch = writeBatch(db);
        batch.set(postRef, {
          authorId: user.uid,
          authorName: profile?.displayName || user.displayName || 'Creator',
          authorHandle: profile?.handle || 'creator',
          authorAvatar: profile?.avatarUrl || '',
          type: contentType,
          title: title.trim().slice(0, 140),
          description: description.trim().slice(0, 2000),
          hashtags,
          category,
          language,
          visibility,
          mediaUrl: mediaUrl.trim().slice(0, 600),
          posterUrl: posterUrl.trim().slice(0, 600),
          durationSec: contentType === 'long' ? 420 : contentType === 'short' ? 60 : 0,
          viewsCount: 0,
          likesCount: 0,
          commentsCount: 0,
          savesCount: 0,
          aiCaptions,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.update(userRef, { postsCount: increment(1), updatedAt: serverTimestamp() });
        await batch.commit();
        setPublishMessage('Published to your feed and Firestore.');
      }

      setTitle('');
      setDescription('');
      setHashtagsRaw('');
      setCaptionsText('');
      setNotesForAi('');
      setMediaUrl('');
      await onPostMutated();
    } catch (err) {
      setPublishMessage('Could not publish post. Please verify you are signed in with a verified email.');
      try {
        handleFirestoreError(err, OperationType.WRITE, 'posts');
      } catch {
        // Logged
      }
    } finally {
      setPublishing(false);
    }
  }

  function startEdit(post: PostItem) {
    setEditingPostId(post.id);
    setContentType(post.type);
    setTitle(post.title);
    setDescription(post.description);
    setHashtagsRaw(post.hashtags.join(' '));
    setCategory(post.category);
    setLanguage(post.language);
    setVisibility(post.visibility);
    setPosterUrl(post.posterUrl || STUDIO_MEDIA.robotics);
    setCaptionsText(post.aiCaptions.join('\n'));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleDelete(postId: string) {
    if (!user) return;
    try {
      await deleteDoc(doc(db, 'posts', postId));
      await onPostMutated();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `posts/${postId}`);
    }
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-8 pb-24 md:pb-12">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
          {editingPostId ? 'Edit published post' : 'Create studio'}
        </h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Publish short clips, long-form videos, images, or text stories with AI-assisted captions and multilingual discovery.
        </p>
      </div>

      <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start">
        {/* Main Editor Form */}
        <form
          onSubmit={handlePublish}
          className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 sm:p-6 space-y-5"
        >
          {/* Format Selector */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(
              [
                ['short', 'Short video', Video],
                ['long', 'Long-form', Video],
                ['image', 'Image', ImageIcon],
                ['text', 'Text post', FileText],
              ] as const
            ).map(([val, label, Icon]) => (
              <button
                key={val}
                type="button"
                onClick={() => setContentType(val)}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                  contentType === val
                    ? 'border-rose-600 bg-rose-600/10 text-rose-600 dark:text-rose-400'
                    : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {label}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="post-title" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              Title
            </label>
            <input
              id="post-title"
              type="text"
              required
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Give your post a clear, descriptive headline"
              className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600"
            />
          </div>

          {/* Local file preview + optional HTTPS media URL */}
          {!editingPostId && contentType !== 'text' && (
            <div className="space-y-3 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-medium cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Select local file to preview
                  <input
                    type="file"
                    accept="video/*,image/*"
                    onChange={handleLocalFile}
                    className="hidden"
                  />
                </label>
                {localFileName && (
                  <span className="text-xs text-zinc-500 truncate max-w-[200px]">{localFileName}</span>
                )}
              </div>

              <div className="flex items-start gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <Info className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Local files preview instantly in your browser. For global video/image playback, paste a hosted{' '}
                  <code>https://</code> media URL below or connect cloud object storage (Firebase Storage / CDN).
                </span>
              </div>

              <input
                type="url"
                value={mediaUrl}
                onChange={(e) => setMediaUrl(e.target.value)}
                placeholder="Optional hosted HTTPS video or image URL"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-rose-600"
              />

              <div className="space-y-2">
                <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  Choose a cover frame preset
                </p>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {POSTER_PRESETS.map((preset) => (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() => setPosterUrl(preset.url)}
                      className={`relative aspect-[4/3] rounded-lg overflow-hidden border-2 cursor-pointer ${
                        posterUrl === preset.url ? 'border-rose-600' : 'border-transparent opacity-75 hover:opacity-100'
                      }`}
                    >
                      <MediaFrame src={preset.url} alt={preset.label} />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* AI Assist Section */}
          <div className="rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-rose-600" />
                AI publishing assistant
              </span>
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => void handleGenerateMetadata()}
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {aiLoading ? 'Generating...' : 'Draft description & captions'}
              </button>
            </div>
            <input
              type="text"
              value={notesForAi}
              onChange={(e) => setNotesForAi(e.target.value)}
              maxLength={400}
              placeholder="Optional talking points or key takeaways (AI will not invent facts)."
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-rose-600"
            />
            {aiNote && <p className="text-[11px] text-zinc-500">{aiNote}</p>}
            {aiError && <p className="text-xs text-rose-600">{aiError}</p>}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="post-desc" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              Description
            </label>
            <textarea
              id="post-desc"
              rows={3}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explain what viewers will learn, experience, or take away."
              className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-rose-600 resize-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="post-captions" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              Timed captions (one line per cue, max 12)
            </label>
            <textarea
              id="post-captions"
              rows={3}
              value={captionsText}
              onChange={(e) => setCaptionsText(e.target.value)}
              placeholder="[00:00] Opening caption line"
              className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3.5 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-rose-600 resize-none"
            />
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label htmlFor="post-category" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                Category
              </label>
              <select
                id="post-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
              >
                {CATEGORIES.filter((c) => c !== 'All').map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="post-language" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                Language
              </label>
              <select
                id="post-language"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
              >
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="post-visibility" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                Visibility
              </label>
              <select
                id="post-visibility"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as PostVisibility)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
              >
                <option value="public">Public</option>
                <option value="followers">Followers only</option>
                <option value="private">Private draft</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="post-tags" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              Hashtags (space or comma separated)
            </label>
            <input
              id="post-tags"
              type="text"
              value={hashtagsRaw}
              onChange={(e) => setHashtagsRaw(e.target.value)}
              placeholder="engineering tutorial global"
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-sm"
            />
          </div>

          {publishMessage && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
              <Check className="w-4 h-4" />
              {publishMessage}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            {editingPostId && (
              <button
                type="button"
                onClick={() => {
                  setEditingPostId(null);
                  setTitle('');
                  setDescription('');
                  setHashtagsRaw('');
                  setCaptionsText('');
                }}
                className="px-4 py-2 rounded-lg text-sm text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Cancel edit
              </button>
            )}
            <button
              type="submit"
              disabled={publishing}
              className="px-5 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-medium hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
            >
              {user
                ? publishing
                  ? 'Saving...'
                  : editingPostId
                    ? 'Save changes'
                    : 'Publish post'
                : 'Sign in to publish'}
            </button>
          </div>
        </form>

        {/* Preview + AI Creator Coach */}
        <div className="space-y-5">
          {/* Live Preview */}
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-zinc-100 dark:border-zinc-800 text-xs font-medium text-zinc-500">
              Preview · {visibility}
            </div>
            <div className={`relative w-full bg-zinc-950 ${contentType === 'long' ? 'aspect-video' : 'aspect-[4/5]'}`}>
              {localPreviewUrl && (contentType === 'short' || contentType === 'long') ? (
                <video src={localPreviewUrl} controls className="w-full h-full object-cover" />
              ) : (
                <MediaFrame
                  src={localPreviewUrl || posterUrl}
                  alt={title || 'Post preview'}
                  fallbackLabel={title || 'Your preview appears here'}
                />
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
              <div className="absolute bottom-3 left-3 right-3 text-white space-y-1">
                <p className="text-[11px] text-white/80">
                  {category} · {language}
                </p>
                <p className="text-sm font-semibold line-clamp-2">
                  {title || 'Untitled post'}
                </p>
                <p className="text-xs text-white/75 line-clamp-2">
                  {description || 'Your description will appear here.'}
                </p>
              </div>
            </div>
          </div>

          {/* Creator Coach */}
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Lightbulb className="w-4 h-4 text-rose-600" />
              Creator script coach
            </h2>
            <form onSubmit={handleCoach} className="space-y-2.5">
              <input
                type="text"
                value={coachTopic}
                onChange={(e) => setCoachTopic(e.target.value)}
                placeholder="Topic idea (e.g., Solar charging basics)"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-3 py-2 text-xs"
              />
              <div className="flex gap-2">
                <select
                  value={coachGoal}
                  onChange={(e) =>
                    setCoachGoal(e.target.value as 'educate' | 'entertain' | 'storytell' | 'community')
                  }
                  className="flex-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-2 text-xs"
                >
                  <option value="educate">Educate</option>
                  <option value="storytell">Storytell</option>
                  <option value="entertain">Entertain</option>
                  <option value="community">Community Q&A</option>
                </select>
                <button
                  type="submit"
                  disabled={coachLoading || coachTopic.trim().length < 3}
                  className="px-3 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-medium disabled:opacity-50 cursor-pointer"
                >
                  {coachLoading ? 'Planning...' : 'Outline'}
                </button>
              </div>
            </form>

            {coachResult && (
              <div className="space-y-2 pt-2 border-t border-zinc-100 dark:border-zinc-800 text-xs">
                <p className="font-medium text-zinc-900 dark:text-zinc-100">Hook: {coachResult.hook}</p>
                <ol className="list-decimal list-inside space-y-1 text-zinc-600 dark:text-zinc-300">
                  {coachResult.outline.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ol>
                <p className="text-zinc-600 dark:text-zinc-400">Closing: {coachResult.callToAction}</p>
                <p className="text-zinc-500">Global tip: {coachResult.multilingualTip}</p>
                <p className="text-[11px] text-zinc-400">{coachResult.aiNote}</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Manage Published Content */}
      {user && (
        <section className="space-y-4">
          <h2 className="text-lg font-semibold">Manage your published content</h2>
          {myPosts.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              You have not published any posts yet.
            </p>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden">
              {myPosts.map((post) => (
                <div key={post.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-16 h-12 rounded-lg overflow-hidden shrink-0 bg-zinc-200 dark:bg-zinc-800">
                      <MediaFrame src={post.posterUrl} alt={post.title} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{post.title}</p>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        {post.visibility} · {post.type} · {formatCount(post.likesCount)} likes ·{' '}
                        {formatCount(post.commentsCount)} comments
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => startEdit(post)}
                      className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(post.id)}
                      aria-label={`Delete ${post.title}`}
                      className="p-2 rounded-lg text-zinc-500 hover:text-rose-600 hover:bg-rose-600/10 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
