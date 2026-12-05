// @vitest-environment node
import { connect } from 'node:net';
import { expect, it } from 'vitest';
import { startStatusServer } from '../support/server.ts';
import { ALL_TOGGLES_ON } from '../support/shell.ts';

// A browser's speculative preconnect is such a socket.
it('the test server closes while a client holds a connection with no request', async () => {
  const server = await startStatusServer({ toggles: ALL_TOGGLES_ON });
  const socket = connect(Number(new URL(server.url).port), '127.0.0.1');
  await new Promise((resolve) => socket.once('connect', resolve));
  // The server accepts a turn after the client connects.
  await new Promise((resolve) => setTimeout(resolve, 50));

  await expect(server.close()).resolves.toBeUndefined();
  socket.destroy();
}, 3000);
