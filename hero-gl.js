/* ============ ヒーローの1枚シェーダー（REQ-motion-2026-10 R7） ============
   夜に、ライラックの幕と金の糸のオーロラ。三角形1枚だけ。自前の rAF・タイマーを持たず、render を呼ばれたときだけ描く。
   失敗は例外もコンソールも出さず mode='none'。v5.1 の反省で、低い解像度から始め、重ければ早く下げて最後は止める。 */
(function () {
  'use strict';

  // 品質の段 / 重いと見なす平均の間隔（約42fps）/ 判定の窓（20フレームか0.35秒）/ 1フレームの上限（1回の引っかかりで下げない）
  var STEPS = [0.6, 0.45, 0.35], SLOW = 0.024, WIN = 20, WIN_S = 0.35, DT_MAX = 0.1;

  var VS = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
  // mediump（16bit）で崩れないよう、座標は±40に収め、時刻は JS で円の上の値（uO）にする
  var FS = [
    'precision mediump float;',
    'uniform sampler2D uN;uniform vec3 uR;uniform vec4 uO;uniform vec2 uP;',
    'const vec3 NIGHT=vec3(.043,.031,.071),DUSK=vec3(.227,.173,.333),LILAC=vec3(.678,.561,.776),GOLD=vec3(.784,.663,.416);',
    'float n(vec2 p){vec2 i=floor(p),f=fract(p);f*=f*(3.-2.*f);return texture2D(uN,(i+f+.5)/64.).r;}',
    'float fbm(vec2 p){float v=0.,a=.5;for(int k=0;k<4;k++){v+=a*n(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return v;}',
    'void main(){',
    'vec2 uv=gl_FragCoord.xy/uR.xy,s=vec2(uR.z,1.),p=(uv-.5)*s,m=(uP-.5)*s,d=m-p;',
    'p-=m*.04+d*.1*exp(-4.*dot(d,d));',
    'vec2 w=p*1.3,q=vec2(fbm(w+uO.xy),fbm(w+uO.zw+vec2(5.2,1.3)))-.47;',
    // 幕: 空に弧を描き、ポインタへ少し伸びる。下の縁は締まり上へ薄れる。筋は下の縁ほど強い
    'float yc=.22-.2*p.x*p.x+.3*q.x+.12*(m.y-.22)*exp(-3.*(p.x-m.x)*(p.x-m.x)),dy=p.y-yc,pr=dy<0.?exp(-260.*dy*dy):exp(-6.*dy);',
    'float ray=.6*n(vec2(p.x*13.+q.y*5.+uO.x*1.5,dy*1.5+uO.w*.3))+.4*n(vec2(p.x*29.-q.x*7.,dy*2.+uO.z*.4)),f=fbm(vec2(p.x*2.2,p.y)+q*1.5+uO.yx*.3);',
    'float cur=pr*mix(1.,.15+1.3*ray,exp(-2.*max(dy,0.)))*(.4+.6*smoothstep(.2,.75,f));',
    // 金は暗いと茶色に濁るので、幕の下に隙間を空けた細い糸として両脇だけに
    'float gy=dy+.07+.05*q.y,g=exp(-2500.*gy*gy)*smoothstep(.45,.8,n(vec2(p.x*3.+uO.z*.5,q.x+.5)))*smoothstep(.3,.75,abs(p.x));',
    'float r=length(p*vec2(.9,1.3)),calm=mix(.4,1.,smoothstep(.12,.7,r));',
    'vec3 c=mix(NIGHT,DUSK,.4*smoothstep(-.4,.5,p.y)*(.6+.4*f));',
    'c=mix(c,mix(DUSK*1.2,LILAC,smoothstep(.2,.8,cur)),min(1.,.8*cur)*calm);',
    'c=mix(c,GOLD,.7*g*calm);',
    'c=mix(NIGHT,c,smoothstep(0.,.16,min(uv.x,1.-uv.x))*smoothstep(0.,.2,uv.y)*smoothstep(0.,.14,1.-uv.y));',
    // 明るさの上限（相対輝度）: 中央.045・外側.16（白い文字と5:1以上）。c*c は多めの見積もり＝安全側
    'float L=dot(c*c,vec3(.2126,.7152,.0722)),cap=mix(.045,.16,smoothstep(.25,.8,r));',
    'c*=min(1.,sqrt(cap/max(L,1e-4)));',
    // 縞を消す粒状（毎フレーム同じ＝ちらつかない）
    'gl_FragColor=vec4(c+(texture2D(uN,gl_FragCoord.xy/64.).r-.5)/160.,1.);',
    '}'
  ].join('\n');

  // コンテキストは作らない（確実には start の mode で分かる）
  function supported() {
    try {
      return typeof window !== 'undefined' && !!window.WebGLRenderingContext && !!document.createElement('canvas').getContext;
    } catch (e) { return false; }
  }

  // 64×64 の乱数。種を固定（訪問ごとに景色を変えない）
  function noise() {
    var data = new Uint8Array(4096), s = 20261027;
    for (var i = 0; i < 4096; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i] = s >>> 24; }
    return data;
  }

  function shader(gl, type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  }

  function fn(f) { return typeof f === 'function' ? f : function () {}; }

  function start(canvas, opts) {
    opts = opts || {};
    var onLost = fn(opts.onLost), onDegrade = fn(opts.onDegrade);
    var dprCap = opts.dprCap > 0 ? +opts.dprCap : 1.5;
    var speed = typeof opts.speed === 'number' && isFinite(opts.speed) ? opts.speed : 1;
    var quality = clampQ(opts.quality > 0 ? +opts.quality : 0.6);
    var gl = null, prog = null, buf = null, tex = null, loc = {};
    var dead = false, stopped = false, cssW = 0, cssH = 0, dpr = 1;
    var aim = [0.5, 0.5], ptr = [0.5, 0.5], u = null;  // ポインタの目標・現在地 / 直前の render の値
    var win = [], skip = 1;                              // 開始・再開の直後の1回は数えない
    var ctl = { mode: 'none', render: render, resize: resize, setPointer: setPointer, setQuality: setQuality,
      sample: sample, stop: stop, resume: resume, destroy: destroy };

    try {
      gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false,
        preserveDrawingBuffer: !!opts.preserveDrawingBuffer, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
    } catch (e) { gl = null; }
    if (!gl) { dead = true; return ctl; }
    canvas.addEventListener('webglcontextlost', lost, false);
    canvas.addEventListener('webglcontextrestored', restored, false);
    if (init()) ctl.mode = 'webgl';
    else if (!gl.isContextLost()) destroy();  // シェーダーの失敗は、やり直しても直らない
    return ctl;

    function clampQ(q) { return Math.min(1, Math.max(0.35, q)); }

    function init() {
      try {
        var vs = shader(gl, gl.VERTEX_SHADER, VS), fs = vs && shader(gl, gl.FRAGMENT_SHADER, FS);
        if (!fs) return false;
        prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.bindAttribLocation(prog, 0, 'a');
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        gl.useProgram(prog);
        buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        // 三角形1枚で覆う（四角形2枚だと対角線を2回塗る）
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 64, 64, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, noise());
        [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]
          .forEach(function (kv) { gl.texParameteri(gl.TEXTURE_2D, kv[0], kv[1]); });
        ['uR', 'uO', 'uP'].forEach(function (k) { loc[k] = gl.getUniformLocation(prog, k); });
        return true;
      } catch (e) { return false; }
    }

    // 大きさ = css × min(DPR, 上限) × 品質。書くと中身が消えるので、変わったときだけ書いて true
    function fit() {
      dpr = window.devicePixelRatio || 1;
      if (!cssW) return false;
      var k = Math.min(dpr, dprCap) * quality;
      var w = Math.max(1, Math.floor(cssW * k + 1e-6)), h = Math.max(1, Math.floor(cssH * k + 1e-6));
      if (canvas.width === w && canvas.height === h) return false;
      canvas.width = w;
      canvas.height = h;
      return true;
    }

    function draw() {
      var w = canvas.width, h = canvas.height;
      gl.viewport(0, 0, w, h);
      gl.uniform3f(loc.uR, w, h, w / h);
      gl.uniform4f(loc.uO, u[0], u[1], u[2], u[3]);
      gl.uniform2f(loc.uP, u[4], u[5]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // 大きさを変えたら、止めている間もすぐ1回描き直す（黒くしない）
    function redraw() { if (u && ctl.mode === 'webgl') draw(); }

    // 下げたら窓を空にする（次は下げた後のフレームだけで判定）
    function judge(dt) {
      if (skip) { skip--; return; }
      win.push(dt);
      if (win.length > WIN) win.shift();
      for (var i = 0, sum = 0; i < win.length; i++) sum += win[i];
      if ((win.length < WIN && sum < WIN_S) || sum / win.length <= SLOW) return;
      win = [];
      for (i = 0; i < STEPS.length && STEPS[i] > quality - 1e-6; i++);
      if (i < STEPS.length) {
        quality = STEPS[i];
        fit();
        onDegrade(quality);
      } else {
        destroy();  // 最低の段でも重い。GPU のメモリも返す
        onDegrade('none');
      }
    }

    function render(t, dt) {
      if (dead || stopped || ctl.mode !== 'webgl') return;
      dt = dt > 0 ? Math.min(+dt, DT_MAX) : 0;
      if (dt) {
        judge(dt);
        if (ctl.mode !== 'webgl') return;
      }
      if ((window.devicePixelRatio || 1) !== dpr) fit();  // 別の画面へ移った
      var k = 1 - Math.exp(-3 * dt);  // 時定数約0.3秒で追う
      ptr[0] += (aim[0] - ptr[0]) * k;
      ptr[1] += (aim[1] - ptr[1]) * k;
      // 時刻は円の上へ（値が大きくならない。一周約10分）
      var s = (isFinite(t) ? +t : 0) * speed;
      u = u || [];
      u[0] = 2.6 * Math.cos(0.008 * s);
      u[1] = 2.6 * Math.sin(0.008 * s);
      u[2] = 2.2 * Math.cos(1.7 - 0.01 * s);
      u[3] = 2.2 * Math.sin(1.7 - 0.01 * s);
      u[4] = ptr[0];
      u[5] = 1 - ptr[1];
      draw();
    }

    function resize(w, h) {
      if (dead || !(w > 0) || !(h > 0)) return;
      cssW = +w;
      cssH = +h;
      if (fit()) redraw();
    }

    function setPointer(x, y) {
      if (!isFinite(x) || !isFinite(y)) return;
      aim[0] = Math.min(1, Math.max(0, +x));
      aim[1] = Math.min(1, Math.max(0, +y));
    }

    function setQuality(q) {
      if (dead || !(q > 0)) return;
      quality = clampQ(+q);
      win = [];
      if (fit()) redraw();
    }

    // 検査用: 直前と同じ絵を描き直し、4×3 点の平均（0〜255）
    function sample() {
      if (dead || ctl.mode !== 'webgl' || !u) return [];
      draw();
      var px = new Uint8Array(4), sum = [0, 0, 0];
      for (var i = 1; i < 8; i += 2) {
        for (var j = 1; j < 6; j += 2) {
          gl.readPixels(Math.floor(canvas.width * i / 8), Math.floor(canvas.height * j / 6), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          sum[0] += px[0]; sum[1] += px[1]; sum[2] += px[2];
        }
      }
      return sum.map(function (v) { return Math.round(v / 12 * 100) / 100; });
    }

    function stop() { stopped = true; }

    function resume() {
      if (!stopped) return;
      stopped = false;
      win = [];
      skip = 1;
    }

    function lost(e) {
      e.preventDefault();  // これが無いと restored が来ない
      prog = buf = tex = null;
      if (ctl.mode === 'webgl') {
        ctl.mode = 'none';
        onLost();
      }
    }

    function restored() {
      if (dead || !init()) return;
      ctl.mode = 'webgl';
      win = [];
      skip = 1;
      redraw();
    }

    function destroy() {
      if (dead) return;
      dead = true;
      ctl.mode = 'none';
      u = null;
      canvas.removeEventListener('webglcontextlost', lost, false);
      canvas.removeEventListener('webglcontextrestored', restored, false);
      try {
        if (!gl.isContextLost()) {
          gl.deleteProgram(prog);
          gl.deleteBuffer(buf);
          gl.deleteTexture(tex);
          var ext = gl.getExtension('WEBGL_lose_context');
          if (ext) ext.loseContext();
        }
      } catch (e) { /* 片付けの失敗は無視 */ }
      gl = prog = buf = tex = null;
    }
  }

  var api = { supported: supported, start: start };
  if (typeof window !== 'undefined') window.LilacHeroGL = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})();
