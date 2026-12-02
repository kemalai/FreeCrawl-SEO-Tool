import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { Ban } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  URL_MARK_COLORS,
  URL_NOTE_MAX_LENGTH,
  normalizeUrlNote,
  type CrawlUrlRow,
  type UrlMarkColor,
  type UrlNoteEditEvent,
} from '@freecrawl/shared-types';
import { translateLabel } from '../i18n/labels.js';
import { MARK_COLORS, MARK_LABEL } from '../grid/url-cell-model.js';
import { IS_MAC } from '../utils/clipboard.js';

/**
 * The user's own annotations on a crawl row — a colour mark and a note —
 * as they are edited outside the grid's right-click menu: the note editor
 * that menu opens, and the bar at the top of URL Details.
 *
 * Both write through main and take the stored value from the
 * `urlAnnotationsChanged` push that follows, so what they show is what the
 * project holds, whichever of them (or the menu) made the change.
 */

function shortcutLabel(): string {
  return IS_MAC ? '⌘ Enter' : 'Ctrl+Enter';
}

/**
 * Opens the note editor when the grid context menu asks for it. Mounted
 * once next to the grid; renders nothing until then.
 */
export function NoteEditorHost() {
  const [request, setRequest] = useState<UrlNoteEditEvent | null>(null);
  useEffect(() => window.freecrawl.onUrlNoteEdit((event) => setRequest(event)), []);
  if (!request) return null;
  return <NoteEditor request={request} onClose={() => setRequest(null)} />;
}

function NoteEditor({ request, onClose }: { request: UrlNoteEditEvent; onClose: () => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(request.note);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const many = request.urlIds.length > 1;

  useEffect(() => {
    // After the overlay mounts; the caret goes to the end of an existing
    // note, which is where it gets continued.
    const timer = setTimeout(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }, 30);
    return () => clearTimeout(timer);
  }, []);

  const save = (): void => {
    void window.freecrawl.urlNoteSet({ urlIds: request.urlIds, note: normalizeUrlNote(draft) });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('marks.noteTitle', { defaultValue: 'Note' })}
        className="w-[480px] max-w-[90vw] rounded-md border border-surface-700 bg-surface-900 p-4 text-surface-100 shadow-xl"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            save();
          }
        }}
      >
        <h2 className="mb-1 text-[14px] font-semibold">
          {t('marks.noteTitle', { defaultValue: 'Note' })}
        </h2>
        {many ? (
          <p className="mb-3 text-[11px] text-surface-400">
            {t('marks.noteRows', {
              defaultValue: 'Rows this note is saved to: {{rows}}',
              rows: request.urlIds.length.toLocaleString(),
            })}{' '}
            {t('marks.noteReplaces', {
              defaultValue: 'Saving replaces the notes these rows already have.',
            })}
          </p>
        ) : (
          <p className="mb-3 truncate font-mono text-[11px] text-surface-400" title={request.url}>
            {request.url}
          </p>
        )}
        <textarea
          ref={inputRef}
          className="h-32 w-full resize-y rounded border border-surface-700 bg-surface-950 px-2 py-1.5 text-[12px] text-surface-100 placeholder:text-surface-600 focus:border-blue-500 focus:outline-none"
          value={draft}
          maxLength={URL_NOTE_MAX_LENGTH}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t('marks.notePlaceholder', {
            defaultValue: 'What was done on this page, what is still open…',
          })}
        />
        <div className="mt-3 flex items-center gap-2">
          <span className="flex-1 text-[10.5px] text-surface-500">
            {t('marks.noteSaveHint', {
              defaultValue: '{{shortcut}} to save',
              shortcut: shortcutLabel(),
            })}
            {' · '}
            <span className="font-mono">
              {draft.length.toLocaleString()} / {URL_NOTE_MAX_LENGTH.toLocaleString()}
            </span>
          </span>
          <button
            className="rounded border border-surface-700 px-3 py-1 text-[11px] text-surface-200 hover:bg-surface-800"
            onClick={onClose}
          >
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </button>
          <button
            className="rounded bg-accent-500 px-3 py-1 text-[11px] font-medium text-white hover:bg-accent-600"
            onClick={save}
          >
            {t('common.save', { defaultValue: 'Save' })}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Colour chips and a note field for one row — the top of URL Details.
 * The same two things the grid's right-click menu sets, reachable without
 * knowing the menu is there.
 */
export function RowMarkBar({ row }: { row: CrawlUrlRow }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [mark, setMark] = useState<UrlMarkColor | null>(row.markColor);
  const [note, setNote] = useState(row.note ?? '');
  const [draft, setDraft] = useState(row.note ?? '');
  // True while the note field has focus: a push about this row then updates
  // the stored note only, never the text being typed.
  const editing = useRef(false);

  // The row object is re-fetched on every selection change, so its values
  // are the truth again whenever the id changes.
  useEffect(() => {
    setMark(row.markColor);
    setNote(row.note ?? '');
    setDraft(row.note ?? '');
    editing.current = false;
  }, [row.id, row.markColor, row.note]);

  useEffect(
    () =>
      window.freecrawl.onUrlAnnotationsChanged((event) => {
        if (!event.urlIds.includes(row.id)) return;
        if (event.markColor !== undefined) setMark(event.markColor);
        if (event.note !== undefined) {
          const stored = event.note ?? '';
          setNote(stored);
          if (!editing.current) setDraft(stored);
        }
      }),
    [row.id],
  );

  const commitNote = (): void => {
    editing.current = false;
    const stored = normalizeUrlNote(draft) ?? '';
    setDraft(stored);
    if (stored === note) return;
    setNote(stored);
    void window.freecrawl.urlNoteSet({ urlIds: [row.id], note: stored === '' ? null : stored });
  };

  const pick = (color: UrlMarkColor | null): void => {
    setMark(color);
    void window.freecrawl.urlMarkSet({ urlIds: [row.id], color });
  };

  return (
    <div className="flex items-start gap-3 border-b border-surface-800 bg-surface-900/40 px-3 py-2">
      <div className="flex shrink-0 items-center gap-1.5 pt-[3px]">
        <span className="mr-1 text-[11px] text-surface-400">{translateLabel('Mark', lang)}</span>
        {URL_MARK_COLORS.map((color) => {
          const name = translateLabel(MARK_LABEL[color], lang);
          return (
            <button
              key={color}
              type="button"
              aria-pressed={mark === color}
              aria-label={t('marks.markWith', { defaultValue: 'Mark with {{color}}', color: name })}
              title={name}
              className={clsx(
                'h-4 w-4 rounded-sm border transition',
                mark === color
                  ? 'border-surface-50 ring-1 ring-surface-50'
                  : 'border-transparent opacity-70 hover:opacity-100',
              )}
              style={{ backgroundColor: MARK_COLORS[color].solid }}
              onClick={() => pick(mark === color ? null : color)}
            />
          );
        })}
        <button
          type="button"
          disabled={mark === null}
          aria-label={t('marks.removeColor', { defaultValue: 'Remove color' })}
          title={t('marks.removeColor', { defaultValue: 'Remove color' })}
          className="ml-0.5 flex h-4 w-4 items-center justify-center text-surface-400 hover:text-surface-100 disabled:opacity-30 disabled:hover:text-surface-400"
          onClick={() => pick(null)}
        >
          <Ban size={12} />
        </button>
      </div>
      <label className="flex min-w-0 flex-1 items-start gap-2">
        <span className="shrink-0 pt-[3px] text-[11px] text-surface-400">
          {translateLabel('Note', lang)}
        </span>
        <textarea
          rows={draft.includes('\n') || draft.length > 120 ? 3 : 1}
          className="min-h-[24px] flex-1 resize-y rounded border border-surface-700 bg-surface-950 px-2 py-[3px] text-[11.5px] text-surface-100 placeholder:text-surface-600 focus:border-blue-500 focus:outline-none"
          value={draft}
          maxLength={URL_NOTE_MAX_LENGTH}
          placeholder={t('marks.noteHere', { defaultValue: 'Add a note…' })}
          onFocus={() => {
            editing.current = true;
          }}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitNote}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              // Blur commits the draft, so put the stored note back first.
              editing.current = false;
              setDraft(note);
              const el = e.currentTarget;
              setTimeout(() => el.blur(), 0);
            }
          }}
        />
      </label>
    </div>
  );
}
