import * as THREE from 'three';

/** A vast glowing lava sea far below the course, so the world edge falls into fire instead of a void. */
export class Abyss {
  constructor(scene) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFog: { value: new THREE.Color(0x3a1218) },
        uDensity: { value: 0.0046 },
      },
      vertexShader: /* glsl */`
        varying vec3 vW;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */`
        precision highp float;
        varying vec3 vW;
        uniform float uTime; uniform vec3 uFog; uniform float uDensity;
        float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
        float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vn(p); p *= 2.04; a *= 0.5; } return s; }
        void main() {
          vec2 p = vW.xz * 0.045;
          vec2 q = p + vec2(uTime * 0.02, uTime * 0.012);
          float f = fbm(q + fbm(q * 1.6 + uTime * 0.01) * 1.4);
          float crust = smoothstep(0.5, 0.64, fbm(p * 1.9 - uTime * 0.008));
          vec3 hot = vec3(2.4, 0.9, 0.18) * (0.5 + 1.3 * f);
          vec3 col = mix(hot, vec3(0.1, 0.02, 0.015), crust * 0.9);
          float d = length(vW - cameraPosition);
          float fogF = 1.0 - exp(-pow(uDensity * d, 2.0));
          col = mix(col, uFog, clamp(fogF, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
        }`,
      depthWrite: true,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(7000, 7000, 1, 1), this.mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.y = -17;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  update(time, focus, density) {
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uDensity.value = density;
    this.mesh.position.x = focus.x; this.mesh.position.z = focus.z;
  }
}
