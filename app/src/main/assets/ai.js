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
