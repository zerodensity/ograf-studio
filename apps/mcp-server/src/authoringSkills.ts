import { readFile } from 'node:fs/promises';
import {
  memorySkillFiles,
  SkillsExtension,
  type SkillCatalog,
} from '@modelcontextprotocol/server/ext/skills';
import JSZip from 'jszip';
import limits from './authoringSkillLimits.json' with { type: 'json' };

const sourceArchive = new URL(
  '../../../skills/ograf-authoring/ograf-authoring.zip',
  import.meta.url,
);
const skillName = 'ograf-authoring';
const skillRoot = `${skillName}/`;
const { maxConnectorFileBytes, maxConnectorSkillBytes } = limits;

/** Use the same packaged bytes for MCP resources and the downloadable skill. */
export async function loadAuthoringSkills(
  archivePath: string | URL = sourceArchive,
): Promise<SkillCatalog> {
  return createAuthoringSkillCatalog(await readFile(archivePath));
}

export async function createAuthoringSkillCatalog(bytes: Uint8Array): Promise<SkillCatalog> {
  const archive = await JSZip.loadAsync(bytes);
  const files: Record<string, Uint8Array> = Object.create(null);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let totalBytes = 0;

  for (const entry of Object.values(archive.files)) {
    if (entry.dir) continue;
    const name = entry.name;
    if (
      !name.startsWith(skillRoot) ||
      name.includes('\\') ||
      (entry.unsafeOriginalName !== undefined && entry.unsafeOriginalName !== name)
    ) {
      throw new Error(`Authoring skill file is outside its directory: ${name}`);
    }
    if (!/\.(md|ya?ml)$/u.test(name)) {
      throw new Error(`Unsupported file in the OGraf authoring skill: ${name}`);
    }
    const fileBytes = await entry.async('uint8array');
    if (fileBytes.byteLength > maxConnectorFileBytes) {
      throw new Error(`Authoring skill file exceeds the 100 KB Claude connector limit: ${name}`);
    }
    totalBytes += fileBytes.byteLength;
    if (totalBytes > maxConnectorSkillBytes) {
      throw new Error('The OGraf authoring skill exceeds the 400 KB Claude connector limit.');
    }
    try {
      decoder.decode(fileBytes);
    } catch {
      throw new Error(`Authoring skill file must be UTF-8 text: ${name}`);
    }
    files[name] = fileBytes;
  }

  const catalog = await SkillsExtension.load(memorySkillFiles(files), { strict: true });
  if (catalog.entries.length !== 1 || catalog.entries[0]?.frontmatter.name !== skillName) {
    throw new Error(`Expected one OGraf authoring skill at ${skillRoot}SKILL.md.`);
  }
  return catalog;
}
