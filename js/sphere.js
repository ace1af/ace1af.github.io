// Sfera cromata "liquida" che reagisce all'audio (Three.js).
import * as THREE from 'three';

const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
uniform float uTime; uniform float uBass; uniform float uMid; uniform float uHigh; uniform float uSeed; uniform float uBoom; uniform float uVib;
float disp(vec3 p){
  float t=uTime;
  // BASSI: rigonfiamenti larghi e morbidi (bassa frequenza = forme tonde)
  // (uBass qui è solo il TRANSIENTE del sub, uBoom lo scoppio: a riposo la forma torna calma)
  float n=snoise(p*0.75+vec3(uSeed,t*0.16,t*0.11))*(0.18+uBass*0.12+uBoom*0.10);
  n+=uBoom*0.10*(0.6+0.4*snoise(p*0.5+vec3(t*0.05)));
  // MEDI: pieghe radiali tipo metallo fuso (come nella bozza)
  float ang=atan(p.z,p.x);
  float fold=sin(ang*5.0+p.y*2.2+t*0.7+snoise(p*0.7+vec3(t*0.08))*2.4);
  n+=fold*(0.06+uMid*0.10)*(1.0-p.y*p.y);
  n+=snoise(p*2.2+vec3(t*0.4))*(0.02+uMid*0.03);
  // ALTI: aculei. Rumore ad alta frequenza "affilato" con una potenza:
  // restano solo i picchi, che diventano punte sottili.
  float sp=max(0.0,snoise(p*3.6+vec3(t*0.5,uSeed,-t*0.4)));
  float sp2=max(0.0,snoise(p*6.5+vec3(-t*0.9,t*0.6,uSeed)));
  n+=(pow(sp,6.0)*1.6+pow(sp2,8.0)*0.9)*uHigh;
  // SCOPPIO: onda d'urto che vibra sulla superficie quando entra il basso
  float ring=sin(dot(p,vec3(0.6,0.8,0.0))*18.0-uVib*1.0)*0.5+sin(dot(p,vec3(-0.7,0.1,0.7))*15.0+uVib*1.2)*0.5;
  n+=ring*uBoom*0.045;
  return n;
}
vec3 dpos(vec3 p){ vec3 d=normalize(p); return d*(1.0+disp(d)); }
`;

function buildEnv(renderer) {
  // Ambiente in bianco e nero per riflessi cromati da studio fotografico.
  const scene = new THREE.Scene();
  const bg = new THREE.Mesh(
    new THREE.SphereGeometry(20, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {},
      vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: 'varying vec3 vP; void main(){ float y=normalize(vP).y; float h=smoothstep(-0.08,0.22,y); vec3 c=mix(vec3(0.015),vec3(0.75),h); c*=1.0-0.55*smoothstep(0.55,0.95,y); c+=vec3(0.25)*smoothstep(-0.5,-0.9,y); gl_FragColor=vec4(c,1.0);}',
    })
  );
  scene.add(bg);
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const panels = [
    [0, 9, 0, 14, 3, -Math.PI / 2, 0],
    [-10, 2, 4, 3, 10, 0, Math.PI / 2],
    [10, 1, -3, 2, 12, 0, -Math.PI / 2],
    [3, 4, 10, 8, 1.2, 0, Math.PI],
    [-4, -3, -10, 10, 0.6, 0, 0],
  ];
  for (const [x, y, z, w, h, rx, ry] of panels) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), white);
    m.position.set(x, y, z); m.rotation.set(rx, ry, 0);
    m.lookAt(0, 0, 0);
    scene.add(m);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(scene, 0.02);
  pmrem.dispose();
  return rt.texture;
}

export class LiquidSphere {
  constructor(canvas, { seed = 0, detail = 160, scale = 1, dark = false } = {}) {
    this.canvas = canvas;
    this.levels = { bass: 0, mid: 0, high: 0 };
    this.pointer = { x: 0, y: 0 };
    this.scale = scale;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = dark ? 1.15 : 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.environment = buildEnv(renderer);
    this.scene = scene;
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    this.camera.position.set(0, 0, 6);

    this.uniforms = {
      uTime: { value: 0 }, uBass: { value: 0 }, uMid: { value: 0 }, uHigh: { value: 0 }, uSeed: { value: seed }, uBoom: { value: 0 }, uVib: { value: 0 },
    };
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, metalness: 1, roughness: 0.035, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.25,
    });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + NOISE)
        .replace('#include <beginnormal_vertex>', `
          vec3 p0 = dpos(position);
          vec3 nrm = normalize(position);
          vec3 tg = normalize(abs(nrm.y) > 0.99 ? cross(nrm, vec3(1.0,0.0,0.0)) : cross(nrm, vec3(0.0,1.0,0.0)));
          vec3 bt = normalize(cross(nrm, tg));
          float e = 0.006;
          vec3 p1 = dpos(nrm + tg * e);
          vec3 p2 = dpos(nrm + bt * e);
          vec3 objectNormal = normalize(cross(p1 - p0, p2 - p0));
          if (dot(objectNormal, nrm) < 0.0) objectNormal = -objectNormal;
          #ifdef USE_TANGENT
            vec3 objectTangent = vec3( tangent.xyz );
          #endif
        `)
        .replace('#include <begin_vertex>', 'vec3 transformed = p0;');
    };
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, detail, detail), mat);
    scene.add(this.mesh);

    this.boom = 0; this.size = 0.9; this.vel = 0;
    this.clock = new THREE.Clock();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.visible = true;
    new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; }).observe(canvas);
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // tieni la sfera intera anche su schermi stretti
    const z = 7.6; this.camera.position.z = w / h < 0.8 ? z * 0.8 / (w / h) : z;
    this.camera.updateProjectionMatrix();
  }

  setLevels(l) { this.levels = l; }

  setTheme(dark) { this.renderer.toneMappingExposure = dark ? 1.25 : 1.0; }

  render() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (!this.visible) return;
    const { bass, mid, high } = this.levels;
    const u = this.uniforms;
    // il tempo accelera con l'energia: il liquido "corre" sul beat
    u.uTime.value += dt * (0.6 + bass * 1.6 + mid * 0.8);
    u.uBass.value += (bass - u.uBass.value) * (bass > u.uBass.value ? 0.5 : 0.12);
    u.uMid.value += (mid - u.uMid.value) * 0.3;
    // gli aculei scattano fuori subito e rientrano più lentamente
    u.uHigh.value += (high - u.uHigh.value) * (high > u.uHigh.value ? 0.6 : 0.15);
    // SCOPPIO: a ogni colpo di basso la sfera viene "lanciata" verso una taglia più grande
    // da una molla poco smorzata, quindi si gonfia, supera il bersaglio e vibra tornando giù.
    const kick = this.levels.kick || 0;
    if (kick > 0) { this.boom = Math.max(this.boom, kick); this.vel += kick * 3.2; }
    this.boom *= Math.exp(-dt * 4.5);
    // a riposo torna sempre alla taglia base: si gonfia solo per i colpi
    const target = 0.86 + u.uBass.value * 0.05;
    this.vel += ((target - this.size) * 160 - this.vel * 9) * dt;
    this.size += this.vel * dt;
    u.uBoom.value = this.boom;
    u.uVib.value += dt * 70;
    this.mesh.scale.setScalar(this.scale * this.size);
    this.mesh.rotation.y += dt * (0.12 + mid * 0.4);
    this.mesh.rotation.x += ((this.pointer.y * 0.35) - this.mesh.rotation.x) * 0.04;
    this.mesh.rotation.z += ((-this.pointer.x * 0.25) - this.mesh.rotation.z) * 0.04;
    this.renderer.render(this.scene, this.camera);
  }
}
