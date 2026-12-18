// Copied from Marketerp/files/app/landing/scene.ts by scripts/sync-kit.mjs. Do not edit; change the source and re-run npm run kit:sync.
import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";

const vertexShader = `
  varying vec3 eye, n;
  varying vec2 coords;
  void main() {
    vec4 p = modelViewMatrix * vec4(position, 1.);
    eye = -p.xyz;
    n = normalize(normalMatrix * normal);
    coords = uv;
    gl_Position = projectionMatrix * p;
  }
`;

// Shade the broad faces separately from the polished edges and travelling filaments.
const fragmentShader = `
  varying vec3 eye, n;
  varying vec2 coords;
  uniform float time, band, line, globe, flight;
  uniform sampler2D ao;
  void main() {
    vec3 normal = normalize(n);
    float facing = abs(dot(normal, normalize(eye)));
    float edge = pow(1. - facing, 2.);
    float light = max(.0, dot(normal, normalize(vec3(.65,.8,.3))));
    float phase = band*1.718 + time*.38;
    float glint = pow(max(0.,sin(phase - eye.z*2.8 + eye.y*3.)), 9.);
    vec3 color;
    if (globe > .5) {
      float inside = smoothstep(.76,.9,abs(dot(normal,normalize(vec3(.68,.74,.06)))));
      color = mix(vec3(.012,.001,.018),vec3(.29,.055,.19),light*.72 + facing*.28);
      color += vec3(.79,.035,.33)*inside*(.5+glint*.5);
      color += vec3(.055,.006,.04)*edge;
    } else {
      float ambient = .26 + .74 * texture2D(ao,coords).r;
      float v = .13 + .5*facing + .36*light + .31*edge;
      color = vec3(.37,.062,.28)*ambient*v;
      color += vec3(.13,.008,.08)*edge;
      float shine = pow(max(0.,cos(phase*2. + eye.z*1.45 + eye.y*1.55)), 5.);
      if(line > .5) {
        color = mix(vec3(.28,.016,.17),vec3(1.,.27,.72),shine);
        color += vec3(.3,.73,.38)*smoothstep(.65,.93,shine);
      } else {
        color += vec3(.07,.003,.04)*shine;
      }
      color *= 1. - smoothstep(3.5+flight*8.,5.35+flight*18.,eye.z);
    }
    gl_FragColor = vec4(color,1.);
  }
`;

export function mountScene(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!context) return;
  const renderer = new T.WebGLRenderer({canvas, context, alpha:true, antialias:true});
  renderer.setClearColor(0, 0);
  const draco = new DRACOLoader().setDecoderPath("/scene/").setWorkerLimit(2);
  const loader = new GLTFLoader().setDRACOLoader(draco);
  const clock = {value:0};
  const flight = {value:0};
  const field = new T.Scene();
  const sphere = new T.Scene();
  const orbit = new T.PerspectiveCamera(39, 1, .01, 100);
  orbit.position.z = 2.66;
  let lens: T.PerspectiveCamera, rig: T.Object3D;
  let cameraMotion: T.AnimationMixer, spin: T.AnimationMixer;
  let disposed = false, ready = false, last = 0, travel = 0;
  let mx = 0, my = 0, scroll = 0;
  const assets = new Set<T.Material | T.Texture | T.BufferGeometry>();
  function shade(root: T.Object3D, globe: boolean) {
    let i = 0;
    root.traverse(obj => {
      if (!(obj instanceof T.Mesh)) return;
      assets.add(obj.geometry);
      assets.add(obj.material);
      const map = obj.material.map;
      if (map) assets.add(map);
      const name = obj.name;
      if (!globe && !/^(path[A-G]|circle[A-G]|light)/.test(name)) {
        obj.visible = false;
        return;
      }
      obj.material = new T.ShaderMaterial({
        side: T.DoubleSide, vertexShader, fragmentShader,
        uniforms: {
          time:clock, flight, band:{value:i++}, ao:{value:map ?? null},
          line:{value:Number(name.startsWith("light"))}, globe:{value:Number(globe)},
        }
      });
      assets.add(obj.material);
    });
  }

  const release = () => assets.forEach(asset => asset.dispose());
  async function load() {
    const [core, bands, orb] = await Promise.all(["core","bands","orbit"].map(async name => {
      const model = await loader.loadAsync("/scene/" + name + ".glb");
      shade(model.scene,name === "orbit");
      if (disposed) release();
      return model;
    }));
    if (disposed) return;
    field.add(core.scene,bands.scene);
    lens = core.cameras[0] as T.PerspectiveCamera;
    lens.fov = 11.133;
    rig = core.scene.getObjectByName("CAM")!;
    cameraMotion = new T.AnimationMixer(core.scene);
    cameraMotion.clipAction(core.animations[0]).play();
    sphere.add(orb.scene);
    spin = new T.AnimationMixer(orb.scene);
    spin.clipAction(orb.animations[0]).play();
    ready = true;
    resize();
  }
  function resize(){
    if (!ready) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5, Math.sqrt(2200000 / (w*h))));
    renderer.setSize(w,h,false);
    lens.aspect = orbit.aspect = w/h;
    orbit.position.z = Math.max(2.66, 1.6 / orbit.aspect);
    lens.updateProjectionMatrix();
    orbit.updateProjectionMatrix();
  }
  load().catch(() => { if (!disposed) canvas.hidden = true; });
  window.addEventListener("resize",resize);
  canvas.addEventListener("webglcontextlost", lost);
  function lost(){ canvas.hidden = true; }
  return {
    draw(now: number, lower: boolean, x: number, y: number, progress: number, held: boolean) {
      if (!ready || canvas.hidden) return;
      const dt = Math.min(.065,(now-last)/1000);
      last = now;
      clock.value += dt;
      const ease = 1-Math.exp(-dt*4);
      mx += (x-mx)*ease;
      my += (y-my)*ease;
      scroll += (progress-scroll)*ease;
      if (lower) {
        sphere.rotation.set(.16+my*.11, -.39 + mx*.17 + scroll*.22, -.86 + scroll*.23);
        spin.update(dt*.65);
        renderer.render(sphere,orbit);
      } else {
        travel = held ? Math.min(travel+dt*1.3, 10.9) : travel*Math.exp(-dt*4);
        flight.value = Math.min(travel*.75, 1);
        cameraMotion.setTime(travel);
        rig.position.set(-scroll*.05,-scroll,0);
        rig.rotation.set(my*.021, mx*.022-scroll*.15,0);
        renderer.render(field,lens);
      }
      if (!canvas.dataset.ready) canvas.dataset.ready = "true";
    },
    destroy() {
      disposed = true;
      window.removeEventListener("resize",resize);
      canvas.removeEventListener("webglcontextlost",lost);
      draco.dispose();
      release();
      renderer.dispose();
    }
  };
}
