import { MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { TextField, VisuallyHidden } from '@radix-ui/themes';
import { useEffect, useState } from 'react';
import type { SortOrder } from './shelfView.ts';
import { Field } from './ui.tsx';

const SORT_NAMES: Record<SortOrder, string> = { date: 'Date', title: 'Title', author: 'Author', rating: 'Rating' };

const TYPING_PAUSE_MS = 700;

export function SearchBox({ search, onSearch }: { search: string; onSearch: (search: string, box: Element) => void }) {
  return (
    <div className="find-search">
      <Field label="Find on your shelves">
        <TextField.Root
          type="search"
          size="3"
          value={search}
          autoComplete="off"
          onChange={(event) => onSearch(event.target.value, event.target)}
        >
          <TextField.Slot>
            <MagnifyingGlassIcon />
          </TextField.Slot>
        </TextField.Root>
      </Field>
    </div>
  );
}

export function SortChoice({
  order,
  onSort,
}: {
  order: SortOrder;
  onSort: (order: SortOrder, select: Element) => void;
}) {
  return (
    <div className="find-sort">
      <Field label="Sort">
        <select
          className="native"
          value={order}
          onChange={(event) => onSort(event.target.value as SortOrder, event.target)}
        >
          {Object.entries(SORT_NAMES).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}

export function SearchResult({ search, message }: { search: string; message: string }) {
  const [pausedAt, setPausedAt] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setPausedAt(search), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  return (
    <>
      {message && (
        <p className="find-result" aria-hidden="true">
          {message}
        </p>
      )}
      <VisuallyHidden role="status">{pausedAt === search ? message : ''}</VisuallyHidden>
    </>
  );
}
