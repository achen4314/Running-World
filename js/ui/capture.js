import { cameraLane, warmCameraTrack } from '../io/cameraLane.js';
import { framing, plate, lifts, sampleRate, confirmedPlateTrack, poseChecks, plateGapLimit, poseGapLimit } from '../core/capture.js';
import { loadPoseKit, pickMime, poseKitState } from '../io/poseSource.js';
import { candidates } from '../io/poseTrack.js';
import { createRenderer } from './skeleton.js';
import { bodyFit } from './compare.js';

export function speedText(reps) {
  if (!reps?.length) return '未识别完整上升段，请检查圆环和帧率。';
  const best = Math.max(...reps.map((r) => r.speed));
  return (
    '垂直上升均速估算 · ' +
    reps.map(({ speed }, i) => '第 ' + (i + 1) + ' 次 ' + speed.toFixed(2) + ' m/s').join(' · ') +
    ' ｜ 末次较最快下降 ' +
    Math.round(100 * (1 - reps.at(-1).speed / best)) +
    '%'
  );
}

export function capture({ def, front, demo, accept, upload, feedback, closed }) {
  const bar = ['backSquat', 'bench', 'rdl', 'deadlift', 'thrust'].includes(def?.id);
  const d = document.createElement('dialog');
  d.className = 'lens';
  d.setAttribute('aria-labelledby', 'lens-title');
  d.innerHTML = `<header><b id="lens-title">${def?.name || '跑姿分析'} · ${front ? '正面' : '侧面'}</b><button aria-label="关闭拍摄" data-close>×</button></header>
 <div class="lens-grid"><div class="finder"><canvas data-demo></canvas><canvas data-live hidden></canvas><video muted playsinline></video><span></span><strong></strong></div>
 <div class="lens-controls"><small>01 / 03　拍摄准备</small>
 <div data-setup><h2>调整机位</h2>
 <p>① ${front ? '正对镜头' : '正侧方拍摄'}。水平固定手机。</p>
 <p>② 单人顺光，全身入镜。</p>
 <div class="lens-options">
 <label>镜头<select name="face"><option value="environment">后置</option><option value="user">前置</option></select></label>
 <label>倒计时<select name="delay"><option>3</option><option>5</option><option>10</option><option>0</option></select></label>
 <label>最长秒数<select name="duration"><option>${def ? 20 : 10}</option><option>15</option><option>30</option></select></label></div>
 ${bar ? '<label><input type="checkbox" name="vbt"> 杠铃片测速 · 实验功能</label><div data-scale hidden><label>近侧杠铃片实测直径（厘米）<input name="diameter" type="number" min="10" max="80" step="0.1" required></label><p>固定侧拍，绿环对齐整片外沿。起止各停半秒。</p></div>' : ''}
 </div>
 <p role="status"></p><button data-go>打开相机预览</button>
 <button data-original hidden>逐帧分析录像</button><button data-back hidden>重新设置</button><button data-file>导入已有视频</button></div></div>`;
  document.body.append(d);
  const $ = (s) => d.querySelector(s),
    go = $('[data-go]'),
    back = $('[data-back]'),
    original = $('[data-original]'),
    setup = $('[data-setup]'),
    status = $('[role=status]'),
    video = $('video'),
    live = $('[data-live]'),
    illustration = $('[data-demo]'),
    badge = $('span'),
    counter = $('strong'),
    vbt = $('[name=vbt]'),
    diam = $('[name=diameter]');
  const key='achen.camera.'+(def?.id||'run');
  const saved=JSON.parse(localStorage.getItem(key)||'{}');
  for(const el of setup.querySelectorAll('select')){
    if([...el.options].some(o=>o.value===saved[el.name]))el.value=saved[el.name];
  }
  if(vbt&&saved.diameter) {
    diam.value=saved.diameter;
    vbt.checked=!!saved.tracking;
    $('[data-scale]').hidden=!vbt.checked;
  }
  function speak(text){
    if(!window.speechSynthesis||!document.querySelector('#speak')?.checked)return;
    const voice=new SpeechSynthesisUtterance(text);
    voice.lang='zh-CN';window.speechSynthesis.cancel();window.speechSynthesis.speak(voice);
  }
  d.showModal();
  const renderer = createRenderer(illustration),
    fit = bodyFit(demo);
  const work = document.createElement('canvas'),
    ctx = work.getContext('2d', { willReadFrequently: true }),
    screen = live.getContext('2d');
  let serial = 0,
    stream,
    raf,
    timer,
    rec,
    recorded,
    previewUrl,
    phase,
    selection,
    lane,
    checksInFlight,
    frameReader,
    firstReadTimer,
    frameId;
  let redraw;
  const demoSize = new ResizeObserver(() => {
    if (phase === 'setup') redraw?.();
  });
  demoSize.observe(illustration);
  if (vbt)
    vbt.onchange = () => {
      $('[data-scale]').hidden = !vbt.checked;
      redraw?.();
    };
  function stopReader() {
    clearTimeout(firstReadTimer);
    frameReader?.cancel().catch(() => {});
    frameReader = null;
  }
  function release() {
    serial++;
    stopReader();
    checksInFlight?.cancel();
    checksInFlight = null;
    lane?.close();
    lane=null;
    clearInterval(timer);
    cancelAnimationFrame(raf);
    if (frameId != null) video.cancelVideoFrameCallback?.(frameId);
    if (rec?.state === 'recording') rec.stop();
    rec = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    video.pause();
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    video.controls = false;
    video.removeAttribute('src');
    video.onerror = null;
    video.srcObject = null;
    live.onclick = null;
    counter.textContent = '';
    window.speechSynthesis?.cancel();
  }
  function close() {
    if (!d.isConnected) return;
    release();
    demoSize.disconnect();
    renderer.dispose();
    document.removeEventListener('visibilitychange', hidden);
    d.close();
    d.remove();
    closed();
  }
  function hidden() {
    if (document.hidden && ['loading', 'preview', 'count', 'record'].includes(phase))
      intro('拍摄已中断，请保持应用在前台。');
  }
  document.addEventListener('visibilitychange', hidden);
  d.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  $('[data-close]').onclick = close;
  $('[data-file]').onclick = () => {
    close();
    upload();
  };
  back.onclick = () => intro();
  function intro(message) {
    release();
    phase = 'setup';
    setup.querySelectorAll('input,select').forEach((el) => (el.disabled = false));
    selection = null;
    recorded = null;
    setup.hidden = illustration.hidden = go.disabled = $('[data-file]').hidden = false;
    live.hidden = back.hidden = original.hidden = true;
    go.hidden = false;
    original.onclick = null;
    go.classList.remove('quick');
    back.textContent = '重新设置';
    go.textContent = '打开相机预览';
    go.onclick = open;
    status.textContent = message || '本机分析 · 不录音';
    $('small').textContent = '01 / 03　拍摄准备';
    d.scrollTop = 0;
    badge.textContent = '动作示意 · ' + (front ? '正面' : '侧面');
    const start = performance.now();
    const drawDemo = (now) => {
      const ms = now % (demo.at(-1).t - demo[0].t || 1);
      const f = demo[Math.floor(ms * 0.03) % demo.length];
      const map = renderer.draw(f, { fit, coach: { frames: demo, id: def?.id || 'run', front, ms } });
      const g = renderer.ctx;
      const shoulder = map(f.lm[11]),
        hip = map(f.lm[23]);
      const size = Math.hypot(shoulder.x - hip.x, shoulder.y - hip.y);
      if (size > 3) {
        g.save();
        g.strokeStyle = '#89f2cb';
        g.lineWidth = 2;
        if (vbt?.checked) {
          const hub = map(f.lm[def.id === 'backSquat' ? 11 : def.id === 'thrust' ? 23 : 15]);
          g.beginPath();
          g.arc(hub.x, hub.y, size * 0.32, 0, Math.PI * 2);
          g.fillStyle = '#63efb838';
          g.fill();
          g.stroke();
          g.beginPath();
          g.arc(hub.x, hub.y, 3, 0, Math.PI * 2);
          g.fillStyle = '#89f2cb';
          g.fill();
        }
        g.restore();
      }
    };
    const animate = (now) => {
      if (phase !== 'setup') return;
      drawDemo(Math.max(0, now - start));
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) raf = requestAnimationFrame(animate);
    };
    redraw = () => drawDemo(0);
    animate(start);
  }
  async function open() {
    if (vbt?.checked && !diam.reportValidity()) return;
    const id = ++serial,
      tracking = !!vbt?.checked;
    try{
      const values=Object.fromEntries([...setup.querySelectorAll('select')].map(el=>[el.name,el.value]));
      localStorage.setItem(key,JSON.stringify({...values,tracking,diameter:diam?.value}));
    }catch{}
    phase = 'loading';
    const controls = setup.querySelectorAll('input,select');
    controls.forEach((el) => (el.disabled = true));
    back.hidden = false;
    go.disabled = true;
    go.textContent = '准备预览…';
    status.textContent = '请允许相机权限，正在准备预览';
    let last = -1,
      ready = null,
      deadline = 0,
      start = null,
      checks = 0,
      issue = '',
      lastFrame = performance.now(),
      aspect,
      wall = 0,
      spoken = 0, warned='', lastWarn=-Infinity, since=0, lastIssue='';
    const plateTrack = confirmedPlateTrack(1800);
    let backgroundChecks = 0, stoppedEarly = false, directCheck;
    let offerOriginal = () => {}, playable = true;
    let clock = video.requestVideoFrameCallback ? 'mediaTime' : 'currentTime';
    const frames = [],
      points = plateTrack.points,
      chunks = [];
    let broken = false,
      priorPixels,
      unstableUntil = -1;
    timer = setInterval(() => {
      const now = performance.now();
      if (phase === 'record' && now - wall >= Number($('[name=duration]').value) * 1000) finish();
      else if (now - lastFrame > (phase === 'loading' ? 45000 : 12000))
        intro('相机未响应，请检查权限或改用视频导入。');
    }, 200);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Error('请在 HTTPS 系统浏览器中打开，或导入视频。');
      const input = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: $('[name=face]').value },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 60 },
        },
      });
      if (id !== serial) {
        input.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = input;
      video.srcObject = input;
      video.muted = true;
      const [kit] = await Promise.all([loadPoseKit((state)=>{
        if (id !== serial || !state.loading) return;
        lastFrame = performance.now();
        status.textContent=state.phase+' · '+state.pct+'%';
      }), video.play()]);
      if (id !== serial) return;
      await kit.reset();
      if (id !== serial) return;
      // A slow foreground detector also starves the recorder of source frames.
      // Use only verified cached weights. Ordinary video needs no queue.
      if(poseKitState.offline && (tracking || window.MediaRecorder)) lane=cameraLane(poseKitState.model);
      cancelAnimationFrame(raf);
      setup.hidden = illustration.hidden = true;
      live.hidden = false;
      d.scrollTop = 0;
      aspect = video.videoWidth / video.videoHeight;
      work.width = Math.round(384 * Math.min(1, aspect));
      work.height = Math.round(work.width / aspect);
      live.width = Math.min(960, video.videoWidth);
      live.height = Math.round(live.width / aspect);
      $('small').textContent = '02 / 03　取景检查';
      badge.textContent = tracking ? '点选近侧杠铃片中心' : '全身入镜检查';
      phase = 'preview';
      lastFrame = performance.now();
      go.textContent = '开始拍摄';
      go.onclick = () => {
        if (phase === 'record') return finish();
        if (phase !== 'preview') return;
        phase = 'count';
        go.disabled = true;
        deadline = performance.now() + 1000 * Number($('[name=delay]').value);
      };
      if (tracking)
        live.onclick = (e) => {
          if (phase !== 'preview') return;
          const box = live.getBoundingClientRect(),
            k = Math.min(box.width / work.width, box.height / work.height);
          selection = plate(ctx.getImageData(0, 0, work.width, work.height), {
            x: work.width / 2 + (e.clientX - box.left - box.width / 2) / k,
            y: work.height / 2 + (e.clientY - box.top - box.height / 2) / k,
          });
          ready = null;
          go.disabled = true;
          badge.textContent = selection ? '核对外缘 · 可重新点选' : '未找到外缘，请调整后再点';
        };
      // When supported, use camera timestamps rather than the subset that
      // the browser chose to display. Never splice two clocks in one set.
      function readFailed(reader) {
        if (id !== serial || frameReader !== reader || phase !== 'record') return;
        stopReader();
        if (start === null) schedule();
        else intro('相机画面中断，请保持在前台或导入视频。');
      }
      function schedule() {
        if (frameReader) {
          const reader = frameReader;
          reader.read().then(({ value, done }) => {
            if (id !== serial || reader !== frameReader || phase !== 'record') {
              value?.close();
              return;
            }
            if (done || !Number.isFinite(value?.timestamp) ||
                value.displayWidth / value.displayHeight !== aspect) {
              value?.close();
              return readFailed(reader);
            }
            clearTimeout(firstReadTimer);
            clock = 'videoFrame';
            tick(value.timestamp / 1e6, value).finally(() => value.close());
          }, () => readFailed(reader));
          return;
        }
        if (video.requestVideoFrameCallback)
          frameId = video.requestVideoFrameCallback((_, meta) => tick(meta.mediaTime));
        else raf = requestAnimationFrame(() => tick(video.currentTime));
      }
      async function tick(time, source = video) {
        if (serial !== id || phase === 'checking' || phase === 'review') return;
        if (time < last) return intro('视频时钟已重置，请重新拍摄。');
        if (time === last) {
          schedule();
          return;
        }
        last = time;
        lastFrame = performance.now();
        try {
          if (video.videoWidth / video.videoHeight !== aspect)
            return intro('画面方向已改变，请固定机位后重试。');
          const w = work.width,
            h = work.height;
          ctx.drawImage(source, 0, 0, w, h);
          const pixels = ctx.getImageData(0, 0, w, h);
          let sum = 0;
          for (let i = 1; i < pixels.data.length; i += 64) sum += pixels.data[i];
          const light = (sum * 16) / (w * h);
          if (priorPixels) {
            let total = 0,
              moved = 0;
            for (let y = 0; y < h; y += 4)
              for (let x = 0; x < w; x += 4) {
                if (x > w * 0.09 && x < w * 0.91 && y > h * 0.09 && y < h * 0.91) continue;
                const i = 4 * (y * w + x) + 1;
                total++;
                if (Math.abs(pixels.data[i] - priorPixels[i]) > 36) moved++;
              }
            if (moved / total > 0.22) unstableUntil = time + 0.45;
          }
          priorPixels = pixels.data;
          screen.drawImage(source, 0, 0, live.width, live.height);
          if (selection) {
            selection = plate(pixels, selection);
            if (selection) {
              const k = live.width / w;
              screen.beginPath();
              screen.arc(selection.x * k, selection.y * k, selection.r * k, 0, Math.PI * 2);
              screen.strokeStyle = '#66ffd3';
              screen.lineWidth = 3;
              screen.stroke();
            }
          }
          // The countdown frame predates recorder.start() by one inference.
          // Anchor measurements to the first actual frame of the recording.
          if (phase === 'record' && start === null) start = time;
          const measuring = phase === 'record' && tracking;
          const parallel = measuring && (lane?.ready || checksInFlight.busy);
          if(measuring) {
            plateTrack.add((time-start)*1000,selection,time>=unstableUntil && light>=35 && light<=235);
            if(plateTrack.broken) {
              broken=true;
              counter.textContent='';
            }
          }
          const frame = { time, pixels, light, shaky: time < unstableUntil, selected: !!selection };
          if (measuring) {
            const elapsed = time - start;
            badge.textContent = '● ' + elapsed.toFixed(1) + ' s  ·  ' + Math.round(sampleRate(points)) + ' fps';
          }
          if (parallel) {
            if (!checksInFlight.add(frame)) {
              stoppedEarly = true;
              return finish();
            }
            schedule();
            return;
          }
          directCheck = checkBody(frame, phase==='record' && !tracking && lane?.ready);
          await directCheck;
          if (id === serial && phase !== 'review' && phase !== 'checking') schedule();
        } catch (error) {
          interrupted(error);
        }
      }
      function interrupted(error) {
        if (id === serial && phase !== 'review')
          intro(error.code === 'MODEL_UNAVAILABLE' ? error.message : '取景中断，请重新拍摄或导入视频。');
      }
      checksInFlight = poseChecks((frame) => checkBody(frame, true), interrupted);
      let still;
      async function checkBody({ time, pixels, light, shaky, selected }, parallel) {
        const ms = Math.round(time * 1000), w = pixels.width, h = pixels.height;
        let result;
        if (parallel) {
          if (lane?.ready) {
            try {
              result = await lane.infer(pixels, ms);
              backgroundChecks++;
            } catch {
              if (id !== serial || phase === 'review') return;
              lane.close();
              lane = null;
            }
          }
          if (!result) {
            // On worker failure infer the original snapshot, never the live canvas.
            if (!still) {
              still = document.createElement('canvas');
              still.width = w;
              still.height = h;
            }
            still.getContext('2d').putImageData(pixels, 0, 0);
            result = await kit.infer(still, ms);
          }
        } else result = await kit.infer(work, ms);
        if (id !== serial || phase === 'review') return;
        const poses = candidates(result.landmarks,w,h).map(body=>body.p);
        const problem =
          shaky
            ? '画面晃动，请固定手机'
            : light < 35
              ? '环境偏暗，请补光'
              : light > 235
                ? '画面过亮，请避开逆光'
                : framing(poses);
        issue = problem || (tracking && !selected ? '点选近侧杠铃片中心' : '');
        if(issue!==lastIssue){since=time;lastIssue=issue}
        if(!issue)warned='';
        if(def && issue && issue!==warned && time-since>.8 && time-lastWarn>3){
          speak(issue);warned=issue;lastWarn=time;
        }
        if (issue) {
          ready = null;
          if (phase === 'count') {
            phase = 'preview';
            counter.textContent = '';
          }
        } else ready ??= time;
        if (phase === 'preview') {
          go.disabled = ready === null || time - ready < 0.6;
          status.textContent =
            issue ||
            (go.disabled ? '保持位置…' : tracking ? '全身可见 · 确认绿环贴合外缘后开始' : '取景就绪');
        } else if (phase === 'count') {
          counter.textContent = Math.ceil((deadline - lastFrame) / 1000);
          if (lastFrame >= deadline) {
            if (tracking && lane?.ready && typeof MediaStreamTrackProcessor === 'function') {
              counter.textContent = '';
              status.textContent = '同步相机 · 保持起始姿势';
              try {
                const track = input.getVideoTracks()[0];
                const processor = new MediaStreamTrackProcessor({ track, maxBufferSize: 6 });
                const reader = processor.readable.getReader();
                frameReader = reader;
                const active = () => id === serial && frameReader === reader && phase === 'count';
                const timeout = setTimeout(() => { if (active()) stopReader(); }, 1200);
                let ready;
                try { ready = await warmCameraTrack(reader, aspect, active); }
                finally { clearTimeout(timeout); }
                if (id !== serial || phase !== 'count') return;
                if (ready && active()) {
                  last = unstableUntil = lastWarn = -Infinity;
                  firstReadTimer = setTimeout(() => readFailed(reader), 1200);
                } else stopReader();
              } catch {
                if (id !== serial || phase !== 'count') return;
                stopReader();
              }
            }
            phase = 'record';
            wall = performance.now();
            counter.textContent = '';
            go.disabled = false;
            go.textContent = '结束拍摄';
            status.textContent = '正在采集';
            back.hidden = $('[data-file]').hidden = true;
            $('small').textContent = '02 / 03　采集中';
            if (window.MediaRecorder)
              try {
                const mimeType = pickMime();
                rec = new MediaRecorder(input, mimeType ? { mimeType } : {});
                rec.ondataavailable = (e) => {
                  if (e.data.size) chunks.push(e.data);
                };
                rec.onstop = () => {
                  if (chunks.length && id === serial) {
                    recorded = new Blob(chunks, { type: chunks[0].type });
                    if (phase === 'review' || phase === 'checking') {
                      previewUrl = URL.createObjectURL(recorded);
                      video.src = previewUrl;
                      offerOriginal();
                      video.controls = true;
                      video.onerror = () => {
                        video.controls = false;
                        playable = false;
                        badge.textContent = '此浏览器无法直接回放';
                      };
                    }
                  }
                };
                rec.start();
              } catch {
                rec = null;
              }
            return;
          }
        }
        if (phase === 'record' || phase === 'checking') {
          const t = Math.round((time - start) * 1000);
          checks++;
          if (poses.length > 1) return intro('检测到多人，本次已取消。请单独入镜。');
          if (!problem)
            frames.push({
              t,
              lm: poses[0].map(({ x, y, z, visibility }) => ({ x, y, z: z ?? 0, v: visibility ?? 1 })),
            });
          if (tracking) {
            const stamp=(time-start)*1000;
            plateTrack.confirm(stamp,!problem);
            broken=plateTrack.broken;
            if(broken)counter.textContent='';
          }
          if (!tracking && feedback && frames.length && checks % 10 === 0) spoken = feedback(frames, aspect, spoken);
          if (phase === 'record' && !tracking)
            badge.textContent = '● ' + (t / 1000).toFixed(1) + ' s  ·  ' + Math.round(sampleRate(frames)) + ' fps';
          if (phase === 'checking') status.textContent = '正在核对剩余画面 · ' + checksInFlight.remaining + ' 帧';
          else if (broken) status.textContent = '跟踪中断，本组不提供测速';
          else if (issue) status.textContent = issue;
          else if (tracking && checksInFlight.remaining > 2)
            status.textContent = '正在采集 · 待核对 ' + checksInFlight.remaining + ' 帧';
          else status.textContent = '正在采集 · ' + frames.length + ' 帧有效';
          if (tracking && !broken && checks % 5 === 0) {
            const reps = lifts(points, Number(diam.value));
            if(reps.length>spoken){
              spoken=reps.length;
              speak('第'+spoken+'次，'+reps.at(-1).speed.toFixed(2)+'米每秒');
            }
            if (phase === 'record') counter.textContent = reps.length ? reps.at(-1).speed.toFixed(2) + ' m/s' : '';
          }
        }
      }
      schedule();
    } catch (e) {
      if (id === serial)
        intro(
          e.name === 'NotAllowedError' ? '相机权限被拒绝，可在浏览器设置中允许，或导入视频。' : e.message,
        );
    }
    async function finish() {
      if (id !== serial || phase !== 'record') return;
      phase = 'checking';
      stopReader();
      go.disabled = true;
      go.textContent = '正在核对…';
      status.textContent = stoppedEarly ? '本机处理较慢，已提前停止采集' : '正在核对剩余画面';
      if (frameId != null) video.cancelVideoFrameCallback?.(frameId);
      cancelAnimationFrame(raf);
      window.speechSynthesis?.cancel();
      clearInterval(timer);
      counter.textContent = '';
      const recorder = rec;
      if (recorder?.state === 'recording') recorder.stop();
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      live.onclick = null;
      // Stop the physical camera before waiting for pending images.
      try {
        await Promise.all([directCheck, checksInFlight.finish()]);
      } catch {
        if (id === serial) intro('取景中断，请重新拍摄或导入视频。');
        return;
      }
      if (id !== serial || phase !== 'checking') return;
      phase = 'review';
      if (tracking) {
        plateTrack.finish();
        broken = plateTrack.broken;
      }
      lane?.close();
      lane = null;
      const fps = sampleRate(frames),
        ok =
          frames.length >= 15 &&
          frames.length / checks >= 0.75 &&
          fps >= 8 &&
          frames.every((f, i) => !i || f.t - frames[i - 1].t < 500) &&
          frames.at(-1).t - frames[0].t >= 1000;
      const reps = tracking && !broken && ok ? lifts(points, Number(diam.value)) : [];
      d.scrollTop = 0;
      $('small').textContent = '03 / 03　检查本组';
      const trackingFps = sampleRate(points);
      const { plateGapMs, poseGapMs } = plateTrack;
      badge.textContent = tracking
        ? '杠铃片 '+trackingFps.toFixed(1)+' fps · 人体 '+fps.toFixed(1)+' fps'
        : frames.length+' 帧 · '+fps.toFixed(1)+' fps';
      if (tracking && !reps.length && plateGapMs > plateGapLimit(trackingFps))
        status.textContent = '相机缺帧 · 间隔 ' + Math.round(plateGapMs) + ' ms，请降低设备负载后重拍';
      else if (tracking && poseGapMs > poseGapLimit)
        status.textContent = '人体核验间隔 ' + Math.round(poseGapMs) + ' ms，请保持全身入镜并缩短单组';
      else if (!ok) status.textContent = '有效画面不足，请延长拍摄并保持全身入镜。';
      else if (!tracking) status.textContent = recorder ? '采集完成 · 可回看' : '采集完成 · 骨架回放';
      else if (broken) status.textContent = '跟踪中断，请重新选点并固定机位';
      else if (trackingFps < 20) status.textContent = '有效采样不足 20 fps，请提高帧率';
      else status.textContent = speedText(reps);
      if (stoppedEarly) status.textContent = '本机处理较慢，已提前停止 · ' + status.textContent;
      back.hidden = false;
      back.textContent = '舍弃并重拍';
      go.disabled = !ok;
      go.textContent = ok ? '确认并分析' : '请重新拍摄';
      // Keep the original available even when the device was too busy for
      // live analysis. Never carry live velocities over to a different clock.
      offerOriginal = () => {
        if (!recorded || !upload || (tracking && reps.length)) return;
        original.hidden = false;
        original.textContent = tracking ? '逐帧分析动作 · 不含测速' : '逐帧分析录像';
        go.hidden = !ok;
        go.classList.add('quick');
        if (ok) go.textContent = '使用现场采样';
        original.onclick = () => {
          if (id !== serial || phase !== 'review' || !recorded) return;
          const ext = /mp4/i.test(recorded.type) ? 'mp4' : 'webm';
          const file = new File([recorded], '现场拍摄.' + ext, { type: recorded.type });
          close();
          upload(file);
        };
      };
      offerOriginal();
      go.onclick = async () => {
        go.disabled = true;
        offerOriginal = () => {};
        original.hidden = true;
        if (recorder && !recorded)
          await new Promise((resolve) => {
            recorder.addEventListener('stop', resolve, { once: true });
            setTimeout(resolve, 1200);
          });
        if (id !== serial) return;
        const url = recorded && playable ? URL.createObjectURL(recorded) : null;
        close();
        accept({ frames, aspect, fps, url, reps, quality:{fps,frames:frames.length,percent:Math.round(frames.length/checks*100),
          tracking, broken, backgroundChecks, trackingFps, trackingFrames: points.length, clock,
          plateGapMs, poseGapMs, stoppedEarly, diameterCm: tracking ? Number(diam.value) : null } });
      };
    }
  }
  intro();
  return { stop: close };
}
