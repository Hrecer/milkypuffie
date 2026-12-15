/**
 * 卡片首屏入场只在本次会话第一次挂载网格时播放（design.md：stagger 40ms，总时长 ≤400ms，之后不再重放）。
 * 切页、切本地/云端会整页重新挂载，CSS 动画会跟着重播——半秒多的淡入看起来像在重新加载。
 */
let played = false

export function entrancePlayed(): boolean {
  return played
}

export function markEntrancePlayed(): void {
  played = true
}