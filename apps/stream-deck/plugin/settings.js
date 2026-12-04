window.connectElgatoStreamDeckSocket = function (port, context, registerEvent, _info, actionInfo) {
  const input = document.getElementById('port');
  const status = document.getElementById('browser-status');
  const { action, payload } = JSON.parse(actionInfo);
  const isBrowserKey = [
    'browse-choice',
    'browse-page',
    'browse-back',
    'take-template',
    'take-lane-out',
  ].some((kind) => action === `com.zerodensity.ograf-studio.${kind}`);
  document.getElementById('single-help').hidden = isBrowserKey;
  document.getElementById('browser-help').hidden = !isBrowserKey;
  if (!isBrowserKey && Number.isInteger(payload?.settings?.port))
    input.value = String(payload.settings.port);

  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  const send = (message) => socket.send(JSON.stringify({ action, context, ...message }));
  socket.addEventListener('open', () => {
    socket.send(JSON.stringify({ event: registerEvent, uuid: context }));
    if (isBrowserKey) send({ event: 'sendToPlugin', payload: { type: 'get-browser-port' } });
    else input.disabled = false;
  });
  socket.addEventListener('close', () => {
    input.disabled = true;
    status.textContent = 'Disconnected from Stream Deck.';
  });
  input.addEventListener('change', () => {
    if (input.disabled || !input.reportValidity()) return;
    const value = input.valueAsNumber;
    if (isBrowserKey) {
      input.disabled = true;
      status.textContent = 'Saving port…';
      send({ event: 'sendToPlugin', payload: { type: 'set-browser-port', port: value } });
    } else send({ event: 'setSettings', payload: { port: value } });
  });
  if (isBrowserKey) {
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (
        message.event !== 'sendToPropertyInspector' ||
        message.payload?.type !== 'browser-port' ||
        !Number.isInteger(message.payload.port)
      )
        return;
      input.value = String(message.payload.port);
      input.disabled = false;
      status.textContent = message.payload.error ?? '';
    });
  }
};
