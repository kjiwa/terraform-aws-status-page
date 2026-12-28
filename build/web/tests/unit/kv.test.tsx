import 'preact/debug';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { Kv } from '../../src/status/ui/Kv.tsx';

it('renders both rows of a repeated label without sharing a key', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const host = document.createElement('div');
  await act(() =>
    render(
      <Kv
        pairs={[
          ['Shared name', 'reader'],
          ['Shared name', 'editor'],
        ]}
      />,
      host,
    ),
  );
  expect([...host.querySelectorAll('dd')].map((dd) => dd.textContent)).toEqual([
    'reader',
    'editor',
  ]);
  expect(logged).not.toHaveBeenCalled();
});
