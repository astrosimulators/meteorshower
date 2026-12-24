// SPDX-License-Identifier: AGPL-3.0-only

export async function openChromeTestPage(onEvent = () => {}) {
  const endpoint = `http://127.0.0.1:${process.env.CHROME_DEBUG_PORT ?? '9222'}`;
  const tab = await fetch(endpoint + '/json/new?about:blank', { method: 'PUT' }).then(response => response.json());
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });

  const pending = new Map();
  let sequence = 0;
  socket.onclose = ({ code, reason }) => {
    for (const { reject, method } of pending.values()) {
      reject(Error(`Chrome disconnected during ${method} (${code} ${reason})`));
    }
    pending.clear();
  };
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method) onEvent(message);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(Error(message.error.message));
    else request.resolve(message.result);
  };

  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) throw Error('Chrome disconnected before ' + method);
      const id = ++sequence;
      socket.send(JSON.stringify({ id, method, params }));
      pending.set(id, { resolve, reject, method });
    });
  }

  async function evaluate(expression) {
    const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (reply.exceptionDetails) throw Error(reply.result.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  }

  async function close() {
    socket.close();
    await fetch(endpoint + '/json/close/' + tab.id).catch(() => {});
  }

  return { send, evaluate, close };
}
