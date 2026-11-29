import type { Layer, MediaAsset, Project } from '../types';
import type { RenderFrame, RenderOverlay, Source } from './renderer';
import { resolveCorners, sourceTimeAt, stageRect, stageSize, transformAt } from './timing';

export type SourceResolver = (layer: Layer, asset: MediaAsset, srcTime: number) => { source: Source | null; dynamic: boolean; w: number; h: number };

/**
 * Builds the description of one output frame at timeline time t. Shared by preview and export
 * so both use exactly the same geometry (no perspective drift between preview and file).
 */
export function composeFrame(
  project: Project, assets: Record<string, MediaAsset>, t: number, duration: number,
  W: number, H: number, resolve: SourceResolver,
): RenderFrame {
  const stage = stageSize(project, assets);
  const rect = stageRect(stage, { w: W, h: H }, project.output.fit);
  const aspect = stage.w / stage.h;
  let background: RenderFrame['background'] = null;
  const overlays: RenderOverlay[] = [];
  for (const layer of project.layers) {
    if (layer.type === 'audio' || !layer.visible) continue;
    const asset = assets[layer.assetId];
    if (!asset || !asset.hasVideo) continue;
    const st = sourceTimeAt(layer, asset, t, duration);
    if (st === null) continue;
    const src = resolve(layer, asset, st);
    const key = `${layer.id}:${asset.id}`;
    if (layer.type === 'background') {
      background = { key, source: src.source, dynamic: src.dynamic };
      continue;
    }
    const ts = transformAt(layer, t);
    overlays.push({
      key, source: src.source, dynamic: src.dynamic,
      corners: resolveCorners(ts, aspect),
      opacity: ts.opacity,
      effects: layer.effects,
      srcW: src.w || asset.width, srcH: src.h || asset.height,
    });
  }
  return { width: W, height: H, stage: rect, background, overlays };
}
