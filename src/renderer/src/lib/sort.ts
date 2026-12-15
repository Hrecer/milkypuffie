/**
 * 稳定排序：缺失键（NaN）一律沉底，同值保持原顺序。
 * 云端与本地两套排序共用，保证"无效数据永远排最后 + 列表不抖动"的语义一致。
 */
export function stableSortBy<T>(items: T[], keyOf: (item: T) => number, desc: boolean): T[] {
  return items
    .map((item, index) => ({ item, index, key: keyOf(item) }))
    .sort((a, b) => {
      const aMissing = Number.isNaN(a.key)
      const bMissing = Number.isNaN(b.key)
      if (aMissing && bMissing) return a.index - b.index
      if (aMissing) return 1
      if (bMissing) return -1
      if (a.key === b.key) return a.index - b.index
      return desc ? b.key - a.key : a.key - b.key
    })
    .map((entry) => entry.item)
}
