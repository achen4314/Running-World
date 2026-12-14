import { character } from './pixels.js';
import { coachData, coachReply } from '../core/assistant.js';
import { read, savePrefs } from '../core/journey.js';
import { askAI } from './cloud.js';
import { localDay } from '../core/training.js';

let chat = [];
const routes = {
  train: '今日训练',
  summary: '训练总结',
  me: '历史记录',
  run: '跑姿分析',
  library: '动作库',
  plan: '训练计划',
};
export function mountAssistant(area, api, getState) {
  const { context, records, profile, esc, go, openTest, openRecord, toast } = api;
  const current = records.find((r) => r.id === context?.recordId);
  const env = () => ({
    data: getState(),
    profile,
    context,
    records,
    prefs: read('journey', {}),
    lab: read('lab.v1', []),
  });
  const subject = context?.chart?.title || current?.label;
  const prompts = [
    '今天练什么',
    '今天只有 10 分钟',
    '记录徒手深蹲 12 次 3 组',
    '生成四周计划',
    '训练周报',
    '月报',
    '杠铃速度',
    '打开跳跃测试',
    '累计跑量',
  ];
  if (subject) prompts.unshift('解读当前数据');
  area.innerHTML = `<section class="card panel rw-flow">
    <div class="row">${character('coach')}<div><h3>阿辰教练</h3><small>${esc(subject || profile.goal || '训练问答')}</small></div></div>
    <div class="conversation" role="log"></div>
    <div class="prompts">${prompts.map((t) => `<button class="btn sm">${t}</button>`).join('')}</div>
    <form class="filters"><input required maxlength="500" placeholder="记录深蹲 80kg 5次 3组" aria-label="训练问题"><button class="btn primary">发送</button></form>
    <label><input type="checkbox" data-cloud> 本次使用云端 AI · 语义检索</label>
    <details><summary>查看发送内容</summary><p>问题、最近三轮对话及以下摘要。原片和关键点留在本机。</p><pre></pre></details>
    <div class="row"><button class="link-btn" data-clean>清空问答</button><button class="link-btn" data-forget>清除向导偏好</button><button class="link-btn" data-cloud-setup>账号同步</button></div>
    </section>`;
  const $ = (s) => area.querySelector(s),
    conversation = $('.conversation'),
    form = $('form');
  const preview = () => {
    const summary = coachData(
      env(),
      chat.map((t) => [t.q, t.text]),
    );
    $('pre').textContent = JSON.stringify(summary, null, 2);
    return summary;
  };
  $('details').ontoggle = () => {
    if ($('details').open) preview();
  };
  function display() {
    conversation.replaceChildren();
    for (const entry of chat) {
      const line = document.createElement('section');
      line.innerHTML = `<b>${esc(entry.q)}</b><p>${esc(entry.text)}</p><div class="row"></div>`;
      const action = (label, fn) => {
        const b = document.createElement('button');
        b.className = 'btn sm';
        b.textContent = label;
        b.onclick = fn;
        line.querySelector('.row').append(b);
      };
      const { result: r } = entry;
      if (r?.timerMove)
        action('计时练习', () =>
          api.startExercise({ id: r.timerMove.id, name: r.timerMove.name, cue: r.timerMove.gear }),
        );
      if (r?.libraryMove)
        action('查看动作', () => {
          go('library');
          const input = document.querySelector('#studio input[type=search]');
          if (input) {
            input.value = r.libraryMove;
            input.dispatchEvent(new Event('input'));
          }
        });
      if (r?.to) action(routes[r.to], () => go(r.to));
      if (r?.test)
        action('查看示范', () => {
          go('test');
          openTest(r.test);
        });
      if (entry.originId && records.some((x) => x.id === entry.originId))
        action('查看依据', () => openRecord(records.find((x) => x.id === entry.originId)));
      if (entry.chartId)
        action(r?.chartId ? '打开图表' : '返回图表', () => {
          go('profile');
          document.querySelector('.lab-entry').click();
          document.querySelector('[data-chart="' + entry.chartId + '"]')?.click();
        });
      if (r?.patch && !entry.applied)
        action(r.action, () => {
          const now = getState();
          if (entry.day !== localDay(Date.now()) || JSON.stringify(now) !== entry.before)
            return toast('记录已更新，请重新生成');
          const updated = { ...now, ...r.patch };
          try {
            savePrefs({ training: updated });
          } catch {
            return toast('存储空间不足');
          }
          entry.after = JSON.stringify(updated);
          entry.applied = true;
          display();
          toast('已保存');
        });
      if (entry.applied) {
        action(r.patch.plan ? '查看周期' : '查看训练', () => go(r.patch.plan ? 'plan' : 'train'));
        action('撤销', () => {
          if (JSON.stringify(getState()) !== entry.after) return toast('已有新记录，请在训练中编辑');
          try {
            savePrefs({ training: JSON.parse(entry.before) });
          } catch {
            return toast('撤销失败');
          }
          entry.applied = false;
          display();
          toast('已撤销');
        });
      }
      conversation.append(line);
    }
    conversation.scrollTop = conversation.scrollHeight;
    if ($('details').open) preview();
  }
  $('[data-cloud-setup]').onclick = () => go('cloud');
  $('[data-clean]').onclick = () => {
    chat = [];
    display();
  };
  $('[data-forget]').onclick = () => {
    savePrefs({ journey: null });
    toast('已清除向导设置，运动档案保留');
  };
  for (const b of area.querySelectorAll('.prompts button'))
    b.onclick = () => {
      $('form input').value = b.textContent;
      form.requestSubmit();
    };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const q = $('form input').value.trim();
    if (!q || $('form button').disabled) return;
    const values = env(),
      r = coachReply(q, values);
    const cloud = $('[data-cloud]').checked && !r.patch;
    const summary = cloud ? preview() : null;
    const entry = {
      q,
      result: r,
      text: cloud ? '正在分析…' : r.text,
      originId: r.origin?.id || current?.id,
      chartId: r.chartId || context?.chart?.id,
      day: localDay(Date.now()),
    };
    if (r.patch) entry.before = JSON.stringify(values.data);
    delete r.origin;
    chat.push(entry);
    chat = chat.slice(-12);
    $('form input').value = '';
    $('[data-cloud]').checked = false;
    display();
    if (cloud) {
      $('form button').disabled = true;
      try {
        entry.text = await askAI(q, summary);
      } catch (err) {
        entry.text = r.text + '\n本地解读 · ' + err.message;
      }
      if (area.isConnected) {
        $('form button').disabled = false;
        display();
      }
    }
  };
  display();
  if (context?.prompt) {
    $('form input').value = context.prompt;
    form.requestSubmit();
  }
  if (subject) $('.prompts button').click();
}
