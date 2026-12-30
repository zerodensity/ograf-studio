/** Connect a page's declared inputs to an existing ElectroNode; ordinary browsers need no host. */
// Called by exported pages after these sources are bundled together.
// eslint-disable-next-line no-unused-vars
function createNodosInputBinding(contract, initialData, report) {
  if (!window.nodos || !contract) return null;
  if (contract.error) throw new Error(contract.error);
  const { inputs, playback, liveMediaElementTag } = contract;
  const textureInputs = inputs
    .filter((input) => input.type === 'nos.sys.vulkan.Texture')
    .map((input) => input.name);
  const targets = new Map(
    textureInputs.map((name) => {
      const target = document.createElement('nodos-input');
      target.setAttribute('name', name);
      target.setAttribute('type', 'texture');
      target.hidden = true;
      document.body.appendChild(target);
      return [name, target];
    }),
  );
  if (textureInputs.length && !customElements.get(liveMediaElementTag)) {
    customElements.define(
      liveMediaElementTag,
      class extends HTMLElement {
        getFrame() {
          // Another layer or template may bind a Nodos pin with this same name.
          if (this.dataset.inputType === 'other') return null;
          return targets.get(this.dataset.sourceTag)?.shadowRoot?.querySelector('canvas') ?? null;
        }
      },
    );
  }
  const controlPins = new Set([
    playback?.show,
    playback?.step,
    playback?.template,
    ...(playback?.lanes ?? []).map(({ pin }) => pin),
    ...(playback?.actions ?? []).map(({ pin }) => pin),
  ]);
  const dataPins = new Set(
    inputs.map(({ name }) => name).filter((name) => !targets.has(name) && !controlPins.has(name)),
  );
  const applied = new Map(
    Array.from(dataPins, (name) => [name, JSON.stringify(initialData[name])]),
  );
  function unwrap(shape, value) {
    if (!shape || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      return value.map((item) => {
        if (shape.wrapped && (!item || !Object.hasOwn(item, 'items') || !Array.isArray(item.items)))
          throw new Error('A nested Nodos array must contain an items array.');
        return unwrap(shape.items, shape.wrapped ? item.items : item);
      });
    }
    if (!shape.properties) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        unwrap(Object.hasOwn(shape.properties, key) ? shape.properties[key] : null, item),
      ]),
    );
  }
  function publicValue(shape, value) {
    if (shape === false) return undefined;
    if (shape?.integer) {
      const number = typeof value === 'bigint' ? Number(value) : value;
      if (!Number.isSafeInteger(number))
        throw new Error('Nodos integer values must fit the safe JSON integer range.');
      return number;
    }
    if (!shape || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      if (shape.items === false) return undefined;
      return value.map((item) => publicValue(shape.items, item));
    }
    if (!shape.properties) return value;
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, item]) => {
        const projected = publicValue(
          Object.hasOwn(shape.properties, key) ? shape.properties[key] : undefined,
          item,
        );
        return projected === undefined ? [] : [[key, projected]];
      }),
    );
  }
  // SDK/native values are data, not JSON text. Snapshot them before asynchronous updates;
  // a host may reuse its callback objects when later pin values arrive.
  function cloneValue(value, seen = new Set()) {
    if (typeof value === 'bigint') {
      const number = Number(value);
      if (!Number.isSafeInteger(number))
        throw new Error('Nodos 64-bit integer exceeds the safe JSON integer range.');
      return number;
    }
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (!value || typeof value !== 'object' || seen.has(value))
      throw new Error('Nodos values must be finite JSON data without cycles.');
    seen.add(value);
    const copy = Array.isArray(value)
      ? value.map((item) => cloneValue(item, seen))
      : Object.fromEntries(
          Object.entries(value).map(([key, item]) => [key, cloneValue(item, seen)]),
        );
    seen.delete(value);
    return copy;
  }
  function snapshotData(values, shape = contract) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) return {};
    const { wrapped, exposure } = shape;
    const data = {};
    for (const [key, pinValue] of Object.entries(values)) {
      if (!dataPins.has(key) || (shape !== contract && !shape.inputs.includes(key))) continue;
      const value = publicValue(exposure[key], unwrap(wrapped[key], pinValue));
      if (value !== undefined) data[key] = cloneValue(value);
    }
    return data;
  }
  async function update(values) {
    const data = {},
      fingerprints = new Map();
    for (const [key, value] of Object.entries(values)) {
      const fingerprint = JSON.stringify(value);
      if (applied.get(key) === fingerprint) continue;
      data[key] = value;
      fingerprints.set(key, fingerprint);
    }
    if (!fingerprints.size) return;
    const result = await graphic.updateAction({ data });
    if (result && result.statusCode >= 400)
      throw new Error('Nodos data update failed: ' + (result.statusMessage || result.statusCode));
    for (const [key, fingerprint] of fingerprints) applied.set(key, fingerprint);
  }
  function playbackController() {
    const { show, step, template, members, lanes, actions, startOnAir } = playback;
    // Retain pin values independently of mounted graphics. Switching away and back
    // loads fresh template defaults and must reapply all matching inputs.
    const data = Object.create(null);
    const selections = new Map();
    const activeLanes = new Map();
    const high = new Set();
    let triggers = [];
    let requestedTemplate = 0,
      requestedStep = 0,
      requestedShow = startOnAir;
    let currentTemplate = 0,
      currentStep;
    let autoTake = startOnAir,
      busy = false,
      dirty = true;

    function integer(values, pin, count) {
      if (!pin || !Object.hasOwn(values, pin)) return;
      const value = typeof values[pin] === 'bigint' ? Number(values[pin]) : values[pin];
      if (Number.isSafeInteger(value) && value >= 0 && value < count) return value;
      report(new Error(`Nodos pin "${pin}" expects an integer from 0 to ${count - 1}.`));
    }
    function boolean(values, pin) {
      if (!pin || !Object.hasOwn(values, pin)) return;
      if (typeof values[pin] === 'boolean') return values[pin];
      report(new Error(`Nodos pin "${pin}" expects a boolean.`));
    }
    function receive(values) {
      if (!values || typeof values !== 'object' || Array.isArray(values)) return;
      if (!Object.keys(values).some((key) => controlPins.has(key) || dataPins.has(key))) return;
      const selected = integer(values, template, members?.length);
      if (selected !== undefined && selected !== requestedTemplate) {
        requestedTemplate = selected;
        requestedStep = 0;
        triggers = [];
      }
      const steps = members?.[requestedTemplate].stepCount ?? playback.stepCount;
      requestedStep = integer(values, step, steps) ?? requestedStep;
      requestedShow = boolean(values, show) ?? requestedShow;
      if (!requestedShow && !lanes.length) triggers = [];
      for (const { pin, slotId, states } of lanes) {
        // Even an invalid explicit selector must never take the default lanes.
        if (Object.hasOwn(values, pin)) autoTake = false;
        const next = integer(values, pin, states.length + 1);
        if (next !== undefined && selections.get(slotId) !== next) {
          selections.set(slotId, next);
          triggers = triggers.filter((action) => action.slotId !== slotId);
        }
      }
      for (const key of dataPins) {
        if (Object.hasOwn(values, key)) data[key] = cloneValue(values[key]);
      }
      for (const action of actions) {
        const level = boolean(values, action.pin);
        if (level === false) high.delete(action.pin);
        else if (level && !high.has(action.pin)) {
          high.add(action.pin);
          if (lanes.length || requestedShow) triggers.push(action);
        }
      }
      dirty = true;
      if (loaded) void drain();
    }

    async function send(method, params) {
      const result = await graphic[method](params);
      if (result?.statusCode >= 400)
        throw new Error(`Nodos ${method} failed: ${result.statusMessage || result.statusCode}`);
    }

    // A graphic's authored Start and End frames can contain visible artwork.
    // Keep it measurable while hidden. The coordinator owns its own lane visibility.
    function setOnAir(visible) {
      if (!disposed && playback.mode !== 'coordinated') graphic.setOnAir?.(visible);
    }

    async function runTemplate() {
      if (currentStep !== undefined && (!requestedShow || requestedTemplate !== currentTemplate)) {
        await send('stopAction', {});
        currentStep = undefined;
        setOnAir(false);
      }
      if (disposed) return;
      if (currentTemplate !== requestedTemplate) {
        const index = requestedTemplate;
        await send('selectTemplate', index);
        currentTemplate = index;
        applied.clear();
        setOnAir(false);
      }
      if (disposed || currentTemplate !== requestedTemplate) return;
      await update(snapshotData(data, members?.[currentTemplate]));
      if (disposed || dirty) return;
      if (requestedShow && currentStep !== requestedStep) {
        const goto = requestedStep;
        if (currentStep === undefined) setOnAir(true);
        try {
          await send('playAction', { goto });
          currentStep = goto;
        } finally {
          if (currentStep === undefined) setOnAir(false);
        }
      }
    }

    async function runLanes() {
      // An explicit lane owns its state. Never let a data dictionary Take a
      // different state. Supply data to Take itself to avoid a second transition.
      const { slots } = snapshotData(data);
      const staged = {};
      const snapshot = graphic.getPlayoutSnapshot?.();
      // Release blockers first when one host callback switches mutually exclusive lanes.
      const leaving = ({ slotId }) => selections.get(slotId) === 0;
      const ordered = [...lanes.filter(leaving), ...lanes.filter((lane) => !leaving(lane))];
      for (const { slotId, states } of ordered) {
        if (disposed || dirty) return;
        const choice = selections.get(slotId);
        const previous = activeLanes.get(slotId);
        const stateId = autoTake
          ? initialData.slots?.[slotId]?.stateId
          : choice === undefined
            ? snapshot?.slots?.[slotId]?.current?.stateId
            : states[choice - 1];
        const slot = slots?.[slotId];
        const fields = !slot?.stateId || slot.stateId === stateId ? slot?.data : undefined;
        const stamp = JSON.stringify(fields);
        let command;
        if (autoTake) {
          if (stateId && fields) staged[slotId] = { data: fields };
        } else if (choice !== undefined && choice !== previous?.choice && (choice || previous)) {
          command =
            choice === 0
              ? { id: 'transition.out', payload: { slotId } }
              : {
                  id: 'transition.take',
                  payload: { slotId, stateId, ...(fields && { data: fields }) },
                };
        } else if (stateId && fields && stamp !== previous?.stamp) {
          command = {
            id: 'transition.patch',
            payload: { slotId, stateId, data: fields },
          };
        }
        if (command) {
          try {
            await send('customAction', command);
          } catch (error) {
            // A rejected Take belongs to this lane only. Never retry it implicitly
            // when some other lane receives data, or fire its pulse on the old state.
            if (selections.get(slotId) === choice) {
              if (command.id !== 'transition.patch') selections.delete(slotId);
              triggers = triggers.filter((action) => action.slotId !== slotId);
            }
            report(error);
            continue;
          }
        }
        activeLanes.set(slotId, { choice, stamp });
      }
      if (autoTake) {
        if (Object.keys(staged).length) await update({ slots: staged });
        if (disposed || dirty || !autoTake) return;
        autoTake = false;
        await send('playAction', { goto: 0 });
      }
    }

    async function fire(action) {
      if (action.templateIndex !== undefined && action.templateIndex !== currentTemplate) return;
      if (action.slotId) {
        const snapshot = graphic.getPlayoutSnapshot?.();
        if (
          selections.get(action.slotId) === 0 ||
          (snapshot && !snapshot.slots?.[action.slotId]?.current)
        )
          return;
        await send('customAction', {
          id: 'template.action',
          payload: { slotId: action.slotId, actionId: action.id },
        });
      } else if (currentStep !== undefined) {
        await send('customAction', { id: action.id, payload: {} });
      }
    }

    // Levels coalesce while a transition is busy. Pulses are edges and must
    // survive a falling pin, but never cross into a newly selected graphic.
    async function drain() {
      if (busy) return;
      busy = true;
      try {
        while (!disposed && dirty) {
          dirty = false;
          try {
            if (lanes.length) await runLanes();
            else await runTemplate();
            while (!disposed && !dirty && triggers.length)
              await fire(triggers.shift()).catch(report);
          } catch (error) {
            triggers = [];
            report(error);
          }
        }
      } finally {
        busy = false;
      }
    }
    return { receive, drain, setOnAir };
  }

  let graphic;
  let loaded = false,
    failed = false,
    disposed = false;
  const controls = playback && playbackController();
  let pending = {};
  let queue = Promise.resolve();
  const unsubscribe = window.nodos.onData((values) => {
    if (failed || disposed) return;
    try {
      // A host may wait for onData to return before drawing the next animation frame.
      if (controls) {
        controls.receive(values);
        return;
      }
      const data = snapshotData(values);
      if (!Object.keys(data).length) return;
      if (loaded) {
        queue = queue.then(() => (failed || disposed ? undefined : update(data))).catch(report);
        return queue;
      }
      Object.assign(pending, data);
    } catch (error) {
      report(error);
    }
  });
  return {
    start(target, load, play) {
      graphic = target;
      queue = (async () => {
        await load();
        if (disposed) return false;
        loaded = true;
        if (controls) {
          controls.setOnAir(false);
          await controls.drain();
          return !disposed;
        }
        await update(pending);
        pending = {};
        if (disposed) return false;
        await play?.();
        return true;
      })().catch((error) => {
        failed = true;
        report(error);
        return false;
      });
      return queue;
    },
    dispose() {
      disposed = true;
      if (typeof unsubscribe === 'function') unsubscribe();
      for (const target of targets.values()) target.remove();
      targets.clear();
    },
  };
}
