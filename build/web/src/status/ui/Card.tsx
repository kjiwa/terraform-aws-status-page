import { createContext, type ComponentChildren } from 'preact';
import { useContext, useLayoutEffect, useRef } from 'preact/hooks';
import type { SeriesState } from '../series';

/** The page's data fetch, offered to any panel that reports a section it could not load. */
export const RetryContext = createContext<(() => void) | null>(null);

export function Card({ title, children }: { title: string; children?: ComponentChildren }) {
  return (
    <div class="card">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

/** Payload error codes; any other message prints as sent. */
const SENTENCES = new Map([
  ['timed out', "Didn't load in time."],
  ['unavailable', "Couldn't load."],
]);

// A refetch can redraw the whole card, so its place is what survives.
function RetryButton({ onClick }: { onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const placeRef = useRef<{ parent: Element; index: number } | null>(null);

  useLayoutEffect(() => {
    const button = ref.current;
    return () => {
      const place = placeRef.current;
      if (!place || document.activeElement !== button) return;
      queueMicrotask(() => focusHeading(place.parent.children[place.index]));
    };
  }, []);

  function remember(): void {
    const card = ref.current?.closest('.card');
    const parent = card?.parentElement;
    if (card && parent)
      placeRef.current = { parent, index: Array.from(parent.children).indexOf(card) };
  }

  return (
    <button type="button" class="btn-retry" ref={ref} onFocus={remember} onClick={onClick}>
      Retry
    </button>
  );
}

function focusHeading(card: Element | undefined): void {
  const heading = card?.querySelector('h3') ?? document.getElementById('title');
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

/** With `onRetry`, any message offers it; without, only a payload code offers the page's.
 * `label` names what is missing. */
export function ErrNote({
  message,
  label,
  onRetry,
}: {
  message: string;
  label?: string;
  onRetry?: () => void;
}) {
  const pageRetry = useContext(RetryContext);
  const sentence = SENTENCES.get(message);
  const retry = onRetry ?? (sentence ? pageRetry : null);
  const prefix = label ? `${label}: ` : '';
  if (!retry) return <p class="err">{`${prefix}${message}`}</p>;
  return (
    <p class="err">
      {`${prefix}${sentence ?? message} `}
      <RetryButton onClick={retry} />
    </p>
  );
}

/** What is missing, and its message when it failed. */
export type Failure = [label: string, message: string | undefined];

/** One labelled note per failure, for a card that can hold several. */
export function ErrNotes({ failures, onRetry }: { failures: Failure[]; onRetry?: () => void }) {
  return (
    <>
      {failures.map(
        ([label, message]) =>
          message && <ErrNote key={label} label={label} message={message} onRetry={onRetry} />,
      )}
    </>
  );
}

/** A panned window's failures: the fetch's own, then each metric the panel draws. */
export function SeriesNotes({
  series,
  metricErrors = [],
}: {
  series: SeriesState<unknown>;
  metricErrors?: Failure[];
}) {
  return (
    <>
      {series.error && <ErrNote message={series.error} onRetry={series.retry} />}
      <ErrNotes failures={metricErrors} onRetry={series.retry} />
    </>
  );
}
