/** 展示层格式化工具：所有函数纯函数，方便单测与 React 记忆化。 */

/** 秒 → 05:48 / 1:05:48；0 或非法返回 --:-- */
export function fmtDuration(sec: number): string {
  if (!sec || !Number.isFinite(sec) || sec < 0) return '--:--'
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/** 字节 → 122 MB / 1.24 GB；空值返回空串 */
export function fmtSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes >= 1 << 30) return `${(bytes / (1 << 30)).toFixed(2)} GB`
  if (bytes >= 1 << 20) return `${Math.round(bytes / (1 << 20))} MB`
  return `${Math.round(bytes / 1024)} KB`
}

/** ISO 时间 → 2026-12-11 */
export function fmtDate(iso: string): string {
  return iso ? iso.slice(0, 10) : ''
}

/** ISO 时间 → 12-12 12:34；非法返回空串 */
export function fmtDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Unix 秒 → 2026-12-11 */
export function fmtUnixDate(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return ''
  const d = new Date(sec * 1000)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Unix 秒 → 2023-04-27 11:15:12（官方风格完整时间） */
export function fmtUnixDateTime(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return ''
  const d = new Date(sec * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** 播放量等计数 → 1.4万 / 928.4万 / 1.2亿（B 站官方口径） */
export function fmtCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  if (n >= 1e8) return `${(n / 1e8).toFixed(1)}亿`
  if (n >= 1e4) {
    const v = n / 1e4
    return v >= 100 ? `${Math.round(v)}万` : `${v.toFixed(1)}万`
  }
  return String(Math.round(n))
}

/** 路径中段省略：保留盘符首段与末段，中间打 … */export function shortenPath(path: string, keepTail = 2, headLength = 3): string {
  if (!path) return ''
  const normalized = path.replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length <= keepTail + 1) return normalized
  const head = parts[0]!.slice(0, headLength)
  const tail = parts.slice(-keepTail).join('/')
  return `${head === parts[0] ? head + '/' : head + '…'}…/${tail}`
}

/** B 站状态四态 → 中文标签 + 色调（不靠颜色单独传达） */
export interface StatusView {
  label: string
  tone: 'ok' | 'warn' | 'error' | 'muted'
  detail: string
}

export function describeStatus(status: string | null, message: string): StatusView | null {
  switch (status) {
    case 'ok':
      return null
    case 'invalid':
      return { label: '失效', tone: 'error', detail: message || '已失效或已删除' }
    case 'frozen':
      return { label: '受限', tone: 'warn', detail: message || '存在但受限（如充电专属）' }
    case 'unknown':
      return { label: '未知', tone: 'muted', detail: message || '无法确认（风控/网络），不等于失效' }
    default:
      return null
  }
}

/** 拼接相对 library 的路径 */
export function joinRel(...parts: Array<string | null | undefined>): string {
  return parts
    .filter((p): p is string => Boolean(p))
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/')
}
