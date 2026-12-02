import { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { translateLabel } from '../i18n/labels.js';
import {
  indexabilityHeadline,
  indexabilityStatusLabel,
  MARK_LABEL,
} from '../grid/url-cell-model.js';
import {
  URL_MARK_COLORS,
  URL_MARK_NONE,
  type AdvancedFilter,
  type FilterClause,
  type FilterField,
  type FilterGroup,
  type FilterOperator,
  type Indexability,
} from '@freecrawl/shared-types';

/** One value of a list field: what the query layer receives, and the
 *  English word the grid shows for it (translated at render time). */
interface Choice {
  value: string;
  label: string;
}

// The Indexability and Indexability Status columns show translated words
// for stored codes, so typed text only ever matched in English. These two
// fields are picked from the same words the columns show instead.
const INDEXABILITY_CHOICES: Choice[] = [
  { value: 'indexable', label: indexabilityHeadline('indexable') },
  { value: 'non-indexable', label: indexabilityHeadline('non-indexable:noindex') },
  { value: 'unknown', label: indexabilityHeadline('unknown:skipped') },
];

const INDEXABILITY_STATUS_CODES: Indexability[] = [
  'non-indexable:noindex',
  'non-indexable:canonical',
  'non-indexable:robots-blocked',
  'non-indexable:redirect',
  'non-indexable:client-error',
  'non-indexable:server-error',
  'non-indexable:no-response',
  'unknown:bot-blocked',
  'unknown:skipped',
];

const INDEXABILITY_STATUS_CHOICES: Choice[] = INDEXABILITY_STATUS_CODES.map((code) => ({
  value: code,
  label: indexabilityStatusLabel(code),
}));

// The user's own colour marks: "is not Green" lists what is still to do,
// "is not No color" everything that has been touched.
const MARK_CHOICES: Choice[] = [
  ...URL_MARK_COLORS.map((color) => ({ value: color, label: MARK_LABEL[color] })),
  { value: URL_MARK_NONE, label: 'No color' },
];

const FIELDS: { value: FilterField; label: string; numeric?: boolean; choices?: Choice[] }[] = [
  { value: 'url', label: 'Address (URL)' },
  { value: 'content_kind', label: 'Type' },
  { value: 'status_code', label: 'Status Code', numeric: true },
  { value: 'indexability', label: 'Indexability', choices: INDEXABILITY_CHOICES },
  {
    value: 'indexability_status',
    label: 'Indexability Status',
    choices: INDEXABILITY_STATUS_CHOICES,
  },
  { value: 'title', label: 'Title' },
  { value: 'title_length', label: 'Title Length', numeric: true },
  { value: 'meta_description', label: 'Meta Description' },
  { value: 'meta_description_length', label: 'Meta Description Length', numeric: true },
  { value: 'h1', label: 'H1' },
  { value: 'h1_length', label: 'H1 Length', numeric: true },
  { value: 'h1_count', label: 'H1 Count', numeric: true },
  { value: 'h2_count', label: 'H2 Count', numeric: true },
  { value: 'word_count', label: 'Word Count', numeric: true },
  { value: 'content_type', label: 'Content Type' },
  { value: 'content_length', label: 'Size (Bytes)', numeric: true },
  { value: 'response_time_ms', label: 'Response Time (ms)', numeric: true },
  { value: 'depth', label: 'Crawl Depth', numeric: true },
  { value: 'inlinks', label: 'Inlinks', numeric: true },
  { value: 'outlinks', label: 'Outlinks', numeric: true },
  { value: 'canonical', label: 'Canonical' },
  { value: 'meta_robots', label: 'Meta Robots' },
  { value: 'x_robots_tag', label: 'X-Robots-Tag' },
  { value: 'redirect_target', label: 'Redirect URL' },
  { value: 'images_count', label: 'Images Count', numeric: true },
  { value: 'images_missing_alt', label: 'Imgs Missing Alt', numeric: true },
  { value: 'mark_color', label: 'Mark', choices: MARK_CHOICES },
  { value: 'note', label: 'Note' },
];

const TEXT_OPS: { value: FilterOperator; label: string }[] = [
  { value: 'contains', label: 'Contains (~)' },
  { value: 'not_contains', label: "Does Not Contain (≠~)" },
  { value: 'equals', label: 'Equals (=)' },
  { value: 'not_equals', label: 'Does Not Equal (≠)' },
  { value: 'starts_with', label: 'Starts With' },
  { value: 'ends_with', label: 'Ends With' },
  { value: 'is_empty', label: 'Is Empty' },
  { value: 'is_not_empty', label: 'Is Not Empty' },
];

const NUMERIC_OPS: { value: FilterOperator; label: string }[] = [
  { value: 'equals', label: 'Equals (=)' },
  { value: 'not_equals', label: 'Not Equal (≠)' },
  { value: 'gt', label: 'Greater Than (>)' },
  { value: 'gte', label: 'Greater or Equal (≥)' },
  { value: 'lt', label: 'Less Than (<)' },
  { value: 'lte', label: 'Less or Equal (≤)' },
  { value: 'is_empty', label: 'Is Empty' },
  { value: 'is_not_empty', label: 'Is Not Empty' },
];

// A value picked from a list either is the cell's value or isn't —
// substring and emptiness operators have nothing to say about it.
const CHOICE_OPS: { value: FilterOperator; label: string }[] = [
  { value: 'equals', label: 'Equals (=)' },
  { value: 'not_equals', label: 'Does Not Equal (≠)' },
];

const NO_VALUE_OPS: FilterOperator[] = ['is_empty', 'is_not_empty'];

function isNumericField(field: FilterField): boolean {
  return FIELDS.find((f) => f.value === field)?.numeric ?? false;
}

function fieldChoices(field: FilterField): Choice[] | undefined {
  return FIELDS.find((f) => f.value === field)?.choices;
}

function operatorsFor(field: FilterField): { value: FilterOperator; label: string }[] {
  if (fieldChoices(field)) return CHOICE_OPS;
  return isNumericField(field) ? NUMERIC_OPS : TEXT_OPS;
}

/** `value` if it is one of `choices`, else the list's first value. */
function pickChoice(choices: Choice[], value: string): string {
  return choices.some((c) => c.value === value) ? value : choices[0]!.value;
}

/**
 * Keep a list field's clause inside its list. A clause written before the
 * field became a list (typed text, a text operator) would otherwise show
 * one thing in the dialog and query another.
 */
function normalizeClause(c: FilterClause): FilterClause {
  const choices = c.field === 'extraction' ? undefined : fieldChoices(c.field);
  if (!choices) return c;
  const operator: FilterOperator = CHOICE_OPS.some((o) => o.value === c.operator)
    ? c.operator
    : c.operator === 'not_contains'
      ? 'not_equals'
      : 'equals';
  return { ...c, operator, value: pickChoice(choices, c.value) };
}

function emptyClause(): FilterClause {
  return { field: 'url', operator: 'contains', value: '' };
}

function emptyGroup(): FilterGroup {
  return { clauses: [emptyClause()] };
}

export function AdvancedFilterDialog({
  open,
  initial,
  onClose,
  onApply,
  extractionFields = [],
}: {
  open: boolean;
  initial: AdvancedFilter | null;
  onClose: () => void;
  onApply: (filter: AdvancedFilter | null) => void;
  /** Names of the active custom-extraction rules, offered as filterable
   *  fields ("Extract: <name>") in addition to the built-in columns. */
  extractionFields?: string[];
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [groups, setGroups] = useState<FilterGroup[]>(() =>
    initial && initial.groups.length > 0 ? clone(initial.groups) : [emptyGroup()],
  );

  // Re-seed each time the dialog reopens so cancelling really discards.
  useEffect(() => {
    if (open) {
      setGroups(
        initial && initial.groups.length > 0 ? clone(initial.groups) : [emptyGroup()],
      );
    }
  }, [open, initial]);

  if (!open) return null;

  const updateClause = (
    groupIdx: number,
    clauseIdx: number,
    patch: Partial<FilterClause>,
  ) => {
    setGroups((prev) =>
      prev.map((g, gi) =>
        gi !== groupIdx
          ? g
          : {
              ...g,
              clauses: g.clauses.map((c, ci) =>
                ci !== clauseIdx ? c : applyPatch(c, patch),
              ),
            },
      ),
    );
  };

  const addClause = (groupIdx: number) => {
    setGroups((prev) =>
      prev.map((g, gi) =>
        gi !== groupIdx ? g : { ...g, clauses: [...g.clauses, emptyClause()] },
      ),
    );
  };

  const deleteClause = (groupIdx: number, clauseIdx: number) => {
    setGroups((prev) => {
      const updated = prev.map((g, gi) =>
        gi !== groupIdx
          ? g
          : { ...g, clauses: g.clauses.filter((_, ci) => ci !== clauseIdx) },
      );
      // Drop the whole group if it has no clauses left, and make sure we
      // always leave at least one editable group/clause behind.
      const trimmed = updated.filter((g) => g.clauses.length > 0);
      return trimmed.length > 0 ? trimmed : [emptyGroup()];
    });
  };

  const addGroup = () => setGroups((prev) => [...prev, emptyGroup()]);

  const deleteGroup = (groupIdx: number) => {
    setGroups((prev) => {
      const next = prev.filter((_, gi) => gi !== groupIdx);
      return next.length > 0 ? next : [emptyGroup()];
    });
  };

  const reset = () => setGroups([emptyGroup()]);

  const apply = () => {
    const cleaned: FilterGroup[] = [];
    for (const g of groups) {
      const clauses = g.clauses.filter((c) => {
        if (NO_VALUE_OPS.includes(c.operator)) return true;
        return c.value.trim().length > 0;
      });
      if (clauses.length > 0) cleaned.push({ clauses });
    }
    onApply(cleaned.length > 0 ? { groups: cleaned } : null);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="flex max-h-[80vh] w-[820px] max-w-[95vw] flex-col rounded-md border border-surface-700 bg-surface-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-surface-800 px-4 py-2.5">
          <div className="text-sm font-semibold text-surface-100">{t('filter.title', { defaultValue: 'Advanced Table Search' })}</div>
          <button
            className="rounded p-1 text-surface-400 hover:bg-surface-800 hover:text-surface-100"
            onClick={onClose}
            title={t('common.close', { defaultValue: 'Close' })}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-auto p-4">
          {groups.map((group, gi) => (
            <div key={gi} className="rounded border border-surface-800 bg-surface-950/50 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-surface-500">
                  {gi === 0 ? t('filter.where', { defaultValue: 'Where' }) : t('filter.orWhere', { defaultValue: 'Or Where' })}
                </span>
                {groups.length > 1 && (
                  <button
                    className="rounded p-1 text-surface-500 hover:bg-surface-800 hover:text-red-300"
                    onClick={() => deleteGroup(gi)}
                    title={t('filter.removeGroup', { defaultValue: 'Remove group' })}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {group.clauses.map((clause, ci) => (
                  <ClauseRow
                    key={ci}
                    clause={clause}
                    showAndLabel={ci > 0}
                    lang={lang}
                    extractionFields={extractionFields}
                    onChange={(patch) => updateClause(gi, ci, patch)}
                    onDelete={() => deleteClause(gi, ci)}
                  />
                ))}
              </div>
              <div className="mt-2 flex justify-center">
                <button
                  className="inline-flex items-center gap-1 rounded border border-accent-500/50 bg-accent-500/10 px-2 py-1 text-[11px] text-accent-300 hover:bg-accent-500/20"
                  onClick={() => addClause(gi)}
                  title={t('filter.addAnd', { defaultValue: 'Add another AND condition to this group' })}
                >
                  <Plus className="h-3 w-3" /> {t('filter.and', { defaultValue: 'AND' })}
                </button>
              </div>
            </div>
          ))}

          <div className="flex justify-center">
            <button
              className="inline-flex items-center gap-1 rounded border border-emerald-500/50 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/20"
              onClick={addGroup}
              title={t('filter.addOr', { defaultValue: 'Add an OR group' })}
            >
              <Plus className="h-3 w-3" /> {t('filter.or', { defaultValue: 'OR' })}
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-surface-800 px-4 py-2.5">
          <button
            className="inline-flex items-center gap-1 rounded border border-red-700/50 bg-red-900/30 px-2.5 py-1 text-[11px] text-red-300 hover:bg-red-900/50"
            onClick={reset}
          >
            {t('common.reset', { defaultValue: 'Reset' })}
          </button>
          <div className="flex items-center gap-2">
            <button
              className="rounded border border-surface-700 px-3 py-1 text-[11px] text-surface-300 hover:bg-surface-800"
              onClick={onClose}
            >
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </button>
            <button
              className="rounded bg-accent-500 px-3 py-1 text-[11px] font-medium text-white hover:bg-accent-600"
              onClick={apply}
            >
              {t('common.ok', { defaultValue: 'OK' })}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const EXTRACTION_PREFIX = 'extraction:';

function ClauseRow({
  clause,
  showAndLabel,
  lang,
  extractionFields,
  onChange,
  onDelete,
}: {
  clause: FilterClause;
  showAndLabel: boolean;
  lang: string;
  extractionFields: string[];
  onChange: (patch: Partial<FilterClause>) => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  // Extraction fields are always text; built-in fields keep their own kind.
  const numeric = clause.field !== 'extraction' && isNumericField(clause.field);
  const choices = clause.field === 'extraction' ? undefined : fieldChoices(clause.field);
  const operators = clause.field === 'extraction' ? TEXT_OPS : operatorsFor(clause.field);
  const needsValue = !NO_VALUE_OPS.includes(clause.operator);
  // The <select> value for an extraction clause encodes the rule name so the
  // dropdown can distinguish one extraction field from another.
  const fieldValue =
    clause.field === 'extraction'
      ? `${EXTRACTION_PREFIX}${clause.extractionKey ?? ''}`
      : clause.field;

  return (
    <div className="flex items-center gap-2">
      <span
        className={clsx(
          'w-12 text-[10px] font-semibold uppercase tracking-wide',
          showAndLabel ? 'text-surface-500' : 'text-transparent',
        )}
      >
        {showAndLabel ? t('filter.andRow', { defaultValue: 'And' }) : '—'}
      </span>
      <select
        className="input w-52"
        value={fieldValue}
        onChange={(e) => {
          const v = e.target.value;
          if (v.startsWith(EXTRACTION_PREFIX)) {
            // Extraction fields are text-only; keep the operator if it's a
            // valid text operator, else fall back to the first text op.
            const opStillValid = TEXT_OPS.some((o) => o.value === clause.operator);
            onChange({
              field: 'extraction',
              extractionKey: v.slice(EXTRACTION_PREFIX.length),
              operator: opStillValid ? clause.operator : TEXT_OPS[0]!.value,
              // A list field's value is a stored code — meaningless as text.
              value: choices ? '' : clause.value,
            });
            return;
          }
          const field = v as FilterField;
          // Switching field may make the current operator invalid — reset
          // to a safe default for the new field type. Clearing extractionKey
          // keeps the clause well-formed when leaving an extraction field.
          const nextOps = operatorsFor(field);
          const opStillValid = nextOps.some((o) => o.value === clause.operator);
          const nextChoices = fieldChoices(field);
          onChange({
            field,
            extractionKey: undefined,
            operator: opStillValid ? clause.operator : nextOps[0]!.value,
            value: nextChoices
              ? pickChoice(nextChoices, clause.value)
              : choices
                ? ''
                : clause.value,
          });
        }}
      >
        {FIELDS.map((f) => (
          <option key={f.value} value={f.value}>
            {translateLabel(f.label, lang)}
          </option>
        ))}
        {extractionFields.length > 0 && (
          <optgroup
            label={translateLabel('Custom Extraction', lang)}
          >
            {extractionFields.map((name) => (
              <option key={`${EXTRACTION_PREFIX}${name}`} value={`${EXTRACTION_PREFIX}${name}`}>
                {`Extract: ${name}`}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <select
        className="input w-48"
        value={clause.operator}
        onChange={(e) => onChange({ operator: e.target.value as FilterOperator })}
      >
        {operators.map((o) => (
          <option key={o.value} value={o.value}>
            {translateLabel(o.label, lang)}
          </option>
        ))}
      </select>
      {choices ? (
        <select
          className="input flex-1"
          value={clause.value}
          onChange={(e) => onChange({ value: e.target.value })}
        >
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {translateLabel(c.label, lang)}
            </option>
          ))}
        </select>
      ) : needsValue ? (
        <input
          className="input flex-1"
          type={numeric ? 'number' : 'text'}
          placeholder={numeric ? '0' : t('filter.searchPlaceholder', { defaultValue: 'Enter search query' })}
          value={clause.value}
          onChange={(e) => onChange({ value: e.target.value })}
          spellCheck={false}
        />
      ) : (
        <div className="flex-1 text-[11px] text-surface-600">{t('filter.noValue', { defaultValue: '(no value required)' })}</div>
      )}
      <button
        className="rounded p-1 text-surface-500 hover:bg-surface-800 hover:text-red-300"
        onClick={onDelete}
        title={t('filter.removeCondition', { defaultValue: 'Remove condition' })}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function applyPatch(c: FilterClause, patch: Partial<FilterClause>): FilterClause {
  return { ...c, ...patch };
}

function clone(groups: FilterGroup[]): FilterGroup[] {
  return groups.map((g) => ({ clauses: g.clauses.map((c) => normalizeClause({ ...c })) }));
}
