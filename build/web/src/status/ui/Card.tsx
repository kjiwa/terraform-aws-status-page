import { createContext, type ComponentChildren } from 'preact';
import { useContext } from 'preact/hooks';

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

export function ErrNote({ message }: { message: string }) {
  const retry = useContext(RetryContext);
  const sentence = SENTENCES.get(message);
  if (!sentence || !retry) return <p class="err">{message}</p>;
  return (
    <p class="err">
      {`${sentence} `}
      <button type="button" class="btn-retry" onClick={retry}>
        Retry
      </button>
    </p>
  );
}
