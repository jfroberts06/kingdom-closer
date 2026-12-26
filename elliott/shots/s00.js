// Reference: brand kit test. Not in the film.
import { THREE, mat, spot, beam, particles, lerp, ease, shake, smooth } from '../engine/lib.js';
import { BR, bmat, loadBrand, brand3D, facetStar, lionRelief, soldier, starShape } from '../engine/brand.js';
export const duration = 4;
export const captions = [{ text: 'WE WERE TOLD THE TASK WAS *IMPOSSIBLE*', at: .3, out: 3.8 }];
export async function create({ env }) { await loadBrand();
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#08090b'); scene.fog = new THREE.FogExp2('#0a0b0e', .02); scene.environment = env('iron'); scene.environmentIntensity = .7;
  const camera = new THREE.PerspectiveCamera(30, 16 / 9, .1, 200), M = (g, m, p = [0, 0, 0], s = 1) => { const x = new THREE.Mesh(g, m); x.position.set(...p); x.scale.setScalar(s); x.castShadow = x.receiveShadow = true; scene.add(x); return x; };
  const floor = M(new THREE.PlaneGeometry(80, 80), bmat.concrete({ color: '#3a3b3e', roughness: .7 }, 12)); floor.rotation.x = -Math.PI / 2;
  const W = bmat.white(), O = bmat.orange(), L = [0, 3.35, -2]; for (const [p, m] of [['elliott', W], ['army', W], ['reg', W]]) M(brand3D('army', p), m, L, .62); M(brand3D('army', 'star'), O, L, .62);
  const st = M(facetStar(.8), O, [3.6, 1.1, 0]); const li = lionRelief({ mane: bmat.iron(), light: bmat.copper(), face: bmat.white() }); li.scale.setScalar(2.1); li.position.set(-3.6, 1.15, 0); scene.add(li);
  for (const [i, x] of [[0, -.9], [1, .3], [2, 1.5]]) { const s = M(await soldier(i), bmat.cloth(), [x, 0, .5]); s.rotation.y = i === 1 ? Math.PI : .35; }
  scene.add(spot({ color: '#eef2ff', pos: [5, 9, 7], target: [0, 1, 0], intensity: 900, angle: .5 })); const k = new THREE.PointLight(BR.ember, 60); k.position.set(-4, 2.5, -3); scene.add(k);
  return { scene, camera, post: { bloom: .5 }, update(t) { if (t < 2) { camera.position.set(-.6, 1.5, 4.6); camera.lookAt(.3, 1.0, .5); } else { camera.position.set(lerp(-1.5, 1.5, t / 4), 1.9, 9.5); camera.lookAt(0, 1.9, 0); } st.rotation.y = Math.sin(t) * .5; return {}; } }; }
