window.connectElgatoStreamDeckSocket = function (port, context, registerEvent, _info, actionInfo) {
  const input = document.getElementById('port');
  const settings = JSON.parse(actionInfo).payload.settings;
  if (Number.isInteger(settings.port)) input.value = String(settings.port);

  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  socket.addEventListener('open', () => {
    socket.send(JSON.stringify({ event: registerEvent, uuid: context }));
    input.disabled = false;
  });
  socket.addEventListener('close', () => {
    input.disabled = true;
  });
  input.addEventListener('change', () => {
    if (!input.reportValidity()) return;
    socket.send(
      JSON.stringify({ event: 'setSettings', context, payload: { port: input.valueAsNumber } }),
    );
  });
};
