import * as THREE from "three";

export function createStand({ scene, camera, renderer, globeObjects }) {
  const group = new THREE.Group();
  scene.add(group);

  // Studio environment: broad softboxes and cool rim strips for glossy metal and glass.
  const c = document.createElement("canvas");
  c.width = 1024; c.height = 512;
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, "#566b91");
  grad.addColorStop(0.3, "#1a2740");
  grad.addColorStop(0.52, "#080c16");
  grad.addColorStop(0.7, "#24344f");
  grad.addColorStop(1, "#04060c");
  g.fillStyle = grad; g.fillRect(0, 0, 1024, 512);
  function softbox(x, y, w, h, color) {
    g.save();
    g.fillStyle = color; g.shadowColor = color; g.shadowBlur = 28;
    g.fillRect(x, y, w, h);
    g.restore();
  }
  softbox(80, 70, 210, 105, "#ffffff");
  softbox(460, 100, 150, 160, "#b9e4ff");
  softbox(760, 65, 180, 90, "#d5c8ff");
  softbox(300, 270, 300, 25, "#65c8e8");
  softbox(700, 290, 250, 30, "#8f83d8");
  const eq = new THREE.CanvasTexture(c);
  eq.mapping = THREE.EquirectangularReflectionMapping;
  eq.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(eq).texture;
  pmrem.dispose(); eq.dispose();

  const metal = new THREE.MeshPhysicalMaterial({
    color: 0x303746, metalness: 1, roughness: 0.20, clearcoat: 1, clearcoatRoughness: 0.12,
    envMap: env, envMapIntensity: 1.5, transparent: true,
  });
  const lower = new THREE.MeshPhysicalMaterial({
    color: 0x111722, metalness: 0.75, roughness: 0.3, clearcoat: 1,
    envMap: env, envMapIntensity: 1.2, transparent: true,
  });
  const profile = [
    [0,-0.17],[0.62,-0.17],[0.70,-0.165],[0.76,-0.145],[0.80,-0.115],
    [0.82,-0.075],[0.825,-0.04],[0.815,-0.018],[0.79,-0.004],[0.76,0],[0,0]
  ].map(([x,y]) => new THREE.Vector2(x,y));
  const body = new THREE.Mesh(new THREE.LatheGeometry(profile, 128), metal);
  group.add(body);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.59, 0.045, 96), lower);
  foot.position.y = -0.185;
  group.add(foot);

  const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.45, 0.88, 1.0), transparent: true });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.735, 0.009, 12, 160), ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.006;
  group.add(ring);
  const seamMat = new THREE.MeshBasicMaterial({ color: 0x3d718c, transparent: true, opacity: 0.8 });
  const seam = new THREE.Mesh(new THREE.TorusGeometry(0.821, 0.004, 8, 160), seamMat);
  seam.rotation.x = Math.PI / 2;
  seam.position.y = -0.067;
  group.add(seam);

  const target = new THREE.WebGLRenderTarget(512, 512);
  const mirrorCam = new THREE.PerspectiveCamera();
  const textureMatrix = new THREE.Matrix4();
  const topUniforms = {
    uMirror: { value: target.texture }, uMatrix: { value: textureMatrix },
    uFade: { value: 1 }, uHeight: { value: 0 }, uEnv: { value: env },
  };
  const topMat = new THREE.ShaderMaterial({
    uniforms: topUniforms, transparent: true, depthWrite: true,
    vertexShader: "uniform mat4 uMatrix; varying vec2 vP; varying vec4 vM; varying vec3 vW; void main(){ vP=position.xy; vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; vM=uMatrix*w; gl_Position=projectionMatrix*viewMatrix*w; }",
    fragmentShader: [
      "uniform sampler2D uMirror; uniform mat4 uMatrix; uniform float uFade,uHeight; varying vec2 vP; varying vec4 vM; varying vec3 vW;",
      "void main(){",
      " vec2 p=vP; float r=length(p);",
      " vec2 uv=vM.xy/vM.w;",
      " vec3 refl=vec3(0.0);",
      " if(vM.w>0.0 && uv.x>0.0 && uv.x<1.0 && uv.y>0.0 && uv.y<1.0){",
      "   refl=texture2D(uMirror,uv).rgb*0.4;",
      "   refl+=texture2D(uMirror,uv+vec2(0.003,0.0)).rgb*0.15;",
      "   refl+=texture2D(uMirror,uv-vec2(0.003,0.0)).rgb*0.15;",
      "   refl+=texture2D(uMirror,uv+vec2(0.0,0.003)).rgb*0.15;",
      "   refl+=texture2D(uMirror,uv-vec2(0.0,0.003)).rgb*0.15;",
      " }",
      " float h=uHeight;",
      " float shadow=exp(-dot(p,p)/(0.055+0.018*(h+1.0)))*(0.65-0.12*h);",
      " float pool=exp(-dot(p,p)/(0.16+0.025*(h+1.0)))*(0.20-0.035*h);",
      " float edge=exp(-pow((r-0.715)/0.045,2.0));",
      " float inner=exp(-pow((r-0.48)/0.006,2.0))*0.08;",
      " float sheen=0.5+0.5*sin(atan(p.y,p.x)+0.8);",
      " vec3 col=vec3(0.012,0.018,0.030)+vec3(0.045,0.06,0.085)*pow(sheen,3.0)*(0.4+r);",
      " col+=refl*0.42*(1.0-shadow*0.55);",
      " col*=1.0-shadow*0.6;",
      " col+=vec3(0.08,0.48,0.72)*pool+vec3(0.12,0.55,0.8)*edge*0.38+vec3(inner);",
      " gl_FragColor=vec4(col,uFade);",
      " #include <tonemapping_fragment>",
      " #include <colorspace_fragment>",
      "}"
    ].join("\n"),
  });
  const top = new THREE.Mesh(new THREE.CircleGeometry(0.755, 128), topMat);
  top.rotation.x = -Math.PI / 2;
  top.position.y = 0.002;
  group.add(top);

  function halo(radius, innerColor, strength) {
    const m = new THREE.ShaderMaterial({
      uniforms: { uFade: { value: 1 }, uStrength: { value: strength } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: "varying vec2 vP; void main(){vP=uv*2.0-1.0; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}",
      fragmentShader: innerColor,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), m);
    mesh.rotation.x = -Math.PI / 2;
    group.add(mesh);
    return mesh;
  }
  const under = halo(1.25, "uniform float uFade,uStrength; varying vec2 vP; void main(){float r=length(vP); float a=exp(-r*r*5.0)*(1.0-smoothstep(0.7,1.0,r))*uStrength*uFade; gl_FragColor=vec4(vec3(0.18,0.48,1.0)*a,a);}");
  under.position.y = -0.23;
  const rimGlow = halo(0.95, "uniform float uFade,uStrength; varying vec2 vP; void main(){float r=length(vP)*0.95; float a=exp(-pow((r-0.735)/0.045,2.0))*uStrength*uFade; gl_FragColor=vec4(vec3(0.2,0.65,1.0)*a,a);}");
  rimGlow.position.y = 0.009;
  rimGlow.renderOrder = 6;

  // Soft vertical beam between the base and the hovering globe.
  const beamMat = new THREE.ShaderMaterial({
    uniforms: { uFade: { value: 1 }, uStrength: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: "varying vec3 vN; varying vec3 vW; varying float vY; void main(){vY=uv.y; vN=normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(position,1.0);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}",
    fragmentShader: "uniform float uFade,uStrength; varying vec3 vN; varying vec3 vW; varying float vY; void main(){float f=abs(dot(normalize(vN),normalize(cameraPosition-vW))); float a=pow(f,2.0)*sin(3.14159*vY)*0.10*uFade*uStrength; gl_FragColor=vec4(vec3(0.2,0.65,1.0)*a,a);}",
  });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.48, 0.36, 64, 1, true), beamMat);
  beam.position.y = 0.18;
  group.add(beam);

  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const F = new THREE.Vector3(), R = new THREE.Vector3(), S = new THREE.Vector3();
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  let fade = 1, bob = 0;

  function smooth(a, b, x) { const t = Math.max(0, Math.min(1, (x-a)/(b-a))); return t*t*(3-2*t); }

  function update(time, view) {
    // Keep the base visually stationary beneath the globe while the globe itself rotates.
    fade = smooth(1.65, 2.65, view.dist);
    group.visible = fade > 0.005;
    F.copy(camera.position).normalize();
    R.crossVectors(new THREE.Vector3(0,1,0), F).normalize();
    S.crossVectors(F, R).normalize();
    const tilt = 12 * Math.PI / 180;
    Y.copy(S).multiplyScalar(Math.cos(tilt)).addScaledVector(F, Math.sin(tilt)).normalize();
    Z.copy(F).multiplyScalar(Math.cos(tilt)).addScaledVector(S, -Math.sin(tilt)).normalize();
    X.crossVectors(Y, Z).normalize();
    basis.makeBasis(X, Y, Z);
    group.quaternion.setFromRotationMatrix(basis);
    const h = reduced ? 0 : Math.sin(time * Math.PI * 2 / 6.5);
    bob = h * 0.035;
    group.position.copy(Y).multiplyScalar(-(1.49 + bob));
    group.updateMatrixWorld(true);

    metal.opacity = lower.opacity = ringMat.opacity = fade;
    seamMat.opacity = 0.8 * fade;
    topUniforms.uFade.value = fade;
    topUniforms.uHeight.value = h;
    under.material.uniforms.uFade.value = fade;
    rimGlow.material.uniforms.uFade.value = fade;
    beamMat.uniforms.uFade.value = fade;
    beamMat.uniforms.uStrength.value = 1 - h * 0.2;

    camera.updateProjectionMatrix();
    // Shift the composition upward to leave room for the stand.
    const halfHeight = Math.tan(camera.fov * Math.PI / 360);
    const portrait = camera.aspect < 1;
    const framing = portrait ? 0.04 : 0.20;
    const bobNdc = bob / (view.dist * halfHeight);
    camera.projectionMatrix.elements[9] -= fade * (framing + bobNdc);
    if (camera.projectionMatrixInverse) camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld(true);
  }

  function render() {
    if (!group.visible || fade < 0.02) return;
    const n = Y;
    const p0 = group.position;
    const mirrorPoint = (v) => v.clone().addScaledVector(n, -2 * v.clone().sub(p0).dot(n));
    const mirrorDir = (v) => v.clone().addScaledVector(n, -2 * v.dot(n));
    const w = renderer.domElement.width, h = renderer.domElement.height;
    const scale = Math.min(1, 512 / Math.max(w,h));
    const tw = Math.max(64, Math.round(w*scale)), th = Math.max(64, Math.round(h*scale));
    if (target.width !== tw || target.height !== th) target.setSize(tw, th);

    mirrorCam.position.copy(mirrorPoint(camera.position));
    const look = mirrorPoint(new THREE.Vector3(0,0,0));
    mirrorCam.up.copy(mirrorDir(new THREE.Vector3(0,1,0).applyQuaternion(camera.quaternion)));
    mirrorCam.lookAt(look);
    mirrorCam.near = camera.near; mirrorCam.far = camera.far;
    mirrorCam.fov = camera.fov; mirrorCam.aspect = camera.aspect;
    mirrorCam.updateProjectionMatrix();
    mirrorCam.projectionMatrix.copy(camera.projectionMatrix);
    mirrorCam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    mirrorCam.updateMatrixWorld(true);

    // Render only the globe and its atmosphere.
    const keep = new Set(globeObjects());
    const previous = scene.children.map((o) => [o, o.visible]);
    for (const o of scene.children) if (!keep.has(o)) o.visible = false;
    const prevTarget = renderer.getRenderTarget();
    const prevClear = renderer.getClearColor(new THREE.Color());
    const prevAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, mirrorCam);
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClear, prevAlpha);
    for (const [o, vis] of previous) o.visible = vis;
    textureMatrix.set(
      0.5,0,0,0.5,
      0,0.5,0,0.5,
      0,0,0.5,0.5,
      0,0,0,1
    ).multiply(mirrorCam.projectionMatrix).multiply(mirrorCam.matrixWorldInverse);
  }

  return { group, update, render, stats: () => ({ visible: group.visible, fade, bob, top: group.position.toArray() }) };
}
