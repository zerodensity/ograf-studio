import streamDeck, { SingletonAction } from '@elgato/streamdeck';
import { defaultStudioPort, runTransport } from './playout.mjs';

const pendingPorts = new Set();

class TransportKey extends SingletonAction {
  constructor(action) {
    super();
    this.manifestId = `com.zerodensity.ograf-studio.${action}`;
    this.transport = action;
  }

  async onKeyDown(event) {
    const port = event.payload.settings.port ?? defaultStudioPort;
    if (pendingPorts.has(port)) {
      streamDeck.logger.warn('A previous cue is awaiting Studio confirmation.');
      await event.action.showAlert();
      return;
    }
    pendingPorts.add(port);
    try {
      await runTransport(this.transport, port);
      await event.action.showOk();
    } catch (error) {
      streamDeck.logger.warn(error instanceof Error ? error.message : String(error));
      await event.action.showAlert();
    } finally {
      pendingPorts.delete(port);
    }
  }
}

for (const action of ['next', 'previous', 'out']) {
  streamDeck.actions.registerAction(new TransportKey(action));
}
// Stream Deck versions before 7.1 require legacy settings events.
streamDeck.settings.useLegacySettingsBehavior = true;
streamDeck.connect();
