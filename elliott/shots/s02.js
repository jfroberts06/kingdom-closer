// s02 THE WALL. The caption's sentence is finished by the building itself: IMPOSSIBLE, nine metres tall, cast in raw concrete. One man in front of it. The set lives in s02_wall.js and is broken in s03.
import { THREE, shake, lerp, smooth, clamp } from '../engine/lib.js';
import { layout, wallGeo, wallMat, wallUniforms, stageSet, pose, aim, fract } from './s02_wall.js';
export const duration = 4;
export const captions = [{ text: 'WE WERE TOLD THE TASK WAS', at: .3, style: 'line', size: 58, y: .118 }];
export const KEY = 26000;
export async function create({ env, engine, W, H }) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#0c0f13'); scene.fog = new THREE.FogExp2('#141a21', .0125);
  const camera = new THREE.PerspectiveCamera(44, W / H, .1, 220), L = await layout(H > W * 1.5), U = wallUniforms(L, null), m = wallMat(L, U, env('iron')), g = wallGeo(L);
  for (const k of ['inner', 'outer']) { const x = new THREE.Mesh(g[k], m); x.receiveShadow = true; x.castShadow = k === 'inner'; scene.add(x); }
  const S = await stageSet({ scene, camera, engine, env, W, H, L });
  return { scene, camera, post: { bloom: .45, bloomThreshold: 1, vignette: .5, contrast: 1.08, saturation: .96 }, update(t) { const b = fract(t * 2 + 1e-4), hit = Math.exp(-b * 4);
    aim(camera, pose(t, L)); shake(camera, t, .05, .8); camera.position.y -= hit * .03; camera.rotation.x += .0035 * Math.exp(-b * 5) * Math.sin(b * 22 + 1.2);
    S.key.intensity = KEY * (.92 + .2 * hit); S.rim.value = .55 + .15 * hit; S.windT.value = S.hz.uT.value = S.fu.uTm.value = t; S.hz.uK.value = .95 + .3 * hit; S.reflect(); return {}; } }; }
