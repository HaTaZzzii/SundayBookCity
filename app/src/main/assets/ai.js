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
    <svg class="wkAiBook" viewBox="0 0 160 124" aria-hidden="true" focusable="false">
      <ellipse cx="80" cy="113" rx="51" ry="4" fill="#e5e5d8"/>
      <g fill="#d29a50">
        <path class="wkAiGlint" d="M28 27q1 9 8 10-7 1-8 10-1-9-8-10 7-1 8-10"/>
        <path class="wkAiGlint" d="M129 12q1 7 6 8-5 1-6 8-1-7-6-8 5-1 6-8"/>
        <circle cx="137" cy="40" r="2.3"/><circle cx="39" cy="19" r="2"/>
      </g>
      <g stroke="#284e55" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">
        <path fill="#cc9057" d="M35 87Q36 49 80 46T125 87Z"/>
        <g class="wkAiReader">
          <path fill="#d5a166" d="M42 53C42 27 57 13 80 13S118 29 118 53C118 72 103 80 80 80S42 72 42 53Z"/>
          <path fill="#fff2d9" stroke="none" d="M49 54C49 33 66 27 80 38C94 27 111 33 111 54C111 68 93 73 80 73S49 68 49 54Z"/>
          <path fill="#b57949" stroke="none" d="M49 55Q58 39 67 42C78 47 67 57 50 61ZM111 55Q102 39 93 42C82 47 93 57 110 61Z"/>
          <path d="M60 48q4 5 9 0m22 0q5 5 9 0m-26 9q6 6 12 0" fill="none"/>
          <ellipse cx="80" cy="51" rx="4.5" ry="3.3" fill="#284e55" stroke="none"/>
        </g>
        <path fill="#79b3af" d="M30 62Q55 59 80 73Q105 59 130 62L128 103Q102 102 84 111H76Q58 102 32 103Z"/>
        <g stroke-width="2.2">
          <path fill="#fff4d9" d="M36 56Q61 56 80 69Q99 56 124 56V97Q102 95 80 106Q58 95 36 97Z"/>
          <path d="M80 69V106" fill="none"/>
          <path d="M45 68Q59 68 71 74M45 77Q59 77 71 83M45 86Q54 86 60 88M115 68Q101 68 89 74M115 77Q101 77 89 83M115 86Q106 86 100 88" stroke="#baad8f" fill="none"/>
          <g class="wkAiLeaf">
            <path d="M80 69Q99 54 124 56V97Q102 95 80 106Z" fill="#fffaf0"/>
            <path d="M115 68Q101 68 89 74M115 77Q101 77 89 83M115 86Q106 86 100 88" stroke="#b6ad94" fill="none"/>
          </g>
          <path d="M54 99L54 112L59 109L64 114L64 101Z" fill="#dfa052" stroke-width="1.8"/>
        </g>
        <path d="M30 72C19 74 21 95 33 94Q44 92 42 86L38 78Q36 72 30 72ZM130 72C141 74 139 95 127 94Q116 92 118 86L122 78Q124 72 130 72Z" fill="#d5a166"/>
        <path d="M34 82l5-2m-3 8 5-2m85-4-5-2m3 8-5-2" stroke-width="2" fill="none"/>
      </g>
    </svg>
    <strong>${label}</strong><small>${detail}</small>
  </div>`;
}
