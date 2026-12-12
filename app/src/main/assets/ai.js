'use strict';

function wkAiAvailable() {
  return Boolean(acBase && acSessionActive());
}

async function wkAiRequest(type, body, signal) {
  if (!wkAiAvailable()) throw Error('请使用联网账号登录后再使用 AI。');
  if (navigator.onLine === false && acBase !== 'http://127.0.0.1:8787') {
    throw Error('当前离线，恢复网络后可使用 AI。');
  }
  const session = acSession;
  const timeoutMs = type === 'image' ? 125000 : 95000;
  try {
    const result = await acApi('ai/' + type, body, session, {signal,timeoutMs});
    if (session !== acSession || !acSessionActive() || signal?.aborted) {
      throw new DOMException('请求已取消。', 'AbortError');
    }
    return result;
  } catch (error) {
    if (error.status === 404) throw Error('当前服务尚未提供这项 AI 功能。');
    throw error;
  }
}

// The same illustration lives only as long as the request's sheet content.
// Keep the cancel button outside the live region so it remains interactive.
function wkAiLoading(task) {
  const [label, detail] = {
    polish:['正在润色选段','保留原意和人物口吻'],
    proofread:['正在校对章节','检查错别字、标点和语病'],
    selfcheck:['正在检查本章','核对人物、情节和叙事节奏'],
    generate:['正在生成内容','根据你选择的类型和描述起草'],
    cover:['正在绘制封面','取消后会保留你的封面描述'],
    character:['正在绘制人物图','取消后会保留你的人物描述']
  }[task];
  return `<div class="wkAiLoading" role="status" aria-atomic="true">
    <svg class="wkAiBook" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="wkAiBrand" x1="0.35" y1="0" x2="0.65" y2="1">
          <stop stop-color="#416BFF"/>
          <stop offset="1" stop-color="#2030C0"/>
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx="23" fill="url(#wkAiBrand)"/>
      <path class="wkAiSun" fill="#FFD181" d="M24 25a9 9 0 1 1 18 0a9 9 0 1 1 -18 0"/>
      <path class="wkAiLeaf" fill="#61EDCF" d="M51 61Q48 32 69 17Q72 15 72 18V41Q59 46 51 61Z"/>
      <path fill="#FFFFFF" d="M15 40Q15 37 18 37C38 40 47.5 53 47.5 73V82Q36 74 18 72Q15 72 15 68Z M52.5 76Q52.5 51 82 44Q85 43 85 46L85 68Q85 72 82 72Q64 74 52.5 82Z"/>
    </svg>
    <strong>${label}</strong><small>${detail}</small>
  </div>`;
}

function wkSpark() {
  return '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M10 2Q11 10 20 12Q11 14 10 22Q9 14 1 12Q9 10 10 2M19 1Q19 5 23 5Q19 6 19 10Q18 6 14 5Q18 5 19 1"/></svg>';
}
// Suggestions only edit the prompt. Submission is always a separate step.
function wkPromptChips(id) {
  const options = id === 'wk-description' ? ['第一人称','增加对话','保留悬念','约 300 字'] : ['水彩插画','复古胶片','极简线稿','水墨留白'];
  return `<div class="wkPromptChips">${options.map(text=>`<button type="button" onclick="wkAddPrompt('${id}',this.textContent)">${text}</button>`).join('')}</div>`;
}
function wkAddPrompt(id,text) {
  const input = document.getElementById(id);
  if (!input) return;
  const current = input.value.trimEnd(), next = current ? current + '，' + text : text;
  if (next.length > input.maxLength) { input.focus(); return; }
  if (current.split('，').includes(text)) return;
  input.value = next;
  input.dispatchEvent(new Event('input',{bubbles:true}));
}
