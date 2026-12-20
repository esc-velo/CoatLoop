import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getDraft,
  requestUploadUrl,
  saveDraft,
  sealCard,
  uploadFileToPresignedUrl,
  USE_MOCK,
} from './composerApi';
import { LETTER_MAX_LENGTH, TITLE_MAX_LENGTH, WRITING_PROMPTS } from './prompts';
import { PhotoUploader, type UploadStatus } from './PhotoUploader';
import { CardPreview } from './CardPreview';
import { SealModal } from './SealModal';
import { ApiError, type CardRecord } from './types';

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

interface ComposerPageProps {
  roomId: string;
}

export function ComposerPage({ roomId }: ComposerPageProps) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);

  const [card, setCard] = useState<CardRecord | null>(null);
  const [recipientName, setRecipientName] = useState('');
  const [recipientWishlist, setRecipientWishlist] = useState<string | null>(null);
  const [wishlistOpen, setWishlistOpen] = useState(false);

  // Separate text state so photo upload failures can never wipe out letter content
  const [title, setTitle] = useState('');
  const [letter, setLetter] = useState('');
  const [promptUsed, setPromptUsed] = useState<string | null>(null);
  const [pendingPhotoKey, setPendingPhotoKey] = useState<string | null>(null);
  const [photoMime, setPhotoMime] = useState<string | null>(null);

  // Photo upload UI state
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState<UploadStatus>('idle');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [photoFileName, setPhotoFileName] = useState<string | null>(null);
  const [photoFileSize, setPhotoFileSize] = useState<number | null>(null);
  const localObjectUrlRef = useRef<string | null>(null);

  // Editor presentation & autosave
  const [view, setView] = useState<'edit' | 'preview'>('edit');
  const [handwritten, setHandwritten] = useState(true);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const hydratedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);

  // Seal modal state
  const [sealModalOpen, setSealModalOpen] = useState(false);
  const [sealing, setSealing] = useState(false);
  const [sealError, setSealError] = useState<string | null>(null);

  const revokeLocalPreview = useCallback(() => {
    if (localObjectUrlRef.current) {
      URL.revokeObjectURL(localObjectUrlRef.current);
      localObjectUrlRef.current = null;
    }
  }, []);

  useEffect(() => () => revokeLocalPreview(), [revokeLocalPreview]);

  const loadDraft = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    hydratedRef.current = false;
    try {
      const data = await getDraft(roomId);
      setCard(data.card);
      setRecipientName(data.recipientName);
      const rawWishlist = data.recipientWishlist as string | string[] | null | undefined;
      setRecipientWishlist(
        Array.isArray(rawWishlist)
          ? rawWishlist.filter(Boolean).join(', ') || null
          : rawWishlist ?? null
      );
      setTitle(data.card.title);
      setLetter(data.card.letter);
      setPromptUsed(data.card.promptUsed);
      setPendingPhotoKey(data.card.pendingPhotoKey);
      setPhotoMime(data.card.photoMime);

      revokeLocalPreview();
      setPhotoPreviewUrl(data.photoPreviewUrl ?? null);
      if (data.card.pendingPhotoKey || data.card.photoKey) {
        setUploadStatus('uploaded');
        setUploadProgress(100);
        setPhotoFileName('Saved photo');
      } else {
        setUploadStatus('idle');
        setUploadProgress(0);
        setPhotoFileName(null);
      }
      setUploadError(null);
      setSaveStatus(data.card.version > 0 ? 'saved' : 'idle');

      // Allow autosave only after initial hydration completes
      window.setTimeout(() => {
        hydratedRef.current = true;
      }, 0);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load your draft.');
    } finally {
      setLoading(false);
    }
  }, [roomId, revokeLocalPreview]);

  useEffect(() => {
    void loadDraft();
  }, [loadDraft]);

  const isSealed = card?.status === 'SEALED';

  const performSave = useCallback(
    async (payload: {
      assignmentId: string;
      title: string;
      letter: string;
      promptUsed: string | null;
      pendingPhotoKey: string | null;
      photoMime: string | null;
    }) => {
      setSaveStatus('saving');
      try {
        const updated = await saveDraft(roomId, payload);
        setCard(updated);
        setSaveStatus('saved');
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          setConflictBanner(err.message);
          void loadDraft();
          return;
        }
        setSaveStatus('error');
      }
    },
    [roomId, loadDraft]
  );

  // Debounced auto-save (~1 second after typing stops)
  useEffect(() => {
    if (!hydratedRef.current || !card || isSealed) return;

    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }

    saveTimerRef.current = window.setTimeout(() => {
      void performSave({
        assignmentId: card.assignmentId,
        title,
        letter,
        promptUsed,
        pendingPhotoKey,
        photoMime,
      });
    }, 1000);

    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [title, letter, promptUsed, pendingPhotoKey, photoMime, card, isSealed, performSave]);

  const runPhotoUpload = useCallback(
    async (file: File) => {
      if (!card || isSealed) return;

      setUploadStatus('uploading');
      setUploadProgress(5);
      setUploadError(null);

      try {
        const { uploadUrl, objectKey } = await requestUploadUrl(roomId, {
          assignmentId: card.assignmentId,
          mediaKind: 'photo',
          contentType: file.type,
          sizeBytes: file.size,
          fileName: file.name,
        });

        await uploadFileToPresignedUrl(roomId, uploadUrl, objectKey, file, (pct) => {
          setUploadProgress(pct);
        });

        setPendingPhotoKey(objectKey);
        setPhotoMime(file.type);
        setUploadStatus('uploaded');
        setUploadProgress(100);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          setConflictBanner(err.message);
          void loadDraft();
          return;
        }
        // Letter text and title stay completely untouched
        setUploadStatus('error');
        setUploadError(
          err instanceof Error ? err.message : 'Upload failed. Please retry or remove the photo.'
        );
      }
    },
    [card, isSealed, roomId, loadDraft]
  );

  function handleFileSelected(file: File) {
    revokeLocalPreview();
    const localUrl = URL.createObjectURL(file);
    localObjectUrlRef.current = localUrl;

    setSelectedFile(file);
    setPhotoFileName(file.name);
    setPhotoFileSize(file.size);
    setPhotoPreviewUrl(localUrl);
    setUploadError(null);

    void runPhotoUpload(file);
  }

  function handleRetryUpload() {
    if (selectedFile) {
      void runPhotoUpload(selectedFile);
    }
  }

  function handleRemovePhoto() {
    revokeLocalPreview();
    setSelectedFile(null);
    setPhotoPreviewUrl(null);
    setPhotoFileName(null);
    setPhotoFileSize(null);
    setPendingPhotoKey(null);
    setPhotoMime(null);
    setUploadStatus('idle');
    setUploadProgress(0);
    setUploadError(null);
  }

  function handleSelectPrompt(prompt: string) {
    setPromptUsed(prompt);
  }

  function handleOpenSealModal() {
    setSealError(null);
    setSealModalOpen(true);
  }

  async function handleConfirmSeal() {
    if (!card) return;
    setSealing(true);
    setSealError(null);

    // Flush any pending debounced text save before sealing
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    try {
      await saveDraft(roomId, {
        assignmentId: card.assignmentId,
        title,
        letter,
        promptUsed,
        pendingPhotoKey,
        photoMime,
      });

      const res = await sealCard(roomId, { assignmentId: card.assignmentId });
      setCard(res.card);
      setSealModalOpen(false);
      setSaveStatus('saved');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setSealModalOpen(false);
        setConflictBanner(err.message);
        void loadDraft();
        return;
      }
      setSealError(err instanceof Error ? err.message : 'Could not seal your card. Please try again.');
    } finally {
      setSealing(false);
    }
  }

  const hasContent = title.trim().length > 0 && letter.trim().length > 0;
  const photoBlocksSeal =
    uploadStatus === 'uploading' || (uploadStatus === 'error' && Boolean(photoPreviewUrl));
  const canSeal = hasContent && !photoBlocksSeal && !isSealed;

  if (loading) {
    return (
      <div className="mx-auto max-w-2xl rounded-3xl border border-line bg-paper p-10 text-center text-sm text-muted shadow-sm">
        Loading your keepsake editor…
      </div>
    );
  }

  if (loadError || !card) {
    return (
      <div className="mx-auto max-w-md rounded-3xl border border-berry/25 bg-paper p-8 text-center shadow-sm">
        <p className="font-serif text-lg font-semibold text-ink">Couldn&apos;t open your gift editor</p>
        <p className="mt-2 text-sm text-muted">{loadError ?? 'Something went wrong.'}</p>
        <button
          type="button"
          onClick={() => void loadDraft()}
          className="mt-5 rounded-xl bg-pine px-4 py-2 text-sm font-medium text-white hover:bg-pine-dark"
        >
          Try again
        </button>
      </div>
    );
  }

  return (
    <section className="mx-auto max-w-3xl space-y-6">
      {/* Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-pine">
            The Memory Exchange · Keepsake Card
          </p>
          <h1 className="mt-1 font-serif text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            Making a keepsake for <span className="text-berry">{recipientName}</span>
          </h1>
        </div>

        {/* Auto-save status indicator */}
        {!isSealed && (
          <div className="flex items-center gap-2 text-xs font-medium" aria-live="polite">
            {saveStatus === 'saving' && (
              <span className="text-muted">Saving…</span>
            )}
            {saveStatus === 'saved' && (
              <span className="flex items-center gap-1.5 text-pine">
                <span className="h-1.5 w-1.5 rounded-full bg-pine" />
                Draft saved.
              </span>
            )}
            {saveStatus === 'error' && (
              <button
                type="button"
                onClick={() =>
                  void performSave({
                    assignmentId: card.assignmentId,
                    title,
                    letter,
                    promptUsed,
                    pendingPhotoKey,
                    photoMime,
                  })
                }
                className="text-berry underline underline-offset-2"
              >
                Failed to save – retry
              </button>
            )}
          </div>
        )}
      </header>

      {/* Conflict / reassignment notice */}
      {conflictBanner && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-2xl border border-gold/50 bg-[#fbf3df] px-4 py-3 text-sm text-ink"
        >
          <span>{conflictBanner}</span>
          <button
            type="button"
            onClick={() => setConflictBanner(null)}
            className="text-xs font-medium text-muted hover:text-ink"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Mock mode helper pill */}
      {USE_MOCK && (
        <p className="rounded-xl border border-line bg-paper/70 px-3.5 py-2 text-xs text-muted">
          Local preview mode — drafts auto-save to this browser so refreshing restores them. Tip:
          name a file <code className="rounded bg-cream px-1 py-0.5 text-ink">fail.jpg</code> to
          test upload error + retry without losing your letter.
        </p>
      )}

      {/* Sealed state: read-only */}
      {isSealed ? (
        <CardPreview
          title={title}
          letter={letter}
          photoUrl={photoPreviewUrl}
          handwritten={handwritten}
          sealed
          sealedAt={card.sealedAt}
          photoAttachedWithoutPreview={Boolean(card.photoKey && !photoPreviewUrl)}
        />
      ) : (
        <>
          {/* Collapsible wishlist hint */}
          {recipientWishlist && (
            <div className="rounded-2xl border border-line bg-paper/90 shadow-xs">
              <button
                type="button"
                onClick={() => setWishlistOpen((prev) => !prev)}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-ink"
                aria-expanded={wishlistOpen}
              >
                <span>Need a hint? View {recipientName}&apos;s wishlist</span>
                <span className="text-xs text-muted">{wishlistOpen ? 'Hide' : 'Show'}</span>
              </button>
              {wishlistOpen && (
                <p className="border-t border-line/70 px-4 py-3 text-sm leading-relaxed text-muted">
                  {recipientWishlist}
                </p>
              )}
            </div>
          )}

          {/* Mode tabs & font toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-line bg-paper p-1 shadow-xs">
              <button
                type="button"
                onClick={() => setView('edit')}
                className={[
                  'rounded-lg px-4 py-1.5 text-sm font-medium transition',
                  view === 'edit' ? 'bg-pine text-white shadow-xs' : 'text-muted hover:text-ink',
                ].join(' ')}
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => setView('preview')}
                className={[
                  'rounded-lg px-4 py-1.5 text-sm font-medium transition',
                  view === 'preview' ? 'bg-pine text-white shadow-xs' : 'text-muted hover:text-ink',
                ].join(' ')}
              >
                Preview
              </button>
            </div>

            <button
              type="button"
              onClick={() => setHandwritten((prev) => !prev)}
              className="rounded-xl border border-line bg-paper px-3.5 py-1.5 text-xs font-medium text-muted transition hover:text-ink"
            >
              Style: <span className="text-ink">{handwritten ? 'Handwritten' : 'Classic'}</span>
            </button>
          </div>

          {view === 'preview' ? (
            <div className="space-y-5">
              <CardPreview
                title={title}
                letter={letter}
                photoUrl={photoPreviewUrl}
                handwritten={handwritten}
                photoAttachedWithoutPreview={Boolean(pendingPhotoKey && !photoPreviewUrl)}
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setView('edit')}
                  className="rounded-xl border border-line bg-paper px-5 py-2.5 text-sm font-medium text-ink transition hover:bg-cream"
                >
                  Back to edit
                </button>
                <button
                  type="button"
                  onClick={handleOpenSealModal}
                  disabled={!canSeal}
                  className="rounded-xl bg-berry px-6 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#772329] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Seal gift
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-6 rounded-3xl border border-line bg-paper p-5 shadow-[0_14px_40px_-24px_rgba(43,33,24,0.22)] sm:p-8">
              {/* Writing prompt chips */}
              <div className="space-y-2.5">
                <p className="text-sm font-medium text-ink">Need a starting spark?</p>
                <div className="flex flex-wrap gap-2">
                  {WRITING_PROMPTS.map((prompt) => {
                    const active = promptUsed === prompt;
                    return (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => handleSelectPrompt(prompt)}
                        className={[
                          'rounded-full border px-3.5 py-1.5 text-left text-xs leading-snug transition',
                          active
                            ? 'border-pine bg-pine text-white shadow-xs'
                            : 'border-line bg-cream/70 text-ink/85 hover:border-pine/40 hover:bg-cream',
                        ].join(' ')}
                      >
                        {prompt}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Title input */}
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between">
                  <label htmlFor="gift-title" className="text-sm font-medium text-ink">
                    Title
                  </label>
                  <span className="text-xs tabular-nums text-muted">
                    {title.length}/{TITLE_MAX_LENGTH}
                  </span>
                </div>
                <input
                  id="gift-title"
                  type="text"
                  maxLength={TITLE_MAX_LENGTH}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="The evening we missed the last bus"
                  className="w-full rounded-xl border border-line bg-cream/40 px-4 py-2.5 font-serif text-lg text-ink placeholder:text-muted/50 focus:border-pine focus:bg-paper focus:outline-none focus:ring-2 focus:ring-pine/15"
                />
              </div>

              {/* Letter textarea */}
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between">
                  <label htmlFor="gift-letter" className="text-sm font-medium text-ink">
                    Your letter
                  </label>
                  <span className="text-xs tabular-nums text-muted">
                    {letter.length}/{LETTER_MAX_LENGTH}
                  </span>
                </div>
                {promptUsed && (
                  <p className="text-xs italic text-pine">Prompt: “{promptUsed}”</p>
                )}
                <textarea
                  id="gift-letter"
                  maxLength={LETTER_MAX_LENGTH}
                  rows={8}
                  value={letter}
                  onChange={(e) => setLetter(e.target.value)}
                  placeholder="Write something only you remember about them…"
                  className={[
                    'w-full resize-y rounded-2xl border border-line bg-cream/40 px-4 py-3 text-ink placeholder:text-muted/50 focus:border-pine focus:bg-paper focus:outline-none focus:ring-2 focus:ring-pine/15',
                    handwritten
                      ? 'font-hand text-2xl leading-relaxed'
                      : 'text-[15px] leading-7',
                  ].join(' ')}
                />
              </div>

              {/* Photo uploader */}
              <PhotoUploader
                previewUrl={photoPreviewUrl}
                status={uploadStatus}
                progress={uploadProgress}
                errorMessage={uploadError}
                fileName={photoFileName}
                fileSize={photoFileSize}
                onFileSelected={handleFileSelected}
                onRetry={handleRetryUpload}
                onRemove={handleRemovePhoto}
                onValidationError={(msg) => {
                  setUploadError(msg);
                  if (photoPreviewUrl) {
                    setUploadStatus('error');
                  }
                }}
              />

              {/* Actions footer */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
                <p className="text-xs text-muted">
                  {photoBlocksSeal
                    ? uploadStatus === 'uploading'
                      ? 'Finish uploading your photo before sealing.'
                      : 'Retry or remove the failed photo before sealing.'
                    : !hasContent
                      ? 'Add a title and a letter to unlock sealing.'
                      : 'Late sealing is allowed even after reveal time.'}
                </p>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setView('preview')}
                    className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-cream"
                  >
                    Preview card
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenSealModal}
                    disabled={!canSeal}
                    className="rounded-xl bg-berry px-5 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#772329] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Seal gift
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <SealModal
        open={sealModalOpen}
        sealing={sealing}
        error={sealError}
        onCancel={() => setSealModalOpen(false)}
        onConfirm={() => void handleConfirmSeal()}
      />
    </section>
  );
}
