import type { BlendMode, Corners, Effects } from '../types';
import { BLEND_MODES } from '../types';
import { invert3, squareToQuad } from './homography';

/**
 * WebGL2 compositor. Every overlay is drawn with a true projective (homography) mapping:
 * for each output pixel we apply the inverse homography to find the source texel, so
 * perspective is exact (no affine triangle split, no CSS skew).
 */

export type Source = TexImageSource;

export interface RenderSource {
  /** Stable id used for texture caching. */
  key: string;
  source: Source | null;
  /** Re-upload every frame (video/canvas). */
  dynamic: boolean;
}

export interface RenderOverlay extends RenderSource {
  corners: Corners; // stage-normalized
  opacity: number;
  effects: Effects;
  srcW: number;
  srcH: number;
}

export interface RenderFrame {
  width: number;
  height: number;
  /** Stage rect inside the output, output-normalized. */
  stage: { x: number; y: number; w: number; h: number };
  background: RenderSource | null;
  overlays: RenderOverlay[];
}

const VS = `#version 300 es
void main(){ vec2 p = vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2)); gl_Position = vec4(p*2.0-1.0,0.0,1.0); }`;

const BG_FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex; uniform vec2 u_size; uniform vec4 u_rect; uniform bool u_has;
out vec4 o;
void main(){
  vec2 p = vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y);
  vec2 uv = (p - u_rect.xy) / u_rect.zw;
  if(!u_has || uv.x<0.0 || uv.y<0.0 || uv.x>1.0 || uv.y>1.0){ o = vec4(0.0,0.0,0.0,1.0); return; }
  o = vec4(texture(u_tex, uv).rgb, 1.0);
}`;

const COPY_FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex; uniform vec2 u_size; out vec4 o;
void main(){ o = vec4(texture(u_tex, gl_FragCoord.xy/u_size).rgb, 1.0); }`;

const OV_FS = `#version 300 es
precision highp float;
uniform sampler2D u_dst; uniform sampler2D u_src;
uniform vec2 u_size; uniform mat3 u_hinv; uniform vec4 u_crop; uniform vec2 u_flip;
uniform float u_opacity, u_bright, u_contrast, u_sat, u_blur; uniform vec2 u_texel; uniform int u_mode;
out vec4 o;

vec3 bl(vec3 d, vec3 s){
  if(u_mode==1) return d*s;
  if(u_mode==2) return d+s-d*s;
  if(u_mode==3) return mix(2.0*d*s, 1.0-2.0*(1.0-d)*(1.0-s), step(0.5,d));
  if(u_mode==4) return min(d,s);
  if(u_mode==5) return max(d,s);
  if(u_mode==6) return mix(min(vec3(1.0), d/max(1.0-s,vec3(1e-4))), vec3(1.0), step(1.0,s));
  if(u_mode==7) return mix(1.0-min(vec3(1.0),(1.0-d)/max(s,vec3(1e-4))), vec3(0.0), step(s,vec3(0.0)));
  if(u_mode==8) return mix(2.0*d*s, 1.0-2.0*(1.0-d)*(1.0-s), step(0.5,s));
  if(u_mode==9){ vec3 D = mix(((16.0*d-12.0)*d+4.0)*d, sqrt(d), step(0.25,d));
                 return mix(d-(1.0-2.0*s)*d*(1.0-d), d+(2.0*s-1.0)*(D-d), step(0.5,s)); }
  if(u_mode==10) return abs(d-s);
  if(u_mode==11) return d+s-2.0*d*s;
  if(u_mode==12) return min(vec3(1.0), d+s);
  return s;
}

vec4 samp(vec2 uv){
  vec2 lo = u_crop.xy, hi = u_crop.xy + u_crop.zw;
  if(u_blur <= 0.0) return texture(u_src, uv);
  vec4 acc = vec4(0.0); float wsum = 0.0;
  for(int i=0;i<32;i++){
    float fi = float(i);
    float r = sqrt((fi+0.5)/32.0);
    float a = fi*2.39996323;
    vec2 off = vec2(cos(a), sin(a))*r*u_blur*u_texel;
    float w = 1.0 - r*0.5;
    acc += texture(u_src, clamp(uv+off, lo, hi))*w; wsum += w;
  }
  return acc/wsum;
}

void main(){
  vec2 fc = gl_FragCoord.xy;
  vec4 dst = texture(u_dst, fc/u_size);
  vec2 p = vec2(fc.x, u_size.y - fc.y);
  vec3 q = u_hinv * vec3(p, 1.0);
  if(q.z <= 0.0){ o = dst; return; }
  vec2 uv = q.xy / q.z;
  vec2 fw = max(fwidth(uv), vec2(1e-6));
  float cov = clamp(min(uv.x,1.0-uv.x)/fw.x+0.5,0.0,1.0) * clamp(min(uv.y,1.0-uv.y)/fw.y+0.5,0.0,1.0);
  if(cov <= 0.0){ o = dst; return; }
  uv = clamp(uv, 0.0, 1.0);
  if(u_flip.x > 0.5) uv.x = 1.0-uv.x;
  if(u_flip.y > 0.5) uv.y = 1.0-uv.y;
  vec4 s = samp(u_crop.xy + uv*u_crop.zw);
  vec3 c = s.rgb * u_bright;
  c = (c-0.5)*u_contrast+0.5;
  float l = dot(c, vec3(0.2126,0.7152,0.0722));
  c = clamp(mix(vec3(l), c, u_sat), 0.0, 1.0);
  float a = s.a * u_opacity * cov;
  o = vec4(mix(dst.rgb, bl(dst.rgb, c), a), 1.0);
}`;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const mk = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Shader: ' + gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Link: ' + gl.getProgramInfoLog(p));
  return p;
}

type Prog = { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };

export class Renderer {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly gl: WebGL2RenderingContext;
  private bg: Prog; private ov: Prog; private cp: Prog;
  private vao: WebGLVertexArrayObject;
  private fbos: { fb: WebGLFramebuffer; tex: WebGLTexture }[] = [];
  private fbW = 0; private fbH = 0;
  private texCache = new Map<string, { tex: WebGLTexture; src: Source | null; mip: boolean }>();
  readonly maxTex: number;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: { preserve?: boolean } = {}) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, premultipliedAlpha: false,
      preserveDrawingBuffer: !!opts.preserve, powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WEBGL2_UNSUPPORTED');
    this.gl = gl;
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const mk = (fs: string, names: string[]): Prog => {
      const p = compile(gl, VS, fs);
      const u: Prog['u'] = {};
      for (const n of names) u[n] = gl.getUniformLocation(p, n);
      return { p, u };
    };
    this.bg = mk(BG_FS, ['u_tex', 'u_size', 'u_rect', 'u_has']);
    this.cp = mk(COPY_FS, ['u_tex', 'u_size']);
    this.ov = mk(OV_FS, ['u_dst', 'u_src', 'u_size', 'u_hinv', 'u_crop', 'u_flip', 'u_opacity', 'u_bright', 'u_contrast', 'u_sat', 'u_blur', 'u_texel', 'u_mode']);
    this.vao = gl.createVertexArray()!;
  }

  private ensureFbos(w: number, h: number) {
    const gl = this.gl;
    if (this.fbW === w && this.fbH === h && this.fbos.length) return;
    for (const f of this.fbos) { gl.deleteFramebuffer(f.fb); gl.deleteTexture(f.tex); }
    this.fbos = [0, 1].map(() => {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { fb, tex };
    });
    this.fbW = w; this.fbH = h;
  }

  private isReady(src: Source): boolean {
    if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) return src.readyState >= 2 && src.videoWidth > 0;
    if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) return src.complete && src.naturalWidth > 0;
    return true;
  }

  /** Returns a texture with the latest pixels for this source (or the previous ones if not ready). */
  private texture(rs: RenderSource): WebGLTexture | null {
    const gl = this.gl;
    let entry = this.texCache.get(rs.key);
    const needUpload = rs.source && (rs.dynamic || !entry || entry.src !== rs.source) && this.isReady(rs.source);
    if (!entry) {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      entry = { tex, src: null, mip: false };
      this.texCache.set(rs.key, entry);
      if (!needUpload) return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, entry.tex);
    if (needUpload && rs.source) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, rs.source);
      const mip = !rs.dynamic;
      if (mip) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      entry.src = rs.source; entry.mip = mip;
    }
    return entry.src ? entry.tex : null;
  }

  /** Drop textures that are no longer referenced. */
  prune(keys: Set<string>) {
    for (const [k, v] of this.texCache) if (!keys.has(k)) { this.gl.deleteTexture(v.tex); this.texCache.delete(k); }
  }

  render(f: RenderFrame) {
    const gl = this.gl;
    const W = f.width, H = f.height;
    if (this.canvas.width !== W) this.canvas.width = W;
    if (this.canvas.height !== H) this.canvas.height = H;
    this.ensureFbos(W, H);
    gl.viewport(0, 0, W, H);
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);

    const st = { x: f.stage.x * W, y: f.stage.y * H, w: f.stage.w * W, h: f.stage.h * H };

    // Background pass → fbo 0
    let cur = 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[cur].fb);
    gl.useProgram(this.bg.p);
    const bgTex = f.background ? this.texture(f.background) : null;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, bgTex);
    gl.uniform1i(this.bg.u.u_tex, 0);
    gl.uniform2f(this.bg.u.u_size, W, H);
    gl.uniform4f(this.bg.u.u_rect, st.x, st.y, st.w, st.h);
    gl.uniform1i(this.bg.u.u_has, bgTex ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Overlay passes (ping-pong)
    for (const ov of f.overlays) {
      if (ov.opacity <= 0) continue;
      const tex = this.texture(ov);
      if (!tex) continue;
      const quad = ov.corners.map((p) => ({ x: st.x + p.x * st.w, y: st.y + p.y * st.h })) as Corners;
      const Hm = squareToQuad(quad);
      const Hi = invert3(Hm);
      if (!Hi) continue;
      const nxt = 1 - cur;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[nxt].fb);
      gl.useProgram(this.ov.p);
      const u = this.ov.u;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.fbos[cur].tex); gl.uniform1i(u.u_dst, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(u.u_src, 1);
      gl.uniform2f(u.u_size, W, H);
      gl.uniformMatrix3fv(u.u_hinv, true, new Float32Array(Hi));
      const e = ov.effects;
      const cw = Math.max(0.001, 1 - e.crop.l - e.crop.r), ch = Math.max(0.001, 1 - e.crop.t - e.crop.b);
      gl.uniform4f(u.u_crop, e.crop.l, e.crop.t, cw, ch);
      gl.uniform2f(u.u_flip, e.flipH ? 1 : 0, e.flipV ? 1 : 0);
      gl.uniform1f(u.u_opacity, ov.opacity);
      gl.uniform1f(u.u_bright, e.brightness);
      gl.uniform1f(u.u_contrast, e.contrast);
      gl.uniform1f(u.u_sat, e.saturation);
      gl.uniform1f(u.u_blur, e.blur);
      gl.uniform2f(u.u_texel, 1 / Math.max(1, ov.srcW), 1 / Math.max(1, ov.srcH));
      gl.uniform1i(u.u_mode, blendIndex(e.blend));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      cur = nxt;
    }

    // Present
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.cp.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fbos[cur].tex);
    gl.uniform1i(this.cp.u.u_tex, 0);
    gl.uniform2f(this.cp.u.u_size, W, H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Reads back pixels of the presented frame (RGBA, bottom-up rows). For self-tests. */
  readPixels(x: number, y: number, w = 1, h = 1): Uint8Array {
    const gl = this.gl;
    const out = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(x, this.canvas.height - y - h, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }

  dispose() {
    const gl = this.gl;
    for (const v of this.texCache.values()) gl.deleteTexture(v.tex);
    this.texCache.clear();
    for (const f of this.fbos) { gl.deleteFramebuffer(f.fb); gl.deleteTexture(f.tex); }
    this.fbos = [];
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

function blendIndex(b: BlendMode): number {
  const i = BLEND_MODES.indexOf(b);
  return i < 0 ? 0 : i;
}
