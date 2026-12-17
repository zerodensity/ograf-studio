import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';

// Stable, synthetic profile and device IDs. Never copy an operator's local profile.
const devices = {
  7: {
    model: '20GBD9901',
    name: 'OGraf Studio - Stream Deck +',
    appVersion: '7.1.0.0',
    profile: '36a63695-a289-450d-bc48-eae3d4942d79',
    device: '1bd3d090-1a22-4a36-99d3-3292143b2ed0',
    base: 'cc6cd93b-6cf5-4ece-a096-55ed3e151b37',
    sets: '5c9ddd7a-6c5f-471c-b0e4-0f155d25fa58',
    single: 'fcf29403-8861-42db-879b-b04aa473678a',
  },
  13: {
    model: '20GBX9901',
    name: 'OGraf Studio - Stream Deck + XL',
    appVersion: '7.3.0.0',
    profile: '8ab5723e-2994-464f-b681-5e6b064539cb',
    device: 'a35938cf-5e04-450c-a133-a7ab968c75b1',
    base: 'e037afaf-4161-41d5-823c-51244a8f2272',
    sets: '88b02857-dc76-4008-99e5-be7259851f33',
    single: 'dd0ecb4a-698e-48ef-b303-c234010afe04',
  },
};

function keypad(manifest, rows) {
  const actions = {};
  rows.forEach((keys, row) => {
    keys.forEach((key, column) => {
      const action = manifest.Actions.find(({ UUID }) => UUID === manifest.UUID + '.' + key);
      if (!action) throw new Error('Unknown OGraf profile action: ' + key);
      actions[`${column},${row}`] = {
        ActionID: randomUUID(),
        LinkedTitle: true,
        Name: action.Name,
        Plugin: { Name: manifest.Name, UUID: manifest.UUID, Version: manifest.Version },
        Resources: null,
        Settings: {},
        State: 0,
        // Inherit titles, colors and dynamic imagery from the plugin.
        States: [{}],
        UUID: action.UUID,
      };
    });
  });
  return actions;
}

export async function writeProfiles(plugin, manifest) {
  await mkdir(join(plugin, 'profiles'), { recursive: true });
  for (const { DeviceType, Name } of manifest.Profiles) {
    const layout = devices[DeviceType];
    if (!layout) throw new Error('No OGraf layout for Stream Deck device type ' + DeviceType);
    const zip = new JSZip();
    zip.file(
      'package.json',
      JSON.stringify({
        AppVersion: layout.appVersion,
        DeviceModel: layout.model,
        DeviceSettings: null,
        FormatVersion: 1,
        OSType: 'Windows',
        OSVersion: '10.0.19045',
        RequiredPlugins: [manifest.UUID],
      }),
    );
    const root = zip.folder(`Profiles/${layout.profile.toUpperCase()}.sdProfile`);
    // Stream Deck V3 stores shared controls on a separate base page.
    root.file(
      'manifest.json',
      JSON.stringify({
        Device: { Model: layout.model, UUID: layout.device },
        Name: layout.name,
        Pages: {
          Current: '00000000-0000-0000-0000-000000000000',
          Default: layout.base,
          Pages: [layout.sets, layout.single],
        },
        Version: '3.0',
      }),
    );
    const page = (id, name, actions) => {
      const folder = root.folder('Profiles/' + id.toUpperCase());
      folder.file(
        'manifest.json',
        JSON.stringify({
          Controllers: [
            { Type: 'Keypad', Actions: actions },
            { Type: 'Encoder', Actions: null },
          ],
          Icon: '',
          Name: name,
        }),
      );
    };
    page(layout.base, '', null);
    page(
      layout.sets,
      'Template sets',
      keypad(manifest, [
        ['browse-choice', 'browse-choice', 'browse-choice', 'browse-choice'],
        ['browse-page', 'browse-back', 'take-template', 'take-lane-out'],
      ]),
    );
    page(layout.single, 'Single template', keypad(manifest, [['previous', 'next', 'out']]));
    const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    await writeFile(join(plugin, Name + '.streamDeckProfile'), bytes);
  }
}
