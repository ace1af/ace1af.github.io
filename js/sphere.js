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
uniform vec4 uRip[4]; uniform float uRipAmp[4]; uniform float uTwist; uniform vec4 uPtr; uniform float uIntro;
// ONDA D'URTO: parte da un punto della superficie e corre attorno alla sfera
float ripple(vec3 p, vec4 r, float amp){
  if (amp <= 0.0) return 0.0;
  float d = acos(clamp(dot(p, r.xyz), -1.0, 1.0));   // distanza sulla superficie (0..PI)
  float x = d - r.w * 2.4;                              // fronte che avanza
  float env = exp(-r.w * 1.05) * amp;
  return (exp(-x * x * 16.0) * 0.85 + sin(x * 14.0) * exp(-x * x * 4.0) * 0.2) * env;
}
float disp(vec3 p){
  float t=uTime;
  vec3 p0 = p;
  // TORSIONE sui medi: la sfera si avvita attorno all'asse verticale
  float tw = p.y * uTwist; float c = cos(tw), s = sin(tw);
  p = vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
  // BASSI: rigonfiamenti larghi e morbidi (bassa frequenza = forme tonde)
  // (uBass = corpo continuo dell'808, uBoom = colpo: tutti e due toccano la forma solo un po', così resta proporzionata)
  float n=snoise(p*0.75+vec3(uSeed,t*0.16,t*0.11))*(0.2+uBass*0.05+uBoom*0.09);
  n+=uBoom*0.07*(0.6+0.4*snoise(p*0.5+vec3(t*0.05)));
  // MEDI: pieghe radiali tipo metallo fuso (come nella bozza)
  float ang=atan(p.z,p.x);
  float fold=sin(ang*5.0+p.y*2.2+t*0.7+snoise(p*0.7+vec3(t*0.08))*2.4);
  n+=fold*(0.06+uMid*0.16)*(1.0-p.y*p.y);
  n+=snoise(p*2.2+vec3(t*0.4))*(0.02+uMid*0.03);
  // ALTI: aculei. Rumore ad alta frequenza "affilato" con una potenza:
  // restano solo i picchi, che diventano punte sottili.
  float sp=max(0.0,snoise(p*3.6+vec3(t*0.5,uSeed,-t*0.4)));
  float sp2=max(0.0,snoise(p*6.5+vec3(-t*0.9,t*0.6,uSeed)));
  n+=(pow(sp,6.0)*2.3+pow(sp2,8.0)*1.4)*uHigh;
  // SCOPPIO: onda d'urto che vibra sulla superficie quando entra il basso
  float ring=sin(dot(p,vec3(0.6,0.8,0.0))*18.0-uVib*1.0)*0.5+sin(dot(p,vec3(-0.7,0.1,0.7))*15.0+uVib*1.2)*0.5;
  n+=ring*uBoom*0.03;
  // onde d'urto dei colpi
  for (int i = 0; i < 4; i++) n += ripple(p0, uRip[i], uRipAmp[i]);
  // MAGNETE: il liquido si allunga verso il puntatore
  float pull = max(0.0, dot(p0, uPtr.xyz));
  n += pow(pull, 4.0) * uPtr.w * 0.38 + pow(pull, 16.0) * uPtr.w * 0.32;
  // ENTRATA: schegge che esplodono fuori e collassano nella sfera
  if (uIntro > 0.0) {
    float sh = max(0.0, snoise(p0 * 2.6 + vec3(uSeed * 3.1, 1.7, -t * 0.3)));
    n += uIntro * (pow(sh, 2.5) * 3.2 + snoise(p0 * 1.1 + vec3(t * 0.4)) * 0.45);
  }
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
  constructor(canvas, { seed = 0, detail = 160, scale = 1, dark = false, wait = false } = {}) {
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
      uRip: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 1, 9)) }, uRipAmp: { value: [0, 0, 0, 0] },
      uTwist: { value: 0 }, uPtr: { value: new THREE.Vector4(0, 0, 1, 0) },
      uChroma: { value: 0 }, uGlow: { value: 0 }, uIntro: { value: 0 },
    };
    this.rip = 0;           // prossimo posto libero per un'onda
    this.spin = 0;          // spinta di rotazione data dai colpi
    this.ptrAmt = 0;        // forza del magnete del puntatore
    this.lastPtr = { x: 0, y: 0 };
    this.sinceKick = 0;
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, metalness: 1, roughness: 0.035, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.25,
    });
    this.mat = mat;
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
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uChroma; uniform float uGlow; uniform float uTime;')
        .replace('#include <dithering_fragment>', `
          #include <dithering_fragment>
          {
            vec3 vd = normalize(vViewPosition);
            float fr = pow(1.0 - clamp(abs(dot(normal, vd)), 0.0, 1.0), 2.2);
            // OLIO SUL CROMO: colori che scorrono lungo le pieghe, più forti sui bordi
            float hue = dot(normal, vec3(0.45, 0.8, 0.3)) * 1.3 + fr * 1.6 + uTime * 0.12;
            vec3 oil = 0.5 + 0.5 * cos(6.2831 * (hue + vec3(0.0, 0.33, 0.67)));
            float lum = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, oil * (0.3 + lum * 1.15), uChroma * (0.08 + fr * 0.92));
            // ALONE ARANCIONE a ogni colpo
            gl_FragColor.rgb += vec3(1.0, 0.36, 0.12) * uGlow * pow(fr, 0.8) * 2.2;
          }`);
    };
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, detail, detail), mat);
    scene.add(this.mesh);

    this.boom = 0; this.size = 0.9; this.vel = 0; this.baseZ = 7.6; this.pulseT = -1; this.pulseS = 0; this.pulseFrom = 0;
    this.waiting = wait;    // true = resta invisibile finché non parte intro()
    this.introT = -1;
    this.clock = new THREE.Clock();
    this.resize();
    if (wait) this.mesh.scale.setScalar(0.0001);
    renderer.compile(scene, this.camera);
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
    const z = 7.6; this.baseZ = w / h < 0.8 ? z * 0.8 / (w / h) : z;
    this.camera.position.z = this.baseZ;
    this.camera.updateProjectionMatrix();
  }

  setLevels(l) { this.levels = l; }

  setTheme(dark) { this.renderer.toneMappingExposure = dark ? 1.25 : 1.0; }

  // fa partire un'onda d'urto da un punto (di preferenza sul lato che guardi)
  shock(strength) {
    const dir = new THREE.Vector3((Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 1.4, 0.35 + Math.random() * 0.9).normalize();
    dir.applyQuaternion(this.mesh.quaternion.clone().invert());   // da mondo a sfera
    const k = this.rip++ % 4;
    this.uniforms.uRip.value[k].set(dir.x, dir.y, dir.z, 0);
    this.uniforms.uRipAmp.value[k] = Math.min(0.6, strength);
  }

  // ENTRATA: la sfera nasce da schegge cromate e si ricompatta come una goccia
  intro() {
    this.waiting = false;
    if (this.calm) { this.size = 0.84; return; }
    this.introT = 0;
    this.size = 0.05;
    this.vel = 0;
    this.spin = 3.2;
    this.uniforms.uIntro.value = 1;
    this.uniforms.uChroma.value = 0.9;
  }

  render() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (!this.visible) return;
    if (this.waiting) { this.mesh.scale.setScalar(0.0001); this.renderer.render(this.scene, this.camera); return; }
    if (this.introT >= 0) {
      this.introT += dt;
      const k = Math.min(1, this.introT / 1.5);
      this.uniforms.uIntro.value = Math.pow(1 - k, 3);
      // la goccia cresce con una molla morbida (supera la misura e torna)
      if (this.introT < 0.05) this.vel = 2.4;
      if (this.introT > 0.95 && !this.introShock) { this.introShock = true; this.shock(1.1); this.boom = Math.max(this.boom, 0.55); }
      if (k >= 1) { this.introT = -1; this.uniforms.uIntro.value = 0; }
    }
    const { bass, mid, high } = this.levels;
    const u = this.uniforms;
    const calm = this.calm ? 0.35 : 1;
    // il tempo accelera con l'energia: il liquido "corre" sul beat
    u.uTime.value += dt * (0.6 + bass * 0.35 + mid * 1.1 + this.boom * 0.8);
    u.uBass.value += (bass - u.uBass.value) * (bass > u.uBass.value ? 0.5 : 0.12);
    u.uMid.value += (mid - u.uMid.value) * 0.3;
    // gli aculei scattano fuori subito e rientrano più lentamente
    u.uHigh.value += (high - u.uHigh.value) * (high > u.uHigh.value ? 0.6 : 0.15);

    // COLPI: scoppio (molla), onda d'urto, spinta di rotazione
    let kick = (this.levels.kick || 0) * calm;
    this.sinceKick += dt;
    // da ferma ogni tanto "respira" con un battito leggero, così non è mai immobile
    if (!kick && this.introT < 0 && this.sinceKick > 3.4 && bass + mid + high < 0.05 && !this.calm) kick = 0.32 + Math.random() * 0.12;
    // COLPO: fa partire sempre lo stesso impulso (salita 30 ms, discesa ~0,2 s), proporzionale alla forza.
    // Niente spinte sommate a una molla già in movimento: due colpi uguali = due movimenti uguali.
    if (kick > 0) {
      this.sinceKick = 0;
      this.pulseFrom = this.boom;
      this.pulseS = Math.max(kick, this.boom);
      this.pulseT = 0;
      this.spin += kick * 1.3 * (Math.random() < 0.5 ? -1 : 1);
      this.shock(kick * 0.5);
    }
    // il colpo in corso è più forte di quanto sembrava all'inizio: alza l'impulso senza ripartire da capo
    const grow = (this.levels.grow || 0) * calm;
    if (grow > this.pulseS && this.pulseT >= 0 && this.pulseT < 0.09) {
      this.pulseS = grow;
      this.uniforms.uRipAmp.value[(this.rip + 3) % 4] = Math.min(0.6, grow * 0.5);   // anche l'onda d'urto
    }
    if (this.pulseT >= 0) {
      this.pulseT += dt;
      const a = Math.min(1, this.pulseT / 0.03);
      const d = Math.exp(-Math.max(0, this.pulseT - 0.03) / 0.19);
      this.boom = (this.pulseFrom + (this.pulseS - this.pulseFrom) * a) * d;
      if (this.boom < 0.002) { this.pulseT = -1; this.boom = 0; }
    } else {
      this.boom *= Math.exp(-dt * 4.2);   // (entrata e altri effetti)
    }
    this.spin *= Math.exp(-dt * 2.2);
    for (let i = 0; i < 4; i++) {
      u.uRip.value[i].w += dt;
      if (u.uRip.value[i].w > 2.6) u.uRipAmp.value[i] = 0;
    }
    // a riposo torna sempre alla taglia base: si gonfia solo per i colpi
    // la taglia insegue: base + corpo dei bassi + impulso del colpo (molla un po' elastica, sempre uguale)
    const target = 0.84 + u.uBass.value * 0.025 + this.boom * 0.13 * calm;
    this.vel += ((target - this.size) * 260 - this.vel * 18) * dt;
    this.size += this.vel * dt;
    u.uBoom.value = this.boom;
    u.uVib.value += dt * 70;
    // torsione: segue i medi e oscilla avanti e indietro
    u.uTwist.value += ((Math.sin(u.uTime.value * 0.9) * (0.25 + u.uMid.value * 1.6) * calm) - u.uTwist.value) * 0.08;

    // MAGNETE: più muovi il puntatore, più il liquido ti segue
    const pv = Math.hypot(this.pointer.x - this.lastPtr.x, this.pointer.y - this.lastPtr.y) / Math.max(dt, 1e-3);
    this.lastPtr = { ...this.pointer };
    this.ptrAmt += ((Math.min(1.1, 0.3 + pv * 0.35) * calm) - this.ptrAmt) * Math.min(1, dt * (pv > 0.2 ? 6 : 1.2));
    const pd = new THREE.Vector3(this.pointer.x * 1.25, -this.pointer.y * 1.05, 1).normalize()
      .applyQuaternion(this.mesh.quaternion.clone().invert());
    u.uPtr.value.set(pd.x, pd.y, pd.z, this.ptrAmt);

    // colore: l'olio iridescente sale con l'energia e con i colpi forti, l'alone arancione solo sui colpi
    const chroma = Math.min(0.85, Math.max(0, this.boom - 0.15) * 1.2 + u.uMid.value * u.uHigh.value * 0.6) * calm;
    u.uChroma.value += (chroma - u.uChroma.value) * (chroma > u.uChroma.value ? 0.4 : 0.035);
    u.uGlow.value = Math.min(1, this.boom * 1.3) * calm;

    this.mesh.scale.setScalar(this.scale * this.size);
    this.mesh.rotation.y += dt * (0.14 + mid * 0.6 + this.spin);
    this.mesh.rotation.x += ((this.pointer.y * 0.45) - this.mesh.rotation.x) * 0.05;
    this.mesh.rotation.z += ((-this.pointer.x * 0.3 + this.spin * 0.08) - this.mesh.rotation.z) * 0.05;

    // telecamera: piccolo "pugno" in avanti e scossone a ogni colpo
    const shake = this.boom * 0.025 * calm;
    this.camera.position.x = (Math.random() - 0.5) * shake;
    this.camera.position.y = (Math.random() - 0.5) * shake;
    this.camera.position.z = this.baseZ * (1 - this.boom * 0.04 * calm);
    this.renderer.render(this.scene, this.camera);
  }
}
