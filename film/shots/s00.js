// Reference shot: shows the contract and the look. Not in the film.
import { THREE, PAL, mat, tex, spot, beam, particles, sky, text3D, boxUV, RoundedBoxGeometry, instanced, rng, smooth, ease, lerp, shake } from '../engine/lib.js';
export const duration = 4;
export const captions = [{ text: 'START BUILDING FOR THE *KINGDOM*', at: .6, out: 3.8, style: 'line' }];
export async function create({ env }) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#050506'); scene.fog = new THREE.FogExp2('#070608', .035); scene.environment = env('studio'); scene.environmentIntensity = .55;
  const camera = new THREE.PerspectiveCamera(32, 16 / 9, .1, 200);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), mat.marble({}, 14)); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const block = new THREE.Mesh(boxUV(new RoundedBoxGeometry(2.4, 1.5, 1.8, 4, .06), .4), mat.rock()); block.position.y = .75; block.castShadow = block.receiveShadow = true; scene.add(block);
  const title = new THREE.Mesh(text3D('KINGDOM', { size: .9, depth: .3, bevel: .025 }), mat.gold()); title.position.set(0, 2.1, 0); title.castShadow = true; scene.add(title);
  scene.add(spot({ pos: [5, 9, 6], target: [0, 1, 0], intensity: 700, angle: .42 })); const b = beam({ pos: [5, 9, 6], target: [0, 0, 0], radius: 3, intensity: .16 }); scene.add(b);
  scene.add(particles({ count: 900, box: [14, 7, 14], center: [0, 3, 0], size: .022, intensity: 1.6 }));
  const post = { bloom: .6 };
  return { scene, camera, post, update(t) { const k = t / duration; camera.position.set(lerp(-3.5, 2.5, ease.inOutQuad(k)), 1.7, 9 - k); camera.lookAt(0, 1.5, 0); shake(camera, t, .02); b.material.uniforms.uT.value = t; return { fade: 1 - smooth(t, 0, .4), dof: { focus: camera.position.length() - .4, range: 6, max: 9 } }; } };
}
