/**
 * Surface shaders: the road and everything bolted to it.
 *
 * The quick way in is createSurfaceTrackVisual(track, palette, quality, options): the whole track
 * with the new materials, the same shape as track/trackMesh.ts's createTrackVisual.
 *
 * The pieces, for a renderer that builds its own meshes:
 *   createSurfaceKit(theme, palette, quality)      road, roadBranch, body, neon, glass, decal, pads;
 *                                                  kit.update(time, dt) once per frame, kit.dispose()
 *   toSurfaceGeometry / buildRoadContext           the optional extra vertex attributes
 *   createSurfaceItemBoxes, createSurfaceHazards, createStartLine
 */
export { GLOW_GAIN, createSurfaceContext, type SurfaceContext, type SurfaceOptions } from './context';
export { createSurfaceHazards, lampLit, ventLevel, WARN_TIME, type SurfaceHazards } from './hazards';
export { BOX_APPEAR, BOX_HOVER, BOX_POP, createItemBoxGeometry, createItemBoxMaterial, createSurfaceItemBoxes, stepShown, type BoxWorld, type SurfaceItemBoxes } from './itemBoxes';
export { createSurfaceKit, type SurfaceKit } from './kit';
export { createNoiseTexture, generateNoisePixels } from './noise';
export { createPadMaterial } from './pads';
export { createRoadMaterials, type RoadMaterials } from './road';
export { buildRoadContext, cornerAhead, roadRows, type RoadContext } from './roadContext';
export { createStartLine, gridLength, type StartLine } from './startLine';
export { createStructureMaterials, type StructureMaterials } from './structure';
export { SURFACE_TIERS, TIME_WRAP, surfaceDefines, surfaceTier, themeIndex, wrapTime, type SurfaceLevel, type SurfaceTier } from './tiers';
export { createSurfaceTrackVisual, toSurfaceGeometry, type SurfaceMeshKind, type SurfaceTrackVisual } from './trackVisual';
