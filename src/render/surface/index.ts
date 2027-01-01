/**
 * Surface shaders: the road and everything bolted to it. The track renderer (track/trackMesh.ts)
 * builds the meshes and owns the objects; this folder gives them their materials.
 *
 *   createSurfaceKit(theme, palette, quality)      road, roadBranch, body, neon, glass, decal, pads;
 *                                                  kit.update(time, dt) once per frame, kit.dispose()
 *   createSurfaceItemBoxes, createStartLine        small things the kit's context is enough to build
 *   createHazardMaterial                           instanced surfaces for lamps, sweepers, gates, geysers
 *   cornerAhead                                    the corner warning the road builder writes per vertex
 */
export { GLOW_GAIN, REST_TIME, createSurfaceContext, type SurfaceContext, type SurfaceOptions } from './context';
export { WARN_TIME, createHazardMaterial, lampLit, ventLevel, type HazardSurface } from './hazards';
export { BOX_APPEAR, BOX_HOVER, BOX_POP, createItemBoxGeometry, createItemBoxMaterial, createSurfaceItemBoxes, frameBasis, stepShown, type BoxWorld, type SurfaceItemBoxes } from './itemBoxes';
export { createSurfaceKit, type SurfaceKit } from './kit';
export { createNoiseTexture, generateNoisePixels } from './noise';
export { createPadMaterial } from './pads';
export { createRoadMaterials, type RoadMaterials } from './road';
export { CORNER_FULL, CORNER_LOOK_FROM, CORNER_LOOK_TO, cornerAhead } from './roadContext';
export { createStartLine, gridLength, type StartLine, type StartLineOptions } from './startLine';
export { createStructureMaterials, type StructureMaterials } from './structure';
export { SURFACE_TIERS, TIME_WRAP, surfaceDefines, surfaceTier, themeIndex, wrapTime, type SurfaceLevel, type SurfaceTier } from './tiers';
