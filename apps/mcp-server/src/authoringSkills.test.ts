import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { createAuthoringSkillCatalog, loadAuthoringSkills } from './authoringSkills';

it('catalogs every shipped skill file with its exact digest and size', async () => {
  const catalog = await loadAuthoringSkills();
  const archive = await JSZip.loadAsync(
    await readFile(new URL('../../../skills/ograf-authoring/ograf-authoring.zip', import.meta.url)),
  );
  const manifest = await Promise.all(
    Object.values(archive.files)
      .filter((file) => !file.dir)
      .map(async (file) => {
        const bytes = await file.async('nodebuffer');
        return {
          uri: `skill://${file.name}`,
          digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
          size: bytes.length,
        };
      }),
  );

  expect(catalog.entries).toEqual([
    expect.objectContaining({
      uri: 'skill://ograf-authoring/SKILL.md',
      frontmatter: {
        name: 'ograf-authoring',
        description: expect.any(String),
      },
      resources: expect.arrayContaining(manifest),
    }),
  ]);
  expect(catalog.entries[0]?.resources).toHaveLength(manifest.length);
});

async function skillArchive(files: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  const archive = new JSZip();
  archive.file(
    'ograf-authoring/SKILL.md',
    '---\nname: ograf-authoring\ndescription: Test skill.\n---\n\nTest instructions.\n',
  );
  for (const [path, content] of Object.entries(files)) archive.file(path, content);
  return archive.generateAsync({ type: 'uint8array' });
}

it('rejects skill text exceeding the Claude connector file and bundle limits', async () => {
  await expect(
    createAuthoringSkillCatalog(
      await skillArchive({ 'ograf-authoring/large.md': 'x'.repeat(100_001) }),
    ),
  ).rejects.toThrow('100 KB Claude connector limit');
  await expect(
    createAuthoringSkillCatalog(
      await skillArchive(
        Object.fromEntries(
          Array.from({ length: 4 }, (_, index) => [
            `ograf-authoring/reference-${index}.md`,
            'x'.repeat(100_000),
          ]),
        ),
      ),
    ),
  ).rejects.toThrow('400 KB Claude connector limit');
});

it.each([
  ['ograf-authoring/../unexpected.md', 'outside its directory'],
  ['ograf-authoring/other.zip', 'Unsupported file'],
  ['ograf-authoring/binary.md', 'must be UTF-8 text'],
])('rejects an invalid entry at %s', async (path, problem) => {
  const bytes = await skillArchive({ [path]: Uint8Array.of(0xff) });
  await expect(createAuthoringSkillCatalog(bytes)).rejects.toThrow(problem);
});
