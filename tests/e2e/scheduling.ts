// 一次 Playwright 运行共用一个服务。原生朗读、真实对局和短时交互不能互相抢时。
// 纯页面夹具可以与它们并行。依赖一秒投票窗口的用例单独占用整个运行器。
export const realTime = { lock: 'howl-realtime' };
export const exclusive = { lock: '-exclusive-' };
