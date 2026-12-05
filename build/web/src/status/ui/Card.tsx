import { createContext, type ComponentChildren } from 'preact';
import { useContext, useLayoutEffect, useRef } from 'preact/hooks';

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

/** `onRetry` replaces the page refetch for a note that reports a narrower fetch. */
export function ErrNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const pageRetry = useContext(RetryContext);
  const retry = onRetry ?? pageRetry;
  const sentence = SENTENCES.get(message);
  if (!sentence || !retry) return <p class="err">{message}</p>;
  return (
    <p class="err">
      {`${sentence} `}
      <RetryButton onClick={retry} />
    </p>
  );
}
