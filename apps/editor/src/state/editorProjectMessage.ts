import { createComponentGraphContext, type Project } from '@ograf-editor/scene-model';
import { componentLibraryFromTemplates } from './componentSetLibrary';
import { useProjectSetStore } from './projectSetStore';

export function editorSetContext() {
  const { projectSet, activeTemplateId } = useProjectSetStore.getState();
  const active = projectSet?.templates.find((template) => template.id === activeTemplateId);
  if (!projectSet || !active) return { componentGraphContext: null };
  return {
    selection: { setId: projectSet.id, templateId: active.id },
    componentGraphContext: createComponentGraphContext(
      active.project.id,
      projectSet.templates.map((template) => template.id),
      projectSet.transitionLogic,
      componentLibraryFromTemplates(projectSet),
    ),
    nodosTextureSlotLabels: projectSet.nodosTextureSlotLabels,
  };
}

export function editorProjectMessage(project: Project) {
  return { type: 'editor.project' as const, project, ...editorSetContext(), reason: 'UI edit' };
}
