window.connectElgatoStreamDeckSocket = function (port, context, registerEvent, _info, actionInfo) {
  const input = document.getElementById('port');
  const actionInfoValue = JSON.parse(actionInfo);
  const action = actionInfoValue.action;
  let settings = actionInfoValue.payload.settings;
  if (Number.isInteger(settings.port)) input.value = String(settings.port);

  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  const send = (message) => socket.send(JSON.stringify({ action, context, ...message }));
  const save = (value) => {
    if (input.disabled || !input.reportValidity()) return;
    settings = { port: input.valueAsNumber, ...value };
    send({ event: 'setSettings', payload: settings });
  };
  const isTake = action === 'com.zerodensity.ograf-studio.take-template';
  const isLaneOut = action === 'com.zerodensity.ograf-studio.take-lane-out';
  const configureTargets =
    isTake || isLaneOut
      ? connectTransitionSettings(socket, isTake, input, send, save, () => settings)
      : undefined;

  socket.addEventListener('open', () => {
    socket.send(JSON.stringify({ event: registerEvent, uuid: context }));
    input.disabled = false;
    configureTargets?.();
  });
  socket.addEventListener('close', () => {
    input.disabled = true;
  });
  input.addEventListener('change', () => {
    if (!input.reportValidity() || input.disabled) return;
    if (input.valueAsNumber !== (settings.port ?? 4318)) save({});
    configureTargets?.();
  });
};

function connectTransitionSettings(socket, isTake, port, send, save, getSettings) {
  document.getElementById('single-help').hidden = true;
  document.getElementById('transition-settings').hidden = false;
  document.getElementById('template-field').hidden = !isTake;
  const lane = document.getElementById('lane');
  const template = document.getElementById('template');
  const refresh = document.getElementById('refresh-targets');
  const status = document.getElementById('target-status');
  let request;
  let targets;

  function render() {
    const settings = getSettings();
    const lanes = targets?.lanes.filter((entry) => !isTake || entry.templates.length > 0) ?? [];
    const sameGraphic = targets?.graphicId === settings.graphicId;
    const selectedLane = sameGraphic ? lanes.find(({ id }) => id === settings.slotId) : undefined;
    const templates = selectedLane?.templates ?? [];
    const selectedTemplate = templates.find(({ id }) => id === settings.stateId);
    lane.replaceChildren(
      new Option('Select a lane', ''),
      ...lanes.map(({ id, label }) => new Option(label, id)),
    );
    lane.value = selectedLane?.id ?? '';
    lane.disabled = lanes.length === 0;
    template.replaceChildren(
      new Option('Select a template', ''),
      ...templates.map(({ id, label }) => new Option(label, id)),
    );
    template.value = selectedTemplate?.id ?? '';
    template.disabled = templates.length === 0;

    if (!targets) return;
    const graphicName = targets.graphicName;
    if (lanes.length === 0) status.textContent = `No available lanes in ${graphicName}.`;
    else if (!selectedLane) {
      status.textContent = `Choose a lane in ${graphicName}.`;
    } else if (isTake && !selectedTemplate) {
      status.textContent = `Choose a template in ${selectedLane.label}.`;
    } else status.textContent = graphicName;
  }

  function load() {
    if (port.disabled || !port.reportValidity()) return;
    const requestId = `${Date.now()}-${Math.random()}`;
    request = { id: requestId, port: port.valueAsNumber };
    targets = undefined;
    render();
    refresh.disabled = false;
    status.textContent = 'Loading targets from Studio…';
    send({
      event: 'sendToPlugin',
      payload: { type: 'load-transition-targets', requestId, port: request.port },
    });
  }

  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    const payload = message.payload;
    if (
      message.event !== 'sendToPropertyInspector' ||
      payload?.type !== 'transition-targets' ||
      !request ||
      payload.requestId !== request.id ||
      port.valueAsNumber !== request.port
    ) {
      return;
    }
    request = undefined;
    targets = payload.targets;
    render();
    if (!targets) status.textContent = payload.error;
  });
  socket.addEventListener('close', () => {
    request = undefined;
    targets = undefined;
    render();
    refresh.disabled = true;
    status.textContent = 'Disconnected from Stream Deck.';
  });
  refresh.addEventListener('click', load);
  lane.addEventListener('change', () => {
    if (lane.disabled) return;
    const slotId = lane.value;
    save(slotId ? { graphicId: targets.graphicId, slotId } : {});
    render();
  });
  template.addEventListener('change', () => {
    if (template.disabled) return;
    const stateId = template.value;
    save({ graphicId: targets.graphicId, slotId: lane.value, ...(stateId ? { stateId } : {}) });
    render();
  });
  return load;
}
